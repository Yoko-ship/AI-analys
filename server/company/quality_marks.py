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
    OTHER_ABOVE_REVENUE  other operating income (090) above revenue (010)

The previous period is the year before for an annual, the quarter before for
a quarter. Sums only: a ratio may legitimately repeat.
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


def marks(series: dict[str, Any]) -> dict[str, dict[str, str]]:
    """field → period → warning code."""
    out: dict[str, dict[str, str]] = {}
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
            elif field in SIZE_FIELDS and (value > 0) == (before > 0) and not 1 / JUMP_FACTOR <= value / before <= JUMP_FACTOR:
                out.setdefault(field, {})[period] = 'JUMP'
    revenue = (series.get('net_revenue') or {}).get('values') or {}
    for period, other in ((series.get('other_operating_income') or {}).get('values') or {}).items():
        if other and revenue.get(period) is not None and other > max(revenue[period], 0):
            out.setdefault('other_operating_income', {}).setdefault(period, 'OTHER_ABOVE_REVENUE')
    return out


def apply(data: dict[str, Any]) -> dict[str, Any]:
    series = data.get('series') or {}
    for field, periods in marks(series).items():
        series[field]['warnings'] = periods
    return data
