"""«Кварталы» of the issuer page's statement tables.

Each column is three months ending at a quarter end. Income lines are the
quarter alone, from financial_columns' period arithmetic over the cumulative
NSBU filings (Q1 as filed, Qn = YTD(n) − YTD(n−1), Q4 = annual − nine
months); balance lines are the snapshot at the quarter end. Amounts are
millions, as on the annual view.

THE WITNESS LINE. Revenue to date cannot fall within a year (a bank's
interest income likewise). Where a year's running totals, annual included,
say it does, one filing misstates its period and a quarter differenced from
it is an impossible figure: 25 negative revenue quarters across 54 issuers
on the 2026-11-07 data (YGSY 9M 2023 below its half-year, OHDN's 2025
annual below nine months, SQBN's empty 2024 annual). The longest rising run
of the year's totals names the odd filing (`periods.rising_chain`, the same
rule as the «Финансы» tab); every income line of the quarters resting on it
is withdrawn and the quarter is listed in `withdrawn`. So is a quarter that
rests on last year's column of a later report repeating another period: the
revenue and the profit of two running totals are the same (PLST printed all of
2025 as its six and its nine months: nought for two quarters of a year that
lost 3.8 bn). Two reports of the periods themselves may stand still: nothing
was earned between them. Balance lines stay:
they are a statement of some real date.

AS FILED. A line the arithmetic checks refused leaves its quarter without a
figure. Where the page may show the filed amount (financial_columns.as_filed),
`asFiled` carries it, marked, apart from the lines: a balance line and the
first quarter as filed, a later quarter as the difference of the two filed
running totals (`calc`). Not in a withdrawn quarter, and not where a gross
total falls within the year.
"""
from __future__ import annotations

from typing import Any

from financial_columns import as_filed
from financial_columns.periods import rising_chain
from server.catalog import issuer_forms
from server.catalog import issuer_model as m
from server.catalog import issuer_view
from server.catalog.peer_pack import _values, lines_of
from server.catalog.table_rows import UNUSABLE, corrected, refused

WITNESS = {'industry': 'F2:010', 'bank': 'BANK_PL:1л'}
PROFIT = 'F2:270'  # a bank's form has no column of last year
QUARTER_END = {'03-31': 1, '06-30': 2, '09-30': 3, '12-31': 4}
_END_OF = {q: mmdd for mmdd, q in QUARTER_END.items()}
# Lines whose running total only grows within a year (cost of sales grows below zero).
GROSS = frozenset({'F2010', 'F2020', 'II', 'IL', 'IE', 'NI', 'NE', 'OPX'})


def _number(value):
    try:
        return None if value is None else float(value)
    except (TypeError, ValueError):
        return None


def _line(table, line_id, filed=False) -> dict[str, float]:
    """{column key: value} of one line, empty cells left out; with `filed`,
    a bank line's refused amount too (forms 1 and 2 keep theirs in the value)."""
    row = next((r for r in lines_of(table) if r.get('id') == line_id), None)
    cells = (row or {}).get('cells') or {}
    return {k: v for k, c in cells.items()
            if (v := _number((c or {}).get('value') if (c or {}).get('value') is not None or not filed else as_filed.amount(c))) is not None}


def _merged(template, full) -> tuple[list[str], dict[str, list]]:
    """Quarter-end dates and every line of both views; a filled template cell wins."""
    t_values, t_slots = _values(template)
    f_values, f_slots = _values(full)
    slots = sorted(s for s in set(t_slots) | set(f_slots) if s[10:] in QUARTER_END)
    lines = {}
    for line in set(t_values) | set(f_values):
        a, b = t_values.get(line, {}), f_values.get(line, {})
        lines[line] = [a.get(k) if a.get(k) is not None else b.get(k) for k in slots]
    return slots, lines


