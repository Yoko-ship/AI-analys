"""Dividends with the dates a backtest pays them by (tz-backtest.md §5б)."""
from __future__ import annotations

from bisect import bisect_left, bisect_right
from datetime import date, timedelta
from typing import Any, Iterable, Sequence

from corporate_actions import ShareAction
from dividends import valid_decision_date
from server.backtest.sessions import shares_since
from server.backtest.settings import settings


def _day(value: Any) -> str | None:
    try:
        return date.fromisoformat(str(value or '')[:10]).isoformat()
    except ValueError:
        return None


def _one(item: dict[str, Any], share: str, actions: Sequence[ShareAction], market_days: Sequence[str],
         candles: Sequence[list], today: str) -> dict[str, Any] | None:
    amount, decided = item.get(f'{share}_amount'), _day(valid_decision_date(item))
    decision = decided or _day(item.get('pub_date'))
    if not amount or amount <= 0 or not decision or decision > today:
        return None
    amount = round(amount / shares_since(actions, decision), 10)
    known = bisect_left(market_days, decision) - settings()['record_lag_days']
    pay = _day(item.get(f'{share}_end'))
    stated = pay is not None and pay >= decision
    if not stated:
        pay = (date.fromisoformat(decision) + timedelta(days=settings()['pay_lag_days'])).isoformat()
    last = bisect_right(candles, decision, key=lambda c: c[0]) - 1
    return {'decision': decision, 'decision_estimated': decided is None,
            # Before the first day on record nobody can have held the share here.
            'record': market_days[known] if known >= 0 else None, 'record_estimated': True,
            'pay': pay, 'pay_estimated': not stated, 'amount': amount,
            'yield_pct': round(amount / candles[last][4] * 100, 2) if last >= 0 else None}


def build(items: Iterable[dict[str, Any]], *, preferred: bool, actions: Sequence[ShareAction], market_days: Sequence[str],
          candles: Sequence[list], today: str) -> list[dict[str, Any]]:
    share = 'preferred' if preferred else 'ordinary'
    found = (_one(item, share, actions, market_days, candles, today) for item in items)
    return sorted((one for one in found if one), key=lambda one: one['decision'])
