"""Whether the balance a figure stands on is one the site refuses (ТЗ «единый
расчёт» §5, auditor §5: a spoiled balance spoils its whole period).

Every table that shows a figure of one day's balance asks here with that day,
so none of them keeps its own list of issuers or of latest reports.
"""
from __future__ import annotations

from datetime import date
from typing import Any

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
