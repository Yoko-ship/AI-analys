"""Comparison lines of every issuer of the catalogue in one response.

The catalogue's issuer page ranks a company among all issuers drawn on the
same page — banks among banks, everyone else (insurers, leasing companies and
funds included, `issuer_forms`) among enterprises — and lists every issuer in
its data-quality registry. Each of those
needs a handful of statement lines for 2020 onwards; asking for ~60 statement
tables would cost ~60 round trips. This module reads them once and keeps the
result until a filing or a reviewed figure changes (`fingerprint`).
"""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from catalogue.version import fingerprint, reviews
from server import parallel
from server.catalog import issuer_forms, issuer_twelve
from server.catalog.table_rows import UNUSABLE, _number, _slot, _usable, _values, lines_of  # noqa: F401 — read from here by the other pages
from server.last_good import LastGood, Partial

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

def universe(**which):
    from server.terminal.service import universe as listed
    return listed(**which)


def load_columns(ticker, **kwargs):
    from catalogue.read_batch import scope as read_scope
    from financial_columns.service import load
    with read_scope():
        return load(ticker, **kwargs)


def audit_badge(ticker):
    from audit.store import ticker_badge
    return ticker_badge(ticker)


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
    return {'name': company.get('name') or company.get('company_name') or ticker, 'sector': company.get('sector'),
            'kind': kind, 'template': own, 'tickers': company.get('tickers') or [ticker], 'columns': slots, 'lines': lines,
            # What the unified calculation reads (server.metrics.base); not sent to the page.
            'twelve': issuer_twelve.read(ticker, own, full, load_columns)}


def _read_all() -> dict[str, Any] | Partial:
    key, issuers, failed = fingerprint(), {}, None
    companies = universe()
    listed = {c['ticker'] for c in companies}
    # Issuers no list compares (bonds only): the unified record is theirs too.
    others, unlisted = [c for c in universe(all_filings=True) if c['ticker'] not in listed], {}
    for company, (issuer, error) in zip([*companies, *others], parallel.each(_issuer, [*companies, *others])):
        if error:  # one broken filing must not empty the group
            logger.error("peer pack: %s unavailable: %s", company.get('ticker'), error)
            failed = error
        elif issuer:
            (issuers if company['ticker'] in listed else unlisted)[company['ticker']] = issuer
    if failed and not issuers:
        raise RuntimeError(f'no issuer could be read: {failed}')
    pack = {'ok': True, 'unit': 'UZS_thousand', 'from_year': FROM_YEAR, 'version': key, 'issuers': issuers, 'unlisted': unlisted}
    return Partial(pack) if failed else pack


_pack = LastGood(_read_all)


def build() -> dict[str, Any]:
    """The pack; `version` names the filing state it was read at, which can be
    the one before while a new filing is being read in."""
    return _pack.get(*_state())


def current() -> dict[str, Any]:
    """`build` that waits for a filing being read in, for what is kept (server.last_good)."""
    return _pack.get(*_state(), current=True)


def _state():
    return fingerprint(), reviews()


async def abuild() -> dict[str, Any]:
    """`build` for a request: waits without holding a thread."""
    return await _pack.aget(*await asyncio.to_thread(_state))


def with_audit(pack: dict[str, Any]) -> dict[str, Any]:
    """The pack with each issuer's audit badge as of now."""
    def audit(ticker):
        try:
            badge = audit_badge(ticker) or {}
            return {field: badge.get(field) for field in AUDIT_FIELDS}
        except Exception:  # noqa: BLE001 — the pack must survive an audit outage
            logger.exception("audit badge unavailable for %s", ticker)
            return None
    return {**{k: v for k, v in pack.items() if k != 'unlisted'}, 'issuers': {t: {**{k: v for k, v in issuer.items() if k != 'twelve'}, 'audit': audit(t)}
                                for t, issuer in pack['issuers'].items()}}


def clear():
    _pack.clear()
