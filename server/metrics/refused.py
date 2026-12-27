"""Whether the balance a figure stands on is one the site refuses (ТЗ «единый
расчёт» §5, auditor §5: a spoiled balance spoils its whole period).

Every table that shows a figure of one day's balance asks here with that day,
so none of them keeps its own list of issuers or of latest reports.
"""
from __future__ import annotations

from datetime import date
from typing import Any

from catalogue.fields import balance_mismatch
from unified import periods, status


def refuses(record: dict | None, end: str | None) -> bool:
    return bool(record) and end is not None and end in (record.get('refused_ends') or ())


def end_of(period: str | None) -> str | None:
    """The last day of «2025» or «2026Q3»; None for any other name."""
    year, _, quarter = str(period or '').partition('Q')
    if not (year.isdigit() and len(year) == 4 and quarter in ('', '1', '2', '3', '4')):
        return None
    return periods.row_end({'year': int(year), 'quarter': int(quarter or 0)}).isoformat()


def judge(metric: str, value, record: dict | None, end: str, today: date) -> dict[str, Any]:
    """A figure struck on the balance of `end`: withheld, old, or as it is."""
    return status.judge(metric, value, refuted='balance' if refuses(record, end) else None, old=periods.is_old(date.fromisoformat(end), today))


def of_series(rows: dict[str, dict]) -> list[str]:
    """Days whose stored totals disagree, by the company page's own check: with
    one another, or with the total of the funding side the filing states itself.
    A year's annual balance answers for 31 December, as on that page: the fourth
    quarter's row may mix filings (ALSM 2016Q4)."""
    out = set()
    for period, row in rows.items():
        if str(period).endswith('Q4') and (rows.get(str(period)[:4]) or {}).get('total_assets') is not None:
            continue
        assets, equity, liabilities, stated = (row.get(k) for k in ('total_assets', 'total_equity', 'total_liabilities', 'stated_funding'))
        day = end_of(period)
        if day and (balance_mismatch(assets, equity, liabilities) or stated and balance_mismatch(assets, stated, 0.0)):
            out.add(day)
    return sorted(out)
