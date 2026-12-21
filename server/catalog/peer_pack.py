"""Comparison lines of every issuer of the catalogue in one response.

The catalogue's issuer page ranks a company among all issuers drawn on the
same page — banks among banks, everyone else (insurers, leasing companies and
funds included, `issuer_forms`) among enterprises — and lists every issuer in
its data-quality registry. Each of those
needs a handful of statement lines for 2020 onwards; asking for ~60 statement
tables would cost ~60 round trips. This module reads them once and keeps the
result until a filing version or an audit run changes.
"""
from __future__ import annotations

from datetime import date
import hashlib
import logging
import threading
from typing import Any

from server.catalog import issuer_forms

logger = logging.getLogger(__name__)

FROM_YEAR = 2020

# The lines the page's formulas read (frontend/src/features/catalog/issuer/model.js).
INDUSTRY_LINES = (
    'F2:010', 'F2:020', 'F2:030', 'F2:100', 'F2:180', 'F2:240', 'F2:250', 'F2:270',
    'F1:011', 'F1:021', 'F1:130', 'F1:390', 'F1:400', 'F1:480', 'F1:600', 'F1:770',
)
BANK_LINES = (
    'BANK_PL:1л', 'BANK_PL:1з', 'BANK_PL:2л', 'BANK_PL:3а', 'BANK_PL:4б', 'BANK_PL:4е', 'BANK_PL:5б', 'BANK_PL:5е', 'BANK_PL:7з',
    'BANK_PL:9', 'BANK_PL:11',
    'BANK_BS:1', 'BANK_BS:2', 'BANK_BS:3', 'BANK_BS:4а', 'BANK_BS:5а', 'BANK_BS:6', 'BANK_BS:7',
    'BANK_BS:7а', 'BANK_BS:7б', 'BANK_BS:7в', 'BANK_BS:7г', 'BANK_BS:8а', 'BANK_BS:14',
    'BANK_BS:15', 'BANK_BS:16', 'BANK_BS:17', 'BANK_BS:25', 'BANK_BS:30', 'DERIVED:customer_funds',
)
LINES = {'industry': INDUSTRY_LINES, 'bank': BANK_LINES}
AUDIT_FIELDS = ('status', 'blocking', 'warnings', 'metrics_withheld', 'reasons', 'last_run_at')

_lock = threading.Lock()
_cache: dict[str, Any] = {}


def universe():
    from server.terminal.service import universe as listed
    return listed()


def load_columns(ticker, **kwargs):
    from catalogue.read_batch import scope as read_scope
    from financial_columns.service import load
    with read_scope():
        return load(ticker, **kwargs)


def audit_badge(ticker):
    from audit.store import ticker_badge
    return ticker_badge(ticker)


def fingerprint() -> str:
    """Changes when any NSBU filing version, the audit run or the day changes."""
    from catalogue.storage import get_catalog_conn
    import dbx
    digest = hashlib.sha256(date.today().isoformat().encode())
    c = get_catalog_conn()
    try:
        if 'financial_form_heads' in dbx.tables(c):
            for row in c.execute("SELECT issuer_id,period_end,version_id FROM financial_form_heads "
                                 "WHERE standard='NSBU' AND scope='separate' ORDER BY issuer_id,period_end"):
                digest.update(f"{row['issuer_id']}|{row['period_end']}|{row['version_id']};".encode())
    finally:
        c.close()
    try:
        from audit.store import latest_run
        run = latest_run() or {}
        digest.update(str(run.get('id') or run.get('finished_at') or '').encode())
    except Exception:  # noqa: BLE001 — the pack must survive an audit outage
        logger.exception("audit run unavailable for the peer pack fingerprint")
    return digest.hexdigest()


def _number(value):
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return int(number) if number.is_integer() else number


def _slot(key) -> str:
    """One reporting period whichever view names it: the template keys the
    year-to-date column by its date, the full view as «asof:<date>»."""
    key = str(key)
    return f'asof:{key}' if len(key) == 10 and key[4] == '-' else key


