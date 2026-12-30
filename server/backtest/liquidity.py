"""How easily a share trades (tz-backtest.md §4а), as frontend/src/lib/backtest/liquidity.js
measures it: both are held to tests/fixtures/backtest_levels.json."""
from __future__ import annotations

from bisect import bisect_left
from statistics import median
from typing import Any, Sequence

from server.backtest.settings import settings


def _grade(value: float, levels: Sequence[float]) -> int:
    return 3 if value >= levels[0] else 2 if value >= levels[1] else 1


def level_at(candles: Sequence[list], market_days: Sequence[str], day: str | None) -> dict[str, Any]:
    """Known on the morning of `day`, or as of now without one."""
    rules = settings()['liquidity']
    end = len(market_days) if day is None else bisect_left(market_days, day)
    days = market_days[max(0, end - rules['window_days']):end]
    upto = len(candles) if day is None else bisect_left(candles, day, key=lambda c: c[0])
    traded = candles[bisect_left(candles, days[0], key=lambda c: c[0]):upto] if days else []
    share = len(traded) / len(days) if days else 0
    # Sessions from openinfo's archive carry no number of trades: unknown is not few.
    counted = [candle[7] for candle in traded if candle[7] is not None]
    found = {'share': share * 100, 'turnover': median(candle[6] for candle in traded) * share if traded else 0,
             'trades': median(counted) * share if counted else None if traded else 0}
    grades = [_grade(value, rules['levels'][name]) for name, value in found.items() if value is not None]
    return {**found, 'traded': len(traded), 'days': len(days), 'level': min(grades)}
