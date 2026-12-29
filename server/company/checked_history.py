"""The company's report history as the catalogue stands by it.

The history is read from a store of its own (`financial_indicators`), so what
the catalogue corrected or refused was still shown and divided by here: the
profit of 2025 of UZMK and UZIR in the report tab, the year table and the
summary, and DORI's 2023 ten times too small. Amounts are laid before the
page's own guards judge them; refusals go last, so that no later step puts a
refused line back. The ratios the company itself published stay its own.
"""
from __future__ import annotations

import re
from typing import Any

from server.company.quality_marks import RATIO_INPUTS
from server.metrics import checked
from server.metrics.refused import end_of, refuses

SCALE = 1000  # a record's lines are in thousands of sum, the history's in sums
BALANCE = ('total_assets', 'total_liabilities', 'total_equity')
NAMES = {'net_income': 'net_profit', 'revenue': 'net_revenue'}
# A bank's top line here is its total income, from its own form.
BANK_NAMES = {'net_income': 'net_profit', 'revenue': 'interest_income'}
# What is counted from a line: gone with it.
COUNTED = {'net_revenue': ('net_margin', 'gross_margin', 'operating_margin'), 'net_profit': ('net_margin',), 'gross_profit': ('gross_margin', 'gross_profit_margin'),
           'operating_income': ('operating_margin', 'ebit_margin'), 'profit_before_tax': ('finance_other_result',),
           # A bank's total income is these two (`financial_columns.bank_income`).
           'interest_income': ('net_revenue',), 'noninterest_income': ('net_revenue',)}
MARGINS = {'net_margin': 'net_profit', 'gross_margin': 'gross_profit', 'operating_margin': 'operating_income'}


def _values(series: dict, field: str) -> dict[str, Any]:
    return (series.get(field) or {}).get('values') or {}


def _names(record: dict) -> dict[str, str]:
    return BANK_NAMES if record.get('kind') == 'bank' else NAMES


def lay(data: dict[str, Any], record: dict | None) -> dict[str, Any]:
    """The checked amounts over the stored ones. A quarter's income here is of
    three months, a checked line runs from January: only balances are laid there.
    Every balance has its three totals, so one the store holds for no period is
    laid too (UZAL's equity of 2025, «not fully received» here alone); another
    line may not be on the company's form at all."""
    if not record:
        return data
    series, filled = data.get('series') or {}, {}
    for period in data.get('periods') or []:
        lines = (record.get('checked') or {}).get(end_of(period)) or {}
        year = re.fullmatch(r'\d{4}', str(period)) is not None
        changed = set()
        for field, amount in lines.items():
            name = _names(record).get(field, field)
            if amount is None or not (year or field in BALANCE):
                continue
            if name not in series:
                if field not in BALANCE:
                    continue
                series[name] = {'unit': 'UZS', 'money': True, 'values': {}}
            before = _values(series, name).get(period)
            if checked.same(before / SCALE, amount) if before is not None else field in checked.SUBTOTALS:
                continue
            series[name].setdefault('values', {})[period] = amount * SCALE
            filled.setdefault(period, set()).add(name)
            if before is not None:
                changed.add(name)
        if changed & set(BALANCE):  # of the same wrong column
            _values(series, 'cash').pop(period, None)
        if changed & {'gross_profit', 'operating_income'}:
            _values(series, 'operating_expenses').pop(period, None)
        for margin, line in MARGINS.items():
            if changed & {line, 'net_revenue'} and period in _values(series, margin) and not series[margin].get('filed'):
                above, revenue = _values(series, line).get(period), _values(series, 'net_revenue').get(period)
                _values(series, margin).pop(period)
                if above is not None and revenue:
                    series[margin]['values'][period] = round(above / revenue * 100, 4)
    gaps = []
    for gap in data.get('data_gaps') or []:
        if gap.get('code') == 'MISSING_FINANCIAL_FIELDS' and filled.get(gap.get('period')):
            left = [f for f in gap.get('fields') or [] if f not in filled[gap['period']]]
            if not left:
                continue
            gap = {**gap, 'fields': left}
        gaps.append(gap)
    if 'data_gaps' in data:
        data['data_gaps'] = gaps
    return data


def _refused(record: dict, period: str) -> set[str]:
    """The history's lines a check took off the period. A quarter is its running
    total less the one before, so it goes with either."""
    ends = [end_of(period)]
    if (quarter := re.fullmatch(r'(\d{4})Q([2-4])', str(period))):
        ends.append(end_of(f'{quarter[1]}Q{int(quarter[2]) - 1}'))
    lines = record.get('refused_lines') or {}
    out = {_names(record).get(field, field) for end in ends for field in lines.get(end) or ()}
    return out | (set(BALANCE) if refuses(record, ends[0]) else set())


def _absent_years(data: dict[str, Any], record: dict) -> list[dict[str, Any]]:
    """Notes on the full years between the table's columns that have none, where
    the filings differ on the year end: a hole in the table has its reason too
    (CBSK 2024), or one of them does not bear it out (MCBA 2024). A table of
    quarters has no such years."""
    years = {int(p) for p in data.get('periods') or [] if re.fullmatch(r'\d{4}', str(p))}
    unlike = {**{day: ('FILING_UNSOUND', fields) for day, fields in (record.get('unsound') or {}).items()},
              **{day: ('FILINGS_DIFFER', fields) for day, fields in (record.get('disputed') or {}).items()}}
    return [{'period': day[:4], 'code': code, 'fields': sorted({_names(record).get(f, f) for f in fields})}
            for day, (code, fields) in sorted(unlike.items(), reverse=True)
            if years and day.endswith('-12-31') and min(years) < int(day[:4]) < max(years) and int(day[:4]) not in years]


def withhold(data: dict[str, Any], record: dict | None) -> dict[str, Any]:
    """No refused line, and nothing counted from one; a note says why."""
    if not record:
        return data
    series, notes = data.get('series') or {}, _absent_years(data, record)
    for period in data.get('periods') or []:
        lines = _refused(record, period)
        gone = {f for f in lines if _values(series, f).get(period) is not None}
        # A line the filings disagree on is named even where the store has none of it: it is not «not collected yet».
        differ, unsound = ({_names(record).get(f, f) for f in ((record.get(kind) or {}).get(end_of(period)) or ())} for kind in ('disputed', 'unsound'))
        if not gone and not differ and not unsound:
            continue
        below = {name for f in gone for name in COUNTED.get(f, ())} | {ratio for ratio, inputs in RATIO_INPUTS.items() if gone & set(inputs)}
        for name in gone | below:
            if _values(series, name).pop(period, None) is not None:
                gone.add(name)
        notes.extend({'period': period, 'code': code, 'fields': sorted(fields)} for code, fields in (('FILINGS_DIFFER', differ), ('FILING_UNSOUND', unsound - differ), ('LINE_CHECK_FAILED', gone - differ - unsound)) if fields)
    if notes:
        data['data_gaps'] = [*(data.get('data_gaps') or []), *notes]
        if data.get('availability') == 'AVAILABLE':
            data['availability'] = 'PARTIAL'
    return data
