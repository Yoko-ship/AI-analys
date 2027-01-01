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
# A share too quiet on the day asked for begins on its first lively one within so many sessions (about three
# months of three years, one of a year): one quiet day would take it out of the lot.
LATER = {'3y': 60, '2y': 60, '1y': 20}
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
    after its last unexplained jump, and not hard to buy and sell on the day itself: every such
    day for a random start, else the first one from the day asked for."""
    if verified <= SHOWN + RANDOM_LEFT:
        return {start: () for start in get_args(Start)}
    dates, first = [c[0] for c in candles], SHOWN - 1 + len(candles) - verified

    def sellable(at: int) -> bool:
        return liquidity.level_at(candles, market_days, dates[at])['level'] >= SELLABLE

    def soon(start: Start) -> tuple[int, ...]:
        asked = start_index(dates, start, first)
        found = next(filter(sellable, range(asked, min(asked + LATER[start], len(dates) - 2) + 1)), None)
        return () if found is None else (found,)
    return {start: tuple(filter(sellable, range(first, len(dates) - RANDOM_LEFT))) if start == 'random' else soon(start)
            for start in get_args(Start)}