def lines_of(table):
    """Every line a columns payload carries. The template view shows a chosen
    few as its statement (`rows`) and keeps the rest, with the same
    year-to-date cells, in `chart_rows` and `income_flow_rows`; the full view
    leaves a year-to-date income cell `not_applicable`. Reading `rows` alone
    lost bank line 5б from «9 мес.» of every bank, so currency dealing stayed
    gross there (review of 21.12.2026)."""
    seen, out = set(), []
    for key in ('rows', 'chart_rows', 'income_flow_rows'):
        for row in table.get(key) or []:
            if row.get('id') not in seen:
                seen.add(row.get('id'))
                out.append(row)
    return out


def _values(table, wanted=None):
    """{line: {slot: number}} of the lines the page reads (every line when
    `wanted` is None); TTM is never a period."""
    keys = [c['key'] for c in table.get('columns') or []
            if c.get('basis') != 'ttm' and not str(c.get('key', '')).startswith('ttm:')]
    out = {}
    for row in lines_of(table):
        if wanted is not None and row.get('id') not in wanted:
            continue
        cells = row.get('cells') or {}
        out[row['id']] = {_slot(key): _usable(cells.get(key)) for key in keys}
    return out, [_slot(key) for key in keys]


# Cells the statement layer refuted (a filed total its own lines contradict, a
# line filed twice) are gaps, as on the company page; a warning still shows.
UNUSABLE = frozenset({'blocked', 'missing', 'not_applicable'})


def _usable(cell):
    cell = cell or {}
    return None if cell.get('quality') in UNUSABLE else _number(cell.get('value'))


def _issuer(company):
    """The page's own merge (model.js mergeSeries): the template view carries
    year-to-date income, the full view the lines the template leaves out
    (F1:011/021, bank 4а…8а). A filled template cell wins."""
    ticker = company['ticker']
    read = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False, from_year=FROM_YEAR)
    full = load_columns(ticker, view='full', **read)
    own = full.get('template')
    if not own:
        return None
    kind = issuer_forms.drawn_kind(own)
    wanted = LINES[kind]
    sources = {issuer_forms.source_line(own, line) for line in wanted}
    if not any(r.get('id') in sources for r in lines_of(full)):
        return None
    template = load_columns(ticker, view='template', **read)
    full_values, full_slots = _values(full, sources)
    template_values, template_slots = _values(template, sources)
    full_values, template_values = issuer_forms.as_drawn(own, full_values), issuer_forms.as_drawn(own, template_values)
    slots = sorted(set(full_slots) | set(template_slots), key=lambda k: (k.removeprefix('asof:')[:4], k.startswith('asof:')))
    lines = {}
    for line in wanted:
        a, b = template_values.get(line, {}), full_values.get(line, {})
        values = [a.get(k) if a.get(k) is not None else b.get(k) for k in slots]
        if any(v is not None for v in values):
            lines[line] = values
    if not lines:
        return None
    keys = slots
    try:
        badge = audit_badge(ticker) or {}
        audit = {field: badge.get(field) for field in AUDIT_FIELDS}
    except Exception:  # noqa: BLE001
        logger.exception("audit badge unavailable for %s", ticker)
        audit = None
    return {'name': company.get('name') or company.get('company_name') or ticker, 'sector': company.get('sector'),
            'kind': kind, 'template': own, 'tickers': company.get('tickers') or [ticker], 'columns': keys, 'lines': lines, 'audit': audit}


def build() -> dict[str, Any]:
    key = fingerprint()
    with _lock:
        cached = _cache.get(key)
        if cached is not None:
            return cached
        issuers = {}
        for company in universe():
            try:
                issuer = _issuer(company)
            except Exception:  # noqa: BLE001 — one broken filing must not empty the group
                logger.exception("peer pack: %s unavailable", company.get('ticker'))
                continue
            if issuer:
                issuers[company['ticker']] = issuer
        pack = {'ok': True, 'unit': 'UZS_thousand', 'from_year': FROM_YEAR, 'issuers': issuers}
        _cache.clear()
        _cache[key] = pack
        return pack


def clear():
    with _lock:
        _cache.clear()
