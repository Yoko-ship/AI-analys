"""Every filed period's balance totals, for the auditor's FIN-01.

The same lines the catalogue's «Качество данных» table reads (the statement
tables of `financial_columns`, the template view's cell first, as
`peer_pack` merges them), but from 2015: the site shows the annual balance from
that year, so the auditor holds every year it shows to the identity, not only
the catalogue's grid from 2020. These are raw filed totals — the auditor does
its own arithmetic on them.
"""
from __future__ import annotations

import logging
import re
from typing import Any

from server.catalog import issuer_forms, peer_pack

logger = logging.getLogger(__name__)

FROM_YEAR = 2015
# assets, liabilities, equity — per page the issuer is drawn on.
TOTALS = {'bank': ('BANK_BS:14', 'BANK_BS:25', 'BANK_BS:30'), 'industry': ('F1:400', 'F1:770', 'F1:480')}
THOUSAND_TO_MILLION = 1e-3


def period_of(key) -> tuple[str, str] | tuple[None, None]:
    """A column key as the board labels a period, and as a reader names it:
    '2025' → ('2025A', '2025'); 'asof:2026-09-30' → ('2026Q3', '9 мес. 2026')."""
    k = str(key or '')
    if re.fullmatch(r'\d{4}', k):
        return f'{k}A', k
    m = re.fullmatch(r'(?:asof:)?(\d{4})-(\d{2})-\d{2}', k)
    if not m:
        return None, None
    year, month = m.group(1), int(m.group(2))
    if month == 12:
        return f'{year}A', year
    return f'{year}Q{(month + 2) // 3}', f'{month} мес. {year}'


def _number(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number else None


def periods(kind, columns, lines) -> dict[str, Any]:
    """{kind, periods: [{period, label, assets, liabilities, equity}]} in millions."""
    names = TOTALS['bank' if kind == 'bank' else 'industry']
    out = []
    for n, key in enumerate(columns):
        if str(key).startswith('ttm:'):
            continue
        period, label = period_of(key)
        if period is None:
            continue
        values = []
        for line in names:
            row = lines.get(line) or []
            raw = _number(row[n]) if n < len(row) else None
            values.append(None if raw is None else raw * THOUSAND_TO_MILLION)
        if all(v is None for v in values):
            continue
        out.append({'period': period, 'label': label, 'assets': values[0], 'liabilities': values[1], 'equity': values[2]})
    return {'kind': 'bank' if kind == 'bank' else 'industry', 'periods': out}


def _issuer(ticker):
    read = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False, from_year=FROM_YEAR)
    full = peer_pack.load_columns(ticker, view='full', **read)
    own = full.get('template')
    if not own:
        return None
    kind = issuer_forms.drawn_kind(own)
    wanted = TOTALS[kind]
    sources = {issuer_forms.source_line(own, line) for line in wanted}
    template = peer_pack.load_columns(ticker, view='template', **read)
    full_values, full_slots = peer_pack._values(full, sources)
    template_values, template_slots = peer_pack._values(template, sources)
    full_values, template_values = issuer_forms.as_drawn(own, full_values), issuer_forms.as_drawn(own, template_values)
    slots = sorted(set(full_slots) | set(template_slots), key=lambda k: (k.removeprefix('asof:')[:4], k.startswith('asof:')))
    lines = {}
    for line in wanted:
        a, b = template_values.get(line, {}), full_values.get(line, {})
        lines[line] = [a.get(k) if a.get(k) is not None else b.get(k) for k in slots]
    return periods(kind, slots, lines)


def collect() -> dict[str, dict[str, Any]]:
    """{ticker: periods(…)} for every issuer of the catalogue; one unreadable
    issuer is left out, not the run."""
    out = {}
    for company in peer_pack.universe():
        ticker = company.get('ticker')
        try:
            found = _issuer(ticker)
        except Exception:  # noqa: BLE001
            logger.exception("audit statements: %s unavailable", ticker)
            continue
        if found and found['periods']:
            out[str(ticker).upper()] = found
    return out
