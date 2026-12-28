"""One key for the state of the figures the catalogue is built from.

Everything calculated from issuers' reports and kept in memory (the peer pack,
the market table's readings, the issuer pages, the quality list) is kept under
this key.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
import hashlib
from threading import Lock
import time

from catalogue import read_batch
from catalogue.storage import get_catalog_conn
import dbx

# The collectors save rows again for two hours a day with nothing changed, so a
# table's rows count, not when they were saved. Reading the rows of them
# all takes about half a second (2026-12-22): done when the time of the last save has moved, and
# every CONTENT_AGE_S because the repair jobs correct rows without moving it.
CONTENT_AGE_S = 5 * 60
_FIGURE_TABLES = (  # name, the column saves move, which rows
    ('catalog_financials', 'updated_at', ''), ('catalog_ratios', 'updated_at', ''), ('catalog_reports', 'synced_at', ''),
    ('facts', 'fetched_at', " WHERE dataset='financial_indicators'"),
)
_SMALL_TABLES = (
    ('catalog_company_imports', 'ticker, company_name, org_id, sector, status, catalog_visible'),
    ('catalog_companies', 'ticker, company_name, org_id'),
    ('catalog_comparative_years', 'ticker, form, year, values_json, source_year, source_object_id, source_org_type, source_pub_date'),
    ('catalog_structured_quarters', 'ticker, year, quarter, values_json'),
    ('catalog_microfinance_forms', 'version'),
    ('catalog_exchange_splits', 'isin, ticker, split_date, ratio'),  # per-share figures are restated by them
)
# An administrator's decisions in force; a draft or a rejection changes no figure.
_REVIEW_TABLES = (
    ('data_publication_holds', 'ticker, form, year, quarter', " WHERE status='active'"),
    ('data_corrections', 'id, value_thousands_uzs', " WHERE status='approved'"),
    ('catalog_state', 'key, value', " WHERE key LIKE 'switch:%' OR key LIKE 'oneoff:%' OR key LIKE 'linefix:%'"),  # catalogue.switches
)

# The tables whose rows belong to one company, and the column that names it.
_OWNER = {**{table: 'ticker' for table, *_ in (*_FIGURE_TABLES, *_SMALL_TABLES)}, 'facts': 'entity_id'}
# Common to all: which tickers are one company, and what is rare and read by date.
_COMMON = ('catalog_microfinance_forms', 'catalog_exchange_splits')


@dataclass(frozen=True)
class State:
    """The figures as they are: `key` for all of them, the rest to tell one
    company's from the others' (`of`)."""
    key: str
    common: dict[str, str]  # the day, and each table read for all → its digest
    rows: dict[str, dict[str, str]]  # table → ticker → digest of its rows
    forms: dict[str, str]  # organisation → its filed forms
    tickers: dict[str, set[str]]  # organisation → its tickers
    classes: dict[str, set[str]] = field(default_factory=dict)  # ISIN issuer code → its tickers


# table → (row count and last save, digest of its rows, each ticker's, when their reading began, whether it holds for later readers)
_contents: dict[str, tuple[tuple, str, dict[str, str], float, bool]] = {}
# (the figures, the decisions then in force, when), for `recent`
RECENT_S = 90
_recent: tuple[State, str, float] | None = None
_reading = {table: Lock() for table, *_ in _FIGURE_TABLES}


def now() -> float:
    return time.monotonic()


def _digest(rows, skip='') -> str:
    return _digests(rows, None, skip)[0]


def _digests(rows, owner, skip='') -> tuple[str, dict[str, str]]:
    """Of all the rows, and of each owner's."""
    lines, owned = [], defaultdict(list)
    for row in rows:
        row = dict(row)  # a dbx.Row iterates its column names
        line = str([str(value) for name, value in row.items() if name != skip])
        lines.append(line)
        if owner:
            owned[str(row[owner] or '').upper()].append(line)
    return _sha(lines), {name: _sha(own) for name, own in owned.items()}


def _sha(lines) -> str:
    return hashlib.sha256('\n'.join(sorted(lines)).encode()).hexdigest()


def _content(conn, table, stamp, where, age=CONTENT_AGE_S) -> tuple[str, dict[str, str]]:
    asked = now()
    mark = dict(conn.execute(f'SELECT COUNT(*) AS n, MAX({stamp}) AS at FROM {table}{where}').fetchone())
    at = (mark['n'], str(mark['at']))

    def known() -> tuple[str, dict[str, str]] | None:
        found, content, own, began, settled = _contents.get(table) or (None, '', {}, 0.0, False)
        return (content, own) if found == at and (began > asked or (settled and now() - began <= age)) else None
    if (content := known()) is not None:
        return content
    # One reader at a time: together, on one processor, each took as long as
    # all of them (9-13 s on production for a few analyses, 2026-12-26).
    with _reading[table]:
        if (content := known()) is not None:
            return content
        began = now()
        content, own = _digests(conn.execute(f'SELECT * FROM {table}{where}'), _OWNER[table], skip=stamp)
        # The stamp counts whole seconds and a long write can land after a later
        # one, so the rows are read each time until a minute has passed since it.
        before = datetime.now(timezone.utc) - timedelta(minutes=1)
        _contents[table] = (at, content, own, began, not at[0] or at[1] < before.strftime('%Y-%m-%d %H:%M:%S'))
        return content, own


