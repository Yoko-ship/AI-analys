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


def periods(kind, columns, lines, refuted=None) -> dict[str, Any]:
    """{kind, periods: [{period, label, assets, liabilities, equity, refuted}]} in
    millions; `refuted` lists the totals' form lines the statement layer refuted."""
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
        held = [line.split(':', 1)[1] for line in names
                if n < len((refuted or {}).get(line) or []) and _number(refuted[line][n]) is not None]
        out.append({'period': period, 'label': label, 'assets': values[0], 'liabilities': values[1], 'equity': values[2],
                    'refuted': held})
    return {'kind': 'bank' if kind == 'bank' else 'industry', 'periods': out}


def filed(lines, refuted, n) -> dict[str, list]:
    """Each line's amount as filed: the figure the tables use, or where the
    statement layer refuted it, the refuted amount — what the data check
    quotes for that period (issuer_model._refuted_balance_checks)."""
    out = {}
    for line in set(lines) | set(refuted):
        live, held = lines.get(line) or [None] * n, refuted.get(line) or [None] * n
        out[line] = [x if x is not None else y for x, y in zip(live, held)]
    return out


def _issuer(ticker):
    """The same merge of the same cells as the catalogue's statement view, so
    FIN-01 and the «Качество данных» table judge identical amounts."""
    from server.catalog import issuer_service

    read = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False, from_year=FROM_YEAR)
    full = peer_pack.load_columns(ticker, view='full', **read)
    own = full.get('template')
    if not own:
        return None
    kind = issuer_forms.drawn_kind(own)
    template = peer_pack.load_columns(ticker, view='template', **read)
    columns, lines = issuer_service._merged_lines(template, full)
    refuted = issuer_service._refuted_lines(template, full, columns)
    lines, refuted = issuer_forms.as_drawn(own, lines), issuer_forms.as_drawn(own, refuted)
    n = len(columns)
    # A refuted cell counts only where no usable figure stands, as in the model.
    held = {line: [r if x is None else None for x, r in zip(lines.get(line) or [None] * n, values)]
            for line, values in refuted.items()}
    return periods(kind, columns, filed(lines, held, n), held)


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
