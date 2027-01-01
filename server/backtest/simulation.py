"""The trading simulation's days, one per request (tz-backtest.md §6д).

The server keeps nothing between requests: where a reader stands is in the token
they send back. It is encrypted, since in the hidden mode the share and the dates
are the secret, and padded, since a longer ticker must not show either. An answer
is made of the days up to the one it gives, plus the number of days left.
"""
from __future__ import annotations

import base64
from bisect import bisect_left, bisect_right
from datetime import datetime, timezone
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import secrets
import time
from typing import Any, NamedTuple

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from db import APP_DATA_DIR
from server.auth.app_guest import _load_key
from server.backtest import liquidity, playing, prepared
from server.backtest.playing import RANDOM_LEFT, SHOWN, Start

KEY_PATH = Path(APP_DATA_DIR) / 'backtest_simulation.key'
TOKEN_DAYS = 30
WARM_UP = 250       # days before those shown, for the averages and RSI
SEALED = 192
REMEMBERED = 5      # how many shares played before are not drawn again
DRAWN = b'drawn'    # seals what was played before apart from the tokens: neither opens as the other


class Refused(Exception):
    """Why there is no simulation or no next day: a code and the HTTP status."""

    def __init__(self, code: str, status: int):
        super().__init__(code)
        self.code, self.status = code, status


def _now() -> float:
    return time.time()


# ---- the token

def _cipher() -> AESGCM:
    return AESGCM(hashlib.sha256(_load_key(KEY_PATH)).digest())


def seal(state: dict[str, Any], kind: bytes | None = None) -> str:
    nonce = secrets.token_bytes(12)
    text = json.dumps(state, separators=(',', ':')).encode().ljust(SEALED)
    return base64.urlsafe_b64encode(nonce + _cipher().encrypt(nonce, text, kind)).decode()


def _opened(token: str, kind: bytes | None = None) -> dict[str, Any]:
    try:
        sealed = base64.urlsafe_b64decode(token.encode('ascii'))
        state = json.loads(_cipher().decrypt(sealed[:12], sealed[12:], kind))
    except (ValueError, InvalidTag):
        raise Refused('restart', 400) from None
    if state['x'] < _now():
        raise Refused('restart', 400)
    return state


# ---- what was played before

def _played_before(memo: str | None) -> list[str]:
    """The shares of the reader's last games, the latest last. The browser keeps them sealed, for
    one of them may still be a secret; a memo that cannot be read is no reason to refuse a game."""
    try:
        return _opened(memo, DRAWN)['d'] if memo else []
    except Refused:
        return []


def _remembered(before: list[str], ticker: str) -> str:
    return seal({'d': [*(t for t in before if t != ticker), ticker][-REMEMBERED:], 'x': int(_now()) + TOKEN_DAYS * 86400}, DRAWN)


# ---- a share's days

class Days(NamedTuple):
    candles: list[list]
    dates: list[str]
    market_days: list[str]
    dividends: list[dict[str, Any]]
    reports: list[dict[str, Any]]


@lru_cache(maxsize=32)
def _parsed(body: bytes) -> Any:
    return json.loads(body)


async def _days(market: prepared.Market, share: prepared.Share) -> Days:
    kept = _parsed(share.body)
    return Days(kept['candles'], [c[0] for c in kept['candles']], _parsed(market.market_days), kept['dividends'],
                await prepared.reports_of(share.ticker))


def _seconds(day: str) -> int:
    return int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp())


def _events(days: Days, at: int, start: int, hidden: bool) -> list[dict[str, Any]]:
    """What became known or was paid since the session before, up to this one."""
    today, before = days.dates[at], days.dates[at - 1] if at else ''
    found = []

    def dated(event: dict[str, Any], day: str) -> dict[str, Any]:
        return event if hidden else {**event, 'date': day}
    for report in days.reports:
        if before < report['date'] <= today:
            period = report['period'][4:] or 'FY' if hidden else report['period']
            found.append(dated({'kind': 'report', **{k: v for k, v in report.items() if k != 'date'}, 'period': period}, report['date']))
    decided = [d for d in days.dividends if d['decision'] > days.dates[start]]
    for number, dividend in enumerate(decided, 1):
        if before < dividend['decision'] <= today:
            record = bisect_right(days.dates, dividend['record']) - 1 - start if dividend['record'] else -1
            found.append(dated({'kind': 'dividend', 'id': number, 'amount': dividend['amount'], 'yield': dividend['yield_pct'], 'recordDay': record,
                                'record_estimated': dividend['record_estimated'], 'pay_estimated': dividend['pay_estimated']}, dividend['decision']))
        if before < dividend['pay'] <= today:
            found.append({'kind': 'payment', 'id': number})
    return found


