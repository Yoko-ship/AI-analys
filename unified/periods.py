"""Which twelve months an indicator covers (ТЗ §3), and when its report is old.

1. The latest report is annual: that year.
2. The last year, this year's cumulative period and the same period a year
   earlier are all there: year + this year's − last year's.
3. The earlier period is missing or contradicts its year: the last full year.

A part of a year is never multiplied up to a whole one.
"""
from __future__ import annotations

from calendar import monthrange
from datetime import date
from typing import Any

RULE = 'unified'
# Months a report stays fresh, counted from its balance date.
FRESH_ANNUAL, FRESH_INTERIM = 18, 12
# A running total of income may pass its year's by rounding, not by more.
RECONCILE_SHARE = 0.001


def month_end(year: int, month: int) -> date:
    return date(year, month, monthrange(year, month)[1])


def months_later(end: date, months: int) -> date:
    n = end.year * 12 + end.month - 1 + months
    return month_end(n // 12, n % 12 + 1)


def quarter_ends(end: date, count: int) -> list[date]:
    """The `count` quarter ends up to `end`, oldest first."""
    return [months_later(end, -3 * i) for i in range(count - 1, -1, -1)]


def is_old(end: date, today: date) -> bool:
    """Whether a report of this balance date has outlived its term."""
    return today > months_later(end, FRESH_ANNUAL if end.month == 12 else FRESH_INTERIM)


def _n(value) -> float | None:
    return None if value is None or isinstance(value, bool) else float(value)


def _quarter(row) -> int:
    return int(_n(row.get('quarter')) or 0)


def row_end(row: dict[str, Any] | None) -> date | None:
    """The balance date of a stored report row."""
    if not row or not row.get('year'):
        return None
    return month_end(int(row['year']), (_quarter(row) or 4) * 3)


def _same(a, b) -> bool:
    return a is not None and b is not None and abs(a - b) <= max(1.0, abs(a) * 1e-9)


def comparative_refuted(comparative, filed, annual) -> str | None:
    """Why the prior-year column of the latest report is not that period.

    The column is the issuer's own restatement and normally wins. Two misprints
    are not restatements: the whole previous year printed in it (PLST, 9 months
    of 2026: −3 829 and 1 686 are 2025's annual figures), and a nought where the
    report of that period has income (UZML: 0 beside 163). The nought is seen
    only against the report filed for the period itself; both income and profit
    equal to the year's to the last digit need no other witness.
    """
    pairs = [(_n(comparative.get(k)), _n((filed or {}).get(k)), _n((annual or {}).get(k))) for k in ('revenue', 'net_income')]
    if all(c is not None for c, _, _ in pairs) and all(_same(c, a) for c, _, a in pairs) and any(c and not _same(c, f) for c, f, _ in pairs):
        return 'whole_year_in_column'
    income, filed_income, _ = pairs[0]
    if not income and filed_income:
        return 'nought_in_column'
    return None


def reconciles(prior, annual) -> bool:
    """A year holds its own first months: income before the year's end cannot
    exceed the year's (MCBA: 3 876 bn of interest in 9 months of 2025, 3 565 in
    the year)."""
    part, whole = _n(prior.get('revenue')), _n(annual.get('revenue'))
    return part is None or whole is None or part <= whole + abs(whole) * RECONCILE_SHARE


def settle(fin: dict[str, Any] | None) -> dict[str, Any] | None:
    """A stored report row with its earlier period decided by the rules above.
    `fundamentals` reads the rule off the row, so whoever holds the row counts
    the same way; the old rule's rows carry no mark."""
    if not fin or not fin.get('year'):
        return fin
    out = {**fin, 'rule': RULE}
    if (_quarter(fin) or 4) == 4:
        return out
    year, prior, filed = int(fin['year']), fin.get('prior') or None, fin.get('prior_filed') or None
    annual = fin.get('annual') or {}
    before = annual if annual.get('year') == year - 1 else None
    if prior is None:
        prior = filed
    elif (why := comparative_refuted(prior, filed, before)):
        prior, out['prior_replaced' if filed else 'prior_refused'] = filed, why
    if prior and before and not reconciles(prior, before):
        prior, out['prior_refused'] = None, 'exceeds_its_year'
    out['prior'] = prior
    out.pop('prior_filed', None)
    return out


def base_of(fin: dict[str, Any], method: str | None) -> dict[str, Any] | None:
    """The twelve months a flow was assembled from: what it is, its last day,
    and the last day of the oldest report it could not do without."""
    latest = row_end(fin)
    if latest is None or method is None:
        return None
    if method == 'annual':
        year = int(fin['year']) if latest.month == 12 else int(fin['annual']['year'])
        return {'kind': 'year' if latest.month == 12 else 'last_year', 'year': year, 'end': date(year, 12, 31).isoformat()}
    return {'kind': 'ttm', 'year': latest.year, 'end': latest.isoformat()}


def old(base: dict[str, Any] | None, latest: date | None, today: date) -> bool | str:
    """Whether the figure rests on an old report: True when the latest one there
    is is old, 'year' when a newer one exists but the twelve months cannot be
    put together from it and the year it falls back to is old."""
    if latest and is_old(latest, today):
        return True
    if not base or not is_old(date.fromisoformat(base['end']), today):
        return False
    return 'year' if latest and latest > date.fromisoformat(base['end']) else True
