"""Which shares the simulation can be played on, and from which day (tz-backtest.md §6д)."""
from __future__ import annotations

from bisect import bisect_left
from datetime import date
from typing import Any, Literal, Sequence, get_args

import formulas
from server.backtest import liquidity
from server.backtest.settings import settings

SHOWN = 60          # days on the chart before the first move
RANDOM_LEFT = 250   # the fewest days a random start leaves
SELLABLE = 2        # the least liquidity a share drawn by lot has on the day it starts
Start = Literal['3y', '2y', '1y', 'random']


def refusal(sessions: int, traded_lately: int) -> dict[str, Any] | None:
    """Why a share cannot be played, by how many days it has traded, in all and lately:
    a code, what it has and what it needs."""
    rules = settings()
    least = rules['min_history_days']
    if sessions < least or sessions <= SHOWN:
        # All the days of the shortest history are shown before the first move.
        return {'code': 'short', 'has': sessions, 'need': least if sessions < least else SHOWN + 1}
    if traded_lately < rules['min_traded_of_60']:
        return {'code': 'thin', 'has': traded_lately, 'need': rules['min_traded_of_60'], 'of': rules['liquidity']['window_days']}
    return None


def asked_index(dates: Sequence[str], start: Start) -> int:
    """The first session of the last so many years."""
    return bisect_left(dates, formulas.months_before(date.fromisoformat(dates[-1]), 12 * int(start[0])).isoformat())


def start_index(dates: Sequence[str], start: Start, first: int) -> int:
    """Where the first move is; `first`: from which day on it may be."""
    return max(first, min(asked_index(dates, start), len(dates) - 2))


def drawn_starts(candles: Sequence[list], market_days: Sequence[str], verified: int) -> dict[str, tuple[int, ...]]:
    """For every start a reader may ask for, the days a share drawn by lot can begin on:
    after its last unexplained jump, and not hard to buy and sell on the day itself."""
    if verified <= SHOWN + RANDOM_LEFT:
        return {start: () for start in get_args(Start)}
    dates, first = [c[0] for c in candles], SHOWN - 1 + len(candles) - verified

    def sellable(at: int) -> bool:
        return liquidity.level_at(candles, market_days, dates[at])['level'] >= SELLABLE
    return {start: tuple(filter(sellable, range(first, len(dates) - RANDOM_LEFT) if start == 'random' else (start_index(dates, start, first),)))
            for start in get_args(Start)}
