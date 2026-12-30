"""The filed reports of the chart's badges, with their change from a year before (tz-backtest.md §5б)."""
from __future__ import annotations

from typing import Any, Iterable


def _change(now: float | None, before: float | None) -> float | None:
    """In percent; a loss or nothing a year ago is no base for one."""
    return None if now is None or before is None or before <= 0 else round((now / before - 1) * 100, 2)


def _year_before(end: str) -> str:
    return f'{int(end[:4]) - 1}{end[4:]}'


def build(events: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    filed = sorted((e for e in events if e['type'] == 'report'), key=lambda e: (e['date'], e['period_end']))
    by_end = {e['period_end']: e for e in filed}
    out = []
    for event in filed:
        before = by_end.get(_year_before(event['period_end']))
        if before and before['date'] > event['date']:
            before = None    # not public yet on this day
        income, was = event.get('income') or {}, (before or {}).get('income') or {}
        same_line = income.get('kind') == was.get('kind')
        out.append({'date': event['date'], 'period': event['period'],
                    'income': income.get('value'), 'income_kind': income.get('kind'), 'net_income': event.get('net_income'),
                    'income_yoy': _change(income.get('value'), was.get('value')) if same_line else None,
                    'net_income_yoy': _change(event.get('net_income'), (before or {}).get('net_income'))})
    return out
