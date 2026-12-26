"""One key for the state of the figures the catalogue is built from.

Everything calculated from issuers' reports and kept in memory (the peer pack,
the market table's readings, the issuer pages, the quality list) is kept under
this key.
"""
from __future__ import annotations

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
)

# table → (row count and last save, digest of its rows, when their reading began, whether it holds for later readers)
_contents: dict[str, tuple[tuple, str, float, bool]] = {}
# (fingerprint, the decisions then in force, when), for `recent`
RECENT_S = 90
_recent: tuple[str, str, float] | None = None
_reading = {table: Lock() for table, *_ in _FIGURE_TABLES}


def now() -> float:
    return time.monotonic()


def _digest(rows, skip='') -> str:
    # A dbx.Row iterates its column names, hence dict().
    return hashlib.sha256('\n'.join(sorted(
        str([str(value) for name, value in dict(row).items() if name != skip]) for row in rows)).encode()).hexdigest()


def _content(conn, table, stamp, where, age=CONTENT_AGE_S) -> str:
    asked = now()
    mark = dict(conn.execute(f'SELECT COUNT(*) AS n, MAX({stamp}) AS at FROM {table}{where}').fetchone())
    at = (mark['n'], str(mark['at']))

    def known() -> str | None:
        found, content, began, settled = _contents.get(table) or (None, '', 0.0, False)
        return content if found == at and (began > asked or (settled and now() - began <= age)) else None
    if (content := known()) is not None:
        return content
    # One reader at a time: together, on one processor, each took as long as
    # all of them (9-13 s on production for a few analyses, 2026-12-26).
    with _reading[table]:
        if (content := known()) is not None:
            return content
        began = now()
        content = _digest(conn.execute(f'SELECT * FROM {table}{where}'), skip=stamp)
        # The stamp counts whole seconds and a long write can land after a later
        # one, so the rows are read each time until a minute has passed since it.
        before = datetime.now(timezone.utc) - timedelta(minutes=1)
        _contents[table] = (at, content, began, not at[0] or at[1] < before.strftime('%Y-%m-%d %H:%M:%S'))
        return content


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
    _recent = (fingerprint(), decided, at)


def _rows_of(conn, present, tables) -> str:
    return ''.join(f"{table}:{_digest(conn.execute(f'SELECT {columns} FROM {table}{where}'))};"
                   for table, columns, where in tables if table in present)


def reviews() -> str:
    """Changes when an administrator holds or releases a period or decides on a
    correction. A figure withdrawn by hand must not be served even for the
    minute its replacement takes to build."""
    c = get_catalog_conn()
    try:
        return _rows_of(c, set(dbx.tables(c)), _REVIEW_TABLES)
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
    digest = hashlib.sha256(date.today().isoformat().encode())
    c = get_catalog_conn()
    try:
        present = set(dbx.tables(c))
        for table, stamp, where in _FIGURE_TABLES:
            if table in present:
                digest.update(f'{table}:{_content(c, table, stamp, where)};'.encode())
        digest.update(_rows_of(c, present, (*((*table, '') for table in _SMALL_TABLES), *_REVIEW_TABLES)).encode())
        if 'financial_form_heads' in present:
            for row in c.execute("SELECT issuer_id,period_end,version_id FROM financial_form_heads "
                                 "WHERE standard='NSBU' AND scope='separate' ORDER BY issuer_id,period_end"):
                digest.update(f"{row['issuer_id']}|{row['period_end']}|{row['version_id']};".encode())
    finally:
        c.close()
    return digest.hexdigest()


def recent() -> str:
    """`fingerprint` as it was at most RECENT_S ago, for an answer that is ready
    but for this check. An administrator's decision is seen at once."""
    global _recent
    at, decided = now(), reviews()
    known = _recent
    if known and known[1] == decided and at - known[2] <= RECENT_S:
        return known[0]
    figures = fingerprint()
    _recent = (figures, decided, at)
    return figures


def shared() -> str:
    """`fingerprint`, read once for all that one request asks of it."""
    return read_batch.get('catalogue_version', fingerprint)


def clear() -> None:
    global _recent
    _recent = None
    _contents.clear()
