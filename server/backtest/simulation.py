"""The trading simulation's days, one per request (tz-backtest.md §6д).

The server keeps nothing between requests: where a reader stands is in the token
they send back. It is encrypted, since in the hidden mode the share and the dates
are the secret, and padded, since a longer ticker must not show either. An answer
is made of the days up to the one it gives, plus the number of days left.
"""
from __future__ import annotations

import base64
from bisect import bisect_left, bisect_right
from datetime import date, datetime, timezone
from functools import lru_cache
import hashlib
import json
from pathlib import Path
import secrets
import time
from typing import Any, Literal, NamedTuple

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from db import APP_DATA_DIR
import formulas
from server.auth.app_guest import _load_key
from server.backtest import liquidity, prepared
from server.backtest.settings import settings

KEY_PATH = Path(APP_DATA_DIR) / 'backtest_simulation.key'
TOKEN_DAYS = 30
SHOWN = 60          # days on the chart before the first move
WARM_UP = 250       # and before them, for the averages and RSI
RANDOM_LEFT = 250   # the fewest days a random start leaves
SEALED = 192
Start = Literal['3y', '2y', '1y', 'random']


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


def seal(state: dict[str, Any]) -> str:
    nonce = secrets.token_bytes(12)
    text = json.dumps(state, separators=(',', ':')).encode().ljust(SEALED)
    return base64.urlsafe_b64encode(nonce + _cipher().encrypt(nonce, text, None)).decode()


def _opened(token: str) -> dict[str, Any]:
    try:
        sealed = base64.urlsafe_b64decode(token.encode('ascii'))
        state = json.loads(_cipher().decrypt(sealed[:12], sealed[12:], None))
    except (ValueError, InvalidTag):
        raise Refused('restart', 400) from None
    if state['x'] < _now():
        raise Refused('restart', 400)
    return state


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

def _refusal(share: prepared.Share) -> str | None:
    rules = settings()
    if share.sessions < rules['min_history_days'] or share.sessions <= SHOWN:
        return 'short'
    return 'thin' if share.traded_lately < rules['min_traded_of_60'] else None


def _any_share(market: prepared.Market) -> prepared.Share:
    """Drawn by lot among those that trade and have enough days without an unexplained jump."""
    fit = [s for s in market.shares.values() if not _refusal(s) and not s.halted and s.verified > SHOWN + RANDOM_LEFT]
    if not fit:
        raise Refused('nothing', 503)
    return secrets.choice(fit)


def _start_index(dates: list[str], start: Start, first: int) -> int:
    """Where the first move is; `first`: from which day on it may be."""
    if start == 'random':
        return first + secrets.randbelow(max(1, len(dates) - first - RANDOM_LEFT))
    since = formulas.months_before(date.fromisoformat(dates[-1]), 12 * int(start[0])).isoformat()
    return max(first, min(bisect_left(dates, since), len(dates) - 2))


async def begin(market: prepared.Market, *, ticker: str | None, hidden: bool, start: Start, lang: str) -> dict[str, Any]:
    share = market.shares.get(ticker) if ticker else _any_share(market)
    if share is None:
        raise Refused('unknown', 404)
    if code := _refusal(share):
        raise Refused(code, 422)
    days = await _days(market, share)
    at = _start_index(days.dates, start, SHOWN - 1 + (0 if ticker else share.sessions - share.verified))
    first = max(0, at - SHOWN - WARM_UP + 1)
    token = seal({'t': share.ticker, 'h': int(hidden), 's': days.dates[at], 'c': days.dates[at], 'e': days.dates[-1],
                  'b': share.basis[:8], 'x': int(_now()) + TOKEN_DAYS * 86400})
    return {'ok': True, 'token': token, 'hidden': hidden, 'security': None if hidden else prepared.named(share, lang), 'shown': SHOWN,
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