def _day(days: Days, at: int, start: int, hidden: bool, measured: bool = True) -> dict[str, Any]:
    day, opened, high, low, close, volume, turnover = days.candles[at][:7]
    known = liquidity.level_at(days.candles, days.market_days, day) if measured else {'level': None, 'turnover': None}
    return {'time': None if hidden else _seconds(day), 'open': opened, 'high': high, 'low': low, 'close': close, 'volume': volume,
            'turnover': turnover, 'level': known['level'], 'typical': known['turnover'], 'events': _events(days, at, start, hidden)}


# ---- starting

def _drawn(market: prepared.Market, start: Start, before: list[str]) -> tuple[prepared.Share, int]:
    """A share by lot and the day it begins on, among those prepared for it. Not one of those played
    `before`; when there is no other, the one played longest ago may come again."""
    fit = [s for s in market.shares.values() if s.starts.get(start) and not playing.refusal(s.sessions, s.traded_lately)]
    if not fit:
        raise Refused('nothing', 503)
    for forgotten in range(len(before) + 1):
        if left := [s for s in fit if s.ticker not in before[forgotten:]]:
            break
    share = secrets.choice(left)
    return share, secrets.choice(share.starts[start])


def _start_index(dates: list[str], start: Start) -> int:
    """Where the first move is on a share the reader has named."""
    first = SHOWN - 1
    if start == 'random':
        return first + secrets.randbelow(max(1, len(dates) - first - RANDOM_LEFT))
    return playing.start_index(dates, start, first)


def _about(share: prepared.Share, dates: list[str], at: int, start: Start) -> dict[str, Any]:
    """What is unusual about the share, and why the start is not where it was asked for.
    When trading stopped is still to come, so it is not said."""
    why = None
    if start != 'random':
        if at > playing.asked_index(dates, start):
            why = {'why': 'history', 'from': dates[0]}
        elif share.halted:
            why = {'why': 'halted'}
    return {'halted': share.halted, 'unverified': share.verified < share.sessions, 'start': why}


async def begin(market: prepared.Market, *, ticker: str | None, hidden: bool, start: Start, lang: str, memo: str | None = None) -> dict[str, Any]:
    """`memo`: what the last start gave as `drawn`, the shares played before."""
    before = _played_before(memo)
    share, drawn = (market.shares.get(ticker), None) if ticker else _drawn(market, start, before)
    if share is None:
        raise Refused('unknown', 404)
    if why := playing.refusal(share.sessions, share.traded_lately):
        raise Refused(why['code'], 422)
    days = await _days(market, share)
    at = _start_index(days.dates, start) if drawn is None else drawn
    first = max(0, at - SHOWN - WARM_UP + 1)
    token = seal({'t': share.ticker, 'h': int(hidden), 's': days.dates[at], 'c': days.dates[at], 'e': days.dates[-1],
                  'b': share.basis[:8], 'x': int(_now()) + TOKEN_DAYS * 86400})
    return {'ok': True, 'token': token, 'drawn': _remembered(before, share.ticker), 'hidden': hidden, 'security': None if hidden else prepared.named(share, lang), 'shown': SHOWN,
            'about': None if hidden else _about(share, days.dates, at, start if drawn is None else 'random'),
            'past': [_day(days, i, at, hidden, measured=i == at) for i in range(first, at + 1)], 'days_left': len(days.dates) - 1 - at}


# ---- going on

async def following(market: prepared.Market, token: str, lang: str) -> dict[str, Any]:
    state = _opened(token)
    share = market.shares.get(state['t'])
    # Restated since: the prices already shown are in another unit.
    if share is None or share.basis[:8] != state['b']:
        raise Refused('restated', 409)
    days = await _days(market, share)
    start, at = bisect_left(days.dates, state['s']), bisect_right(days.dates, state['c'])
    last = bisect_right(days.dates, state['e']) - 1
    if at > last:
        raise Refused('restart', 400)
    hidden, over = bool(state['h']), at == last
    answer = {'ok': True, 'token': None if over else seal({**state, 'c': days.dates[at]}),
              'day': _day(days, at, start, hidden), 'days_left': last - at, 'over': over}
    if over:
        first = max(0, start - SHOWN - WARM_UP + 1)
        answer |= {'security': prepared.named(share, lang), 'start': days.dates[start], 'end': days.dates[at], 'dates': days.dates[first:at + 1]}
    return answer
