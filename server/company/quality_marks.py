"""Warnings beside a figure on the Финансы tab (ТЗ v2 §5).

An error withholds a figure («нет данных»); a warning keeps it and marks it
«?» with the reason, and no growth is formed to or from it:

    REPEATED_VALUE   exactly the previous period's figure, not nought — a
                     filing copied forward (UZHM 2025 revenue = 2024's)
    JUMP             a size line (revenue, costs, assets, liabilities,
                     equity, loans, deposits) more than 8× or under 1/8 of the
                     previous period — check the units. Profit and cash lines
                     swing through nought and are left out: measured on the
                     local copy, they made nine in ten of the jumps.
                     Not marked in a period the issuer visibly grew in
                     (`grew`): assets beyond 8× on new funding, with equity
                     within 8× and both balances adding up. Anor Bank's
                     first full year, 2021, grew its assets 10.6× on deposits
                     (liabilities 158×, equity 1.9×); a units slip rescales
                     equity with the rest, and a single misread line leaves
                     the assets where they were.
    OTHER_ABOVE_REVENUE  other operating income (090) above revenue (010)

The previous period is the year before for an annual, the quarter before for
a quarter. Sums only: a ratio may legitimately repeat.

Two errors are decided here too:

    LINES_COPIED      two sibling lines of one period with the same non-nought
                      sum (DRBK 2021 demand = term deposits). Which of them is
                      the copy cannot be told, so both are withheld. Only
                      siblings: a parent equal to its only child is
                      arithmetic, not a copy.
    BALANCE_MISMATCH  total assets differ from equity + liabilities by more
                      than the statement table tolerates
                      (financial_columns.observations: 0.1%). BIOK's 2024
                      annual states 2023's asset side beside 2024's funding
                      side; which is right the filing cannot say, so the three
                      totals and the ratios struck on them are withheld. The
                      lines are rounded one by one, so a bank's −28 million on
                      4.36 trillion (GRBK 2025) is not a mismatch.
"""
from __future__ import annotations

import re
from typing import Any

JUMP_FACTOR = 8
# Lines that legitimately hold still: capital is unchanged for years.
STEADY_FIELDS = {'share_capital', 'charter_capital'}
SIZE_FIELDS = {'net_revenue', 'cost_of_sales', 'operating_expenses', 'total_assets', 'total_liabilities',
               'total_equity', 'loans_gross', 'customer_funds', 'premiums_written', 'interest_income'}


def _previous(period: str) -> str | None:
    if re.fullmatch(r'\d{4}', period):
        return str(int(period) - 1)
    match = re.fullmatch(r'(\d{4})Q([1-4])', period)
    if not match:
        return None
    year, quarter = int(match.group(1)), int(match.group(2))
    return f'{year - 1}Q4' if quarter == 1 else f'{year}Q{quarter - 1}'


SIBLINGS = (('demand_deposits', 'savings_deposits', 'term_deposits'), ('cost_of_sales', 'operating_expenses'),
            ('interest_income', 'noninterest_income'), ('total_liabilities', 'total_equity'),
            ('net_revenue', 'other_operating_income'), ('premiums_written', 'investment_other_income'),
            ('dividend_income', 'revaluation_other_income'))


def copied_lines(series: dict[str, Any]) -> dict[str, list[str]]:
    """period → sibling fields that carry one another's sum."""
    out: dict[str, set[str]] = {}
    for group in SIBLINGS:
        for i, first in enumerate(group):
            for second in group[i + 1:]:
                a = (series.get(first) or {}).get('values') or {}
                b = (series.get(second) or {}).get('values') or {}
                for period, value in a.items():
                    if value and value == b.get(period):
                        out.setdefault(period, set()).update((first, second))
    return {period: sorted(fields) for period, fields in out.items()}


def _jumped(value: float | None, before: float | None) -> bool:
    return bool(value and before) and (value > 0) == (before > 0) and not 1 / JUMP_FACTOR <= value / before <= JUMP_FACTOR


def grew(series: dict[str, Any], period: str) -> bool:
    """Whether the issuer's balance grew past the jump bound on new funding.

    Both periods' balances must be stated and add up, total assets must jump
    upward and equity must not: a statement read in the wrong unit moves
    equity with everything else, and a single misread line leaves total
    assets where they were.
    """
    from catalogue.fields import balance_mismatch

    before = _previous(period)
    assets, equity, liabilities = (((series.get(f) or {}).get('values') or {}) for f in BALANCE_FIELDS)
    for p in (period, before):
        if any(side.get(p) is None for side in (assets, equity, liabilities)):
            return False
        if balance_mismatch(assets[p], equity[p], liabilities[p]):
            return False
    return (assets[period] > assets[before] > 0 and _jumped(assets[period], assets[before])
            and equity[before] > 0 and not _jumped(equity[period], equity[before]))