def _repeated(template, interim, annual) -> dict[int, set[int]]:
    """{year: quarters} whose running total, taken from last year's column of a
    later report, is that of another period to the last digit."""
    totals: dict[int, dict[int, list]] = {}
    for table, ends in ((interim, {'06-30': 2, '09-30': 3}), (annual, {'': 4})):
        rows = {r.get('id'): r.get('cells') or {} for r in lines_of(table)}
        revenue, profit = (rows.get(issuer_forms.source_line(template, line)) or {} for line in (WITNESS['industry'], PROFIT))
        for key, cell in revenue.items():
            q = ends.get(key[5:]) if key[:4].isdigit() else None
            pair = tuple(_number((c or {}).get('value')) for c in (cell, profit.get(key)))  # a refused amount too: it is compared, not shown
            if q and all(pair):
                totals.setdefault(int(key[:4]), {})[q] = [pair, (profit.get(key) or {}).get('role') == 'COMPARATIVE']
    return {year: odd for year, points in totals.items()
            if (odd := {q for q, (pair, borrowed) in points.items() if borrowed and any(pair == other for k, (other, _) in points.items() if k != q)})}


def withdrawn_quarters(template, quarter, interim, annual, filed=False) -> list[str]:
    """Quarter ends whose income rests on a filing the year's running revenue contradicts."""
    witness = issuer_forms.source_line(template, WITNESS[issuer_forms.drawn_kind(template)])
    totals: dict[int, list[tuple[int, float]]] = {}
    for key, v in _line(quarter, witness, filed).items():
        if key.endswith('-03-31'):
            totals.setdefault(int(key[:4]), []).append((1, v))
    for key, v in _line(interim, witness, filed).items():
        q = QUARTER_END.get(key[5:])
        if q in (2, 3):
            totals.setdefault(int(key[:4]), []).append((q, v))
    for key, v in _line(annual, witness, filed).items():
        if len(key) == 4 and key.isdigit():
            totals.setdefault(int(key), []).append((4, v))
    out = set()
    for year, points in totals.items():
        points.sort()
        if len(points) < 2:
            continue
        for q in {q for q, _ in points} - rising_chain(points):
            # Quarter q is differenced from the odd total, and so is the next one.
            out.update(f'{year}-{_END_OF[k]}' for k in ((q, q + 1) if q < 4 else (4,)))
    for year, odd in (_repeated(template, interim, annual) if issuer_forms.drawn_kind(template) == 'industry' else {}).items():
        out.update(f'{year}-{_END_OF[k]}' for q in odd for k in (q, q + 1))
    return sorted(out)


def _running(quarter, interim, annual) -> dict[tuple[int, int], dict[str, tuple]]:
    """{(year, quarter): {line: (running total, reason)}} in thousands. The
    reason is None for a sound total; a refused one has its filed amount, or
    None where that may not be shown."""
    out: dict[tuple[int, int], dict[str, tuple]] = {}
    for table, ends in ((quarter, {'-03-31': 1}), (interim, {'-06-30': 2, '-09-30': 3}), (annual, {'': 4})):
        keys = {k: (int(k[:4]), ends[k[4:]]) for k in (str(c['key']) for c in table.get('columns') or [])
                if k[:4].isdigit() and k[4:] in ends}
        for row in lines_of(table):
            for key, at in keys.items():
                cell = (row.get('cells') or {}).get(key) or {}
                if cell.get('period_start') not in (None, f'{key[:4]}-01-01'):
                    continue  # a year of its own does not start in January
                if cell.get('quality') == 'blocked':
                    amount = as_filed.amount(cell)
                    total = (None if amount is None else float(amount), cell.get('reason'))
                elif cell.get('quality') in UNUSABLE or (value := _number(cell.get('value'))) is None:
                    continue
                else:
                    total = (value, None)
                out.setdefault(at, {})[row.get('id')] = total
    return out


