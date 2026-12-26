"""The statement periods the auditor's rules judge, read off the catalogue's
lines: the totals (FIN-01) and the profit and loss lines (FIN-05), per filed
period, in millions. No data access here — `server.audit.statements` reads
every issuer's lines for the audit run, `of_issuer` reads one issuer's model
for its page, so both judge the same periods the same way.
"""
from __future__ import annotations

import re
from typing import Any

# assets, liabilities, equity — per page the issuer is drawn on.
TOTALS = {'bank': ('BANK_BS:14', 'BANK_BS:25', 'BANK_BS:30'), 'industry': ('F1:400', 'F1:770', 'F1:480')}
# The profit and loss lines, by what they are; a bank's form has no gross profit.
FLOWS = {'bank': {'pretax': 'BANK_PL:9', 'net_income': 'BANK_PL:11'},
         'industry': {'revenue': 'F2:010', 'gross_profit': 'F2:030', 'pretax': 'F2:240', 'net_income': 'F2:270'}}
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


def _less(a, b):
    return None if a is None or b is None else a - b


def periods(kind, columns, lines, refuted=None, scale=THOUSAND_TO_MILLION) -> dict[str, Any]:
    """{kind, periods: [{period, label, assets, liabilities, equity, revenue,
    gross_profit, pretax, net_income, refuted}]} in millions; `refuted` lists the
    totals' form lines the statement layer refuted. A period is filed when any
    of these lines is; `scale` turns the lines' unit into millions."""
    kind = 'bank' if kind == 'bank' else 'industry'
    names, flows = TOTALS[kind], FLOWS[kind]

    def value(line, n):
        row = lines.get(line) or []
        raw = _number(row[n]) if n < len(row) else None
        return None if raw is None else raw * scale

    out = []
    for n, key in enumerate(columns):
        if str(key).startswith('ttm:'):
            continue
        period, label = period_of(key)
        if period is None:
            continue
        values = [value(line, n) for line in names]
        flow = {name: value(line, n) for name, line in flows.items()}
        if all(v is None for v in [*values, *flow.values()]):
            continue
        held = [line.split(':', 1)[1] for line in names
                if n < len((refuted or {}).get(line) or []) and _number(refuted[line][n]) is not None]
        out.append({'period': period, 'label': label, 'assets': values[0], 'liabilities': values[1], 'equity': values[2],
                    'revenue': flow.get('revenue'), 'gross_profit': flow.get('gross_profit'),
                    **({'nii': _less(value('BANK_PL:1л', n), value('BANK_PL:2л', n))} if kind == 'bank' else {}),
                    'pretax': flow.get('pretax'), 'net_income': flow.get('net_income'), 'refuted': held})
    return {'kind': kind, 'periods': out}


def filed(lines, refuted, n) -> dict[str, list]:
    """Each line's amount as filed: the figure the tables use, or where the
    statement layer refuted it, the refuted amount — what the data check
    quotes for that period (issuer_model._refuted_balance_checks)."""
    out = {}
    for line in set(lines) | set(refuted):
        live, held = lines.get(line) or [None] * n, refuted.get(line) or [None] * n
        out[line] = [x if x is not None else y for x, y in zip(live, held)]
    return out


def of_issuer(co) -> dict[str, Any]:
    """`periods` of the catalogue page's own issuer model
    (server.catalog.issuer_model.Issuer, millions per grid period): the lines
    the «Качество данных» table judges, refuted totals at their filed amounts
    as `_issuer` holds them."""
    from server.catalog import issuer_model

    kind = 'bank' if co.kind == 'bank' else 'industry'
    n = co.grid['n']
    lines, held = {}, {}
    for line in (*TOTALS[kind], *FLOWS[kind].values()):
        code = issuer_model.line_code(kind, line)
        live = list(co.d.get(code) or [None] * n)
        lines[line] = live
        withheld = co.w.get(code)
        if withheld:
            held[line] = [r if x is None else None for x, r in zip(live, withheld)]
    return periods(kind, co.grid['keys'], filed(lines, held, n), held, scale=1.0)