def marks(series: dict[str, Any]) -> dict[str, dict[str, str]]:
    """field → period → warning code."""
    out: dict[str, dict[str, str]] = {}
    growth: dict[str, bool] = {}
    for field, entry in series.items():
        if not entry.get('money') or field in STEADY_FIELDS:
            continue
        values = entry.get('values') or {}
        for period, value in values.items():
            before = values.get(_previous(period) or '')
            if not value or not before:
                continue
            if value == before:
                out.setdefault(field, {})[period] = 'REPEATED_VALUE'
            elif field in SIZE_FIELDS and _jumped(value, before):
                if period not in growth:
                    growth[period] = grew(series, period)
                if not growth[period]:
                    out.setdefault(field, {})[period] = 'JUMP'
    revenue = (series.get('net_revenue') or {}).get('values') or {}
    for period, other in ((series.get('other_operating_income') or {}).get('values') or {}).items():
        if other and revenue.get(period) is not None and other > max(revenue[period], 0):
            out.setdefault('other_operating_income', {}).setdefault(period, 'OTHER_ABOVE_REVENUE')
    return out


BALANCE_FIELDS = ('total_assets', 'total_equity', 'total_liabilities')
# The lines each published ratio is computed from: a ratio goes with any of them.
RATIO_INPUTS = {
    'loans_to_deposits': ('loans_gross', 'customer_funds'), 'cost_of_risk': ('loans_gross',),
    'gross_margin': ('gross_profit', 'net_revenue'), 'net_margin': ('net_profit', 'net_revenue'),
    'roe': ('net_profit', 'total_equity'), 'roa': ('net_profit', 'total_assets'),
    'debt_ratio': ('total_liabilities', 'total_assets'), 'debt_to_equity': ('total_liabilities', 'total_equity'),
    'total_asset_turnover': ('net_revenue', 'total_assets'),
}


def unbalanced(series: dict[str, Any]) -> dict[str, tuple[float, float]]:
    """period → (assets, equity + liabilities) where the two sides disagree."""
    from catalogue.fields import balance_mismatch

    assets, equity, liabilities = (((series.get(f) or {}).get('values') or {}) for f in BALANCE_FIELDS)
    return {period: (total, equity[period] + liabilities[period]) for period, total in assets.items()
            if balance_mismatch(total, equity.get(period), liabilities.get(period))}


def _withhold_balance(data: dict[str, Any]) -> list[dict[str, Any]]:
    series = data.get('series') or {}
    notes = []
    for period, (total, funding) in unbalanced(series).items():
        for field in BALANCE_FIELDS:
            series[field]['values'].pop(period, None)
        for ratio, inputs in RATIO_INPUTS.items():
            if set(inputs) & set(BALANCE_FIELDS):
                ((series.get(ratio) or {}).get('values') or {}).pop(period, None)
        notes.append({'period': period, 'code': 'BALANCE_MISMATCH', 'fields': list(BALANCE_FIELDS),
                      'assets': total, 'equity_and_liabilities': funding})
    return notes


def _withhold_ratios_on_replaced_assets(data: dict[str, Any]) -> list[dict[str, Any]]:
    """Ratios the source worked out from an asset total the page replaced.

    The indicator feed computes ROA and debt ratio from the filed total; where
    that total gave way to the next year's opening (BIOK 2024: 94 799 303 filed,
    137 385 868 settled) they describe a balance the page no longer shows —
    ROA 33.73% beside assets on which it would be 23.28%. They are withheld,
    with their own note, rather than recomputed under another definition.
    """
    series = data.get('series') or {}
    notes = []
    for gap in data.get('data_gaps') or []:
        if gap.get('code') != 'ASSETS_FROM_NEXT_OPENING':
            continue
        period = gap.get('period')
        held = [ratio for ratio, inputs in RATIO_INPUTS.items() if 'total_assets' in inputs
                and ((series.get(ratio) or {}).get('values') or {}).pop(period, None) is not None]
        if held:
            notes.append({'period': period, 'code': 'RATIO_ON_REPLACED_ASSETS', 'fields': held})
    return notes


def apply(data: dict[str, Any]) -> dict[str, Any]:
    series = data.get('series') or {}
    mismatched = _withhold_balance(data) + _withhold_ratios_on_replaced_assets(data)
    copied = copied_lines(series)
    for period, fields in copied.items():
        for field in fields:
            series[field]['values'].pop(period, None)
    # Its own note even beside another for the period: the blank cells say why.
    data['data_gaps'] = list(data.get('data_gaps') or []) + mismatched + [
        {'period': p, 'code': 'LINES_COPIED', 'fields': f} for p, f in copied.items()]
    for field, periods in marks(series).items():
        series[field]['warnings'] = periods
    return data