def _as_filed(co, template, quarter, full, interim, annual, slots) -> dict[str, list]:
    """`asFiled` of the quarters ({code: [{v, reason, calc?} | None]}), in millions."""
    out = m.as_filed(co, slots, *(issuer_forms.as_drawn(template, refused(quarter, full, slots, field)) for field in ('filed', 'reason')))
    running = {at: issuer_forms.as_drawn(template, lines) for at, lines in _running(quarter, interim, annual).items()}
    odd = set(withdrawn_quarters(template, quarter, interim, annual, filed=True))
    codes = {line: code for lines in running.values() for line in lines
             if (code := m.line_code(co.kind, line)) and issuer_view.is_flow(co.kind, code)}
    for code in [c for c in out if issuer_view.is_flow(co.kind, c)]:
        # Past the first quarter the cell itself is only told that an input is refused.
        out[code] = [x if slot.endswith('-03-31') and slot[5:] not in odd else None for slot, x in zip(slots, out[code])]
    for i, slot in enumerate(slots):
        year, q = int(slot[5:9]), QUARTER_END[slot[10:]]
        if q == 1 or slot[5:] in odd:
            continue
        now, before = running.get((year, q), {}), running.get((year, q - 1), {})
        for line, code in codes.items():
            if co.g(code, i) is not None or line not in now or line not in before:
                continue
            (a, why_a), (b, why_b) = now[line], before[line]
            if not (why_a or why_b):
                continue
            if a is None or b is None:
                cell = {'v': None, 'reason': why_a if a is None else why_b}
            elif code in GROSS and (abs(a) < abs(b) or a * b < 0):
                cell = {'v': None, 'reason': 'RUNNING_TOTAL_FELL'}
            else:
                cell = {'v': (a - b) * m.THOUSAND_TO_BASE, 'reason': why_a or why_b, 'calc': True}
            out.setdefault(code, [None] * len(slots))[i] = cell
    return {code: row for code, row in out.items() if any(row)}


def quarter_view(template, quarter_template, quarter_full, interim, annual) -> dict[str, Any]:
    """Quarters of an issuer of this template, drawn as its page draws it (`issuer_forms`)."""
    kind = issuer_forms.drawn_kind(template)
    slots, raw = _merged(quarter_template, quarter_full)
    raw = issuer_forms.as_drawn(template, raw)
    grid = {'keys': slots, 'index': {s: i for i, s in enumerate(slots)}, 'n': len(slots), 'ytd': -1, 'months': 3}
    co = m.Issuer('', kind, grid, m.series(kind, grid, slots, raw))
    keys = [s.removeprefix('asof:') for s in slots]
    withdrawn = [k for k in withdrawn_quarters(template, quarter_template, interim, annual) if k in keys]
    gone = {keys.index(k) for k in withdrawn}
    lines = {code: [None if i in gone and issuer_view.is_flow(kind, code) else v for i, v in enumerate(row)]
             for code, row in co.d.items()}
    view = {'kind': kind, 'keys': keys, 'lines': lines, 'withdrawn': withdrawn,
            'asFiled': _as_filed(co, template, quarter_template, quarter_full, interim, annual, slots),
            'corrected': m.corrected(kind, grid, lines, slots, issuer_forms.as_drawn(template, corrected(quarter_template, quarter_full, slots)))}
    if kind == 'industry':
        co.d = lines
        view['badBal'] = [m.bad_bal(co, i) for i in range(grid['n'])]
    return view


def convert(view: dict[str, Any], rates: list[dict]) -> dict[str, Any]:
    """The same quarters in dollars: income at the quarter's average month-end
    rate, balance lines at the quarter-end rate."""
    kind = view['kind']
    out = dict(view)
    out['lines'] = {code: [issuer_view._scale(v, rates[i]['flow' if issuer_view.is_flow(kind, code) else 'stock'])
                           for i, v in enumerate(row)] for code, row in view['lines'].items()}
    out['asFiled'] = issuer_view.convert_as_filed(kind, view['asFiled'], lambda i: rates[i]['flow'], lambda i: rates[i]['stock'])
    out['corrected'] = issuer_view.convert_as_filed(kind, view['corrected'], lambda i: rates[i]['flow'], lambda i: rates[i]['stock'], 'filed')
    out['rates'] = rates
    return out