def refresh() -> None:
    """Read the rows again before the age at which a reader would have to."""
    c = get_catalog_conn()
    try:
        present = set(dbx.tables(c))
        for table, stamp, where in _FIGURE_TABLES:
            if table in present:
                _content(c, table, stamp, where, CONTENT_AGE_S / 2)
    finally:
        c.close()
    global _recent
    at, decided = now(), reviews()
    _recent = (state := read(), decided, at)
    _classes(state)


def _rows_of(conn, present, tables) -> str:
    return ''.join(f"{table}:{_digest(conn.execute(f'SELECT {columns} FROM {table}{where}'))};"
                   for table, columns, where in tables if table in present)


def _decisions(conn, present) -> str:
    """What administrators decided, and the line corrections shipped with the code."""
    from financial_columns import line_fixes
    return f'{_rows_of(conn, present, _REVIEW_TABLES)}reviewed_line_fixes:{line_fixes.register()[1]};'


def reviews() -> str:
    """Changes when an administrator holds or releases a period or decides on a
    correction. A figure withdrawn by hand must not be served even for the
    minute its replacement takes to build."""
    c = get_catalog_conn()
    try:
        return _decisions(c, set(dbx.tables(c)))
    finally:
        c.close()


def fingerprint() -> str:
    """Changes when anything the catalogue's figures are read from changes: a
    filing version, the figures and report list the collectors push, a reviewed
    correction, a publication hold, an issuer's approval, or the day.

    Nothing else belongs here. The audit run once did: an audit follows every
    quote load, so all that is kept under this key was dropped every five
    minutes of a session (53 runs by noon on 2026-12-22) with no figure changed.
    A new source of the figures must be added: a page shows it only when this
    key moves."""
    return read().key


def read() -> State:
    """`fingerprint` with what `of` needs beside it."""
    digest = hashlib.sha256(date.today().isoformat().encode())
    common, rows, tickers = {'day': date.today().isoformat()}, {}, defaultdict(set)
    forms = defaultdict(list)
    c = get_catalog_conn()
    try:
        present = set(dbx.tables(c))
        for table, stamp, where in _FIGURE_TABLES:
            if table in present:
                content, rows[table] = _content(c, table, stamp, where)
                digest.update(f'{table}:{content};'.encode())
        for table, columns in _SMALL_TABLES:
            if table not in present:
                continue
            found = [dict(row) for row in c.execute(f'SELECT {columns} FROM {table}')]
            content, own = _digests(found, None if table in _COMMON else _OWNER[table])
            digest.update(f'{table}:{content};'.encode())
            if table in _COMMON:
                common[table] = content
            else:
                rows[table] = own
            for row in found:
                if row.get('org_id'):
                    tickers[str(row['org_id']).strip()].add(str(row['ticker'] or '').upper())
        common['decisions'] = _decisions(c, present)
        digest.update(common['decisions'].encode())
        if 'financial_form_heads' in present:
            for row in c.execute("SELECT issuer_id,period_end,version_id FROM financial_form_heads "
                                 "WHERE standard='NSBU' AND scope='separate' ORDER BY issuer_id,period_end"):
                line = f"{row['issuer_id']}|{row['period_end']}|{row['version_id']};"
                digest.update(line.encode())
                forms[str(row['issuer_id'])].append(line)
    finally:
        c.close()
    return State(digest.hexdigest(), common, rows, {org: _sha(own) for org, own in forms.items()}, dict(tickers))


def of(issuer, state: State | None = None) -> dict[str, str]:
    """`fingerprint` of what one company's pages are made of, table by table: its
    own rows, those of its other share classes, and what is common to all. The hourly reading of
    the report list changes one company after another; under one key each change
    dropped every kept analysis (production, 2026-12-26)."""
    state = state or read()
    org = str(issuer['id'])
    names = {str(name).upper() for name in (issuer['ticker'], *(issuer.get('tickers') or ()))} | state.tickers.get(org, set())
    if code := _issuer_code(issuer.get('isin')):
        names |= _classes(state).get(code, set())
    return {**state.common, 'financial_form_heads': state.forms.get(org, ''),
            **{table: _sha(f"{name}|{own.get(name, '')}" for name in names) for table, own in state.rows.items()}}


def _issuer_code(isin) -> str | None:
    from catalogue.filings import _ISIN_ISSUER
    match = _ISIN_ISSUER.match(str(isin or '').upper())
    return match and match.group(1)


def _classes(state: State) -> dict[str, set[str]]:
    """The statement of one share class is served for the others (`snapshots`)."""
    if not state.classes:
        found = defaultdict(set)
        for ticker, security in read_batch.securities().items():
            if code := _issuer_code((security or {}).get('isin')):
                found[code].add(ticker.upper())
        state.classes.update(found)
    return state.classes


def recent() -> State:
    """`read` as it was at most RECENT_S ago, for an answer that is ready
    but for this check. An administrator's decision is seen at once."""
    global _recent
    at, decided = now(), reviews()
    known = _recent
    if known and known[1] == decided and at - known[2] <= RECENT_S:
        return known[0]
    state = read()
    _recent = (state, decided, at)
    return state


def shared() -> str:
    """`fingerprint`, read once for all that one request asks of it."""
    return read_batch.get('catalogue_version', lambda: shared_state().key)


def shared_state() -> State:
    return read_batch.get('catalogue_state', read)


def clear() -> None:
    global _recent
    _recent = None
    _contents.clear()
