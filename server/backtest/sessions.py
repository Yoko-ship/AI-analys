"""Stored daily rows as the candles of a backtest (tz-backtest.md §3, 4б, 4в).

A candle is [date, open, high, low, close, quantity, turnover, trades]: prices and
shares restated onto today's share, money and the number of trades as they were.
"""
from __future__ import annotations

import logging
from math import log, prod
from typing import Any, Iterable, NamedTuple, Sequence

import corporate_actions
from catalogue.exchange_splits import CORRIDOR
from server.backtest.settings import settings

logger = logging.getLogger(__name__)
PRICES = ('open_price', 'high_price', 'low_price', 'close_price')
# openinfo's lows are single-precision: 4147.2001953 beside a close of 4147.2.
NOISE = 1e-5


class Sessions(NamedTuple):
    candles: list[list]
    adjustments: list[dict[str, Any]]
    unverified_days: list[str]
    rejected: int


def iso(stamp: Any) -> str:
    text = str(stamp or '').replace('-', '')[:8]
    return f'{text[:4]}-{text[4:6]}-{text[6:]}'


def shares_since(actions: Iterable[corporate_actions.ShareAction], day: str) -> float:
    """How many of today's shares one share of `day` has become."""
    return prod(action.ratio for action in actions if action.ex_date > day)


def traded(row: dict[str, Any]) -> bool:
    """The exchange repeats a close on a day without trades; that is no session."""
    return (row.get('quantity') or 0) > 0 or (row.get('turnover') or 0) > 0


def _possible(row: dict[str, Any]) -> bool:
    prices = [row.get(field) for field in PRICES]
    if any(price is None or not price > 0 for price in prices):
        return False
    opened, high, low, close = prices
    return low <= min(opened, close) * (1 + NOISE) and high >= max(opened, close) * (1 - NOISE)


def short(value: float, digits: int = 8) -> float | int:
    value = round(float(value), digits)
    return int(value) if value == int(value) else value


def _candle(row: dict[str, Any], ratio: float) -> list:
    opened, high, low, close = (row[field] for field in PRICES)
    trades = row.get('trade_count')
    return [row['trade_date'], *map(short, (opened, max(high, opened, close), min(low, opened, close), close)),
            short((row.get('quantity') or 0) * ratio), short(row.get('turnover') or 0, 2), None if trades is None else int(trades)]


def _unverified(candles: Sequence[list], actions: Sequence[corporate_actions.ShareAction], unplaced: Iterable[str]) -> list[str]:
    """Days whose price nobody can answer for yet: a split the prices do not
    confirm, or a move no session allows."""
    found, most = set(), 1 + settings()['jump_pct'] / 100
    for before, after in zip(candles, candles[1:]):
        if shares_since(actions, before[0]) != shares_since(actions, after[0]):
            # Restated right, the first open continues the last close.
            doubtful = abs(log(after[1] / before[4])) > CORRIDOR
        else:
            doubtful = not 2 - most <= after[4] / before[4] <= most
        if doubtful:
            found.add(after[0])
    for day in unplaced:
        found.add(next((candle[0] for candle in candles if candle[0] >= day), day))
    return sorted(found)


def build(rows: Iterable[dict[str, Any]], *, actions: Sequence[corporate_actions.ShareAction], ticker: str,
          unplaced: Iterable[str] = ()) -> Sessions:
    """`rows`: get_quote_history's, oldest first. `unplaced`: the dates of splits the
    exchange lists and no stored price shows."""
    sessions = [{**row, 'trade_date': iso(row['trade_date'])} for row in rows if traded(row)]
    good = [row for row in sessions if _possible(row)]
    if len(good) < len(sessions):
        bad = sorted({row['trade_date'] for row in sessions} - {row['trade_date'] for row in good})
        logger.warning('backtest: %s: %d days with impossible prices left out: %s', ticker, len(bad), ', '.join(bad[-10:]))
    restated, applied = corporate_actions.adjust_history(good, ticker, date_key='trade_date', price_fields=PRICES, actions=actions)
    candles = [_candle(row, shares_since(actions, row['trade_date'])) for row in restated]
    return Sessions(candles, applied, _unverified(candles, actions, unplaced), len(sessions) - len(good))
