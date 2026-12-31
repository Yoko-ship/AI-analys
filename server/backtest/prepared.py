"""The history of every share, prepared in the background (server.catalog.jobs).

A share is made again only when its own rows, dividends or splits have changed, or
with a new trading day. Reports are added when a history is read: they are the
chart's badges (server/company/chart_events.py), and a withdrawn one must go at once.
"""
from __future__ import annotations

import asyncio
from datetime import date, timedelta
import hashlib
import json
from typing import Any, NamedTuple, Sequence

import catalogue.market_store as market_store
import company_industries
import corporate_actions
import dividends as dividend_store
import formulas
from catalogue.storage import get_catalog_conn
from securities_catalog import get_securities_map as securities_map
from server.backtest import dividends, liquidity, playing, reports, sessions
from server.company import chart_events
from server.last_good import LastGood
from server.market.board import _issuer_names
from server.market.history import MARKET_CHANGE_WINDOWS, _window_change

HISTORY_DAYS = 3650
OTHER = {'ru': 'Прочее', 'uz': 'Boshqa', 'en': 'Other'}


class Unavailable(Exception):
    """The store cannot be read and nothing was prepared before."""


class Inputs(NamedTuple):
    known: dict[str, dict[str, Any]]  # ticker → what a share is made of, except its prices
    stamps: dict[str, str]  # ticker → changes with anything its history is made of
    market_days: list[str]

    @property
    def key(self) -> str:
        return _digest(sorted(self.stamps.items()))


class Share(NamedTuple):
    ticker: str
    name: str
    sector: str
    sector_labels: dict[str, str]
    type: str
    price: float | None
    change_pct: float | None
    change_year_pct: float | None
    level: int | None
    halted: bool
    last_trade: str | None
    sessions: int  # how many days it has traded
    traded_lately: int  # and of the last 60 of the exchange, or before it left
    verified: int  # how many days it has traded since its last unexplained jump
    starts: dict[str, tuple[int, ...]]  # the days it can begin on when the simulation draws it by lot
    basis: str  # changes when its prices are restated differently
    body: bytes  # the rest of its history but the reports, as JSON


class Market(NamedTuple):
    as_of: str | None
    market_days: bytes
    shares: dict[str, Share]


def _digest(value: Any) -> str:
    return hashlib.sha256(repr(value).encode()).hexdigest()


def encoded(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode()


# ---- what it is made of

def _known_shares() -> dict[str, dict[str, Any]]:
    """Every share the site knows, the ones that stopped trading included."""
    names, found = _issuer_names(), {}
    for ticker, listed in {**market_store.get_all_listings(), **securities_map()}.items():
        isin = str(listed.get('isin') or '').strip().upper()
        # A bond's ISIN is UZ6…: the registry lists some without saying what they are.
        if not isin or isin.startswith('UZ6') or 'bond' in {str(listed.get(k) or '').lower() for k in ('type', 'security_type')}:
            continue
        preferred = bool(listed.get('is_preferred')) or 'preferred' in {listed.get('share_type'), listed.get('stock_type')}
        sector, labels = _industry(ticker, listed.get('display_sector'))
        found[ticker] = {'isin': isin, 'name': listed.get('company_name') or names.get(ticker) or listed.get('name') or ticker,
                         'sector': sector, 'sector_labels': labels, 'type': 'preferred' if preferred else 'ordinary',
                         'actions': corporate_actions.actions_for(ticker),
                         'filed': [action.ex_date for action in corporate_actions.CORPORATE_ACTIONS.get(ticker, ())],
                         'unplaced': [s.date for s in corporate_actions.exchange_splits().get(ticker, ()) if not s.matched and not s.ex_date]}
    return dict(sorted(found.items()))


def _industry(ticker: str, section: str | None) -> tuple[str, dict[str, str]]:
    """The industry of the site's reference; for a share it does not hold, the section it is filed under."""
    registry, issuer = company_industries.registry(), company_industries.classification_for(ticker)
    if issuer:
        return issuer['group'], registry['groups'][issuer['group']]['label']
    if section in registry['sections']:
        return section, registry['sections'][section]['label']
    return 'other', OTHER


def _stamps() -> tuple[dict[str, str], list[str]]:
    """({ISIN: changes with any figure of its rows}, the days any share traded)."""
    prices = ' + '.join(f'COALESCE({name}, 0)' for name in sessions.PRICES)
    conn = get_catalog_conn()
    try:
        # The day in the product: a figure moved to another day is a change too.
        rows = conn.execute(f"""
            SELECT isin, COUNT(*), COUNT(close_price), COUNT(trade_count), MIN(trade_date), MAX(trade_date),
                   SUM(({prices}) * CAST(trade_date AS INTEGER)), SUM(COALESCE(close_price, 0)), SUM(COALESCE(open_price, 0)),
                   SUM(COALESCE(quantity, 0)), SUM(COALESCE(quantity, 0) * CAST(trade_date AS INTEGER)),
                   SUM(COALESCE(turnover, 0)), SUM(COALESCE(trade_count, 0))
            FROM catalog_quote_history GROUP BY isin""").fetchall()
        # Not the bonds, whose ISINs are UZ6….
        days = conn.execute("""SELECT DISTINCT trade_date FROM catalog_quote_history
                               WHERE (quantity > 0 OR turnover > 0) AND SUBSTR(isin, 1, 3) <> 'UZ6'""").fetchall()
    finally:
        conn.close()
    return {row['isin']: str(dict(row)) for row in rows}, sorted(sessions.iso(row['trade_date']) for row in days)


def _inputs() -> Inputs:
    known, (rows, days), paid = _known_shares(), _stamps(), dividend_store.read_snapshots()
    common = (date.today().isoformat(), len(days), days[-1:])
    stamps = {}
    for ticker, share in known.items():
        share['dividends'] = paid.get(ticker, [])
        stamps[ticker] = _digest((share, rows.get(share['isin']), common))
    return Inputs(known, stamps, days)


# ---- making it

def _change(candles: Sequence[list], as_of: str) -> tuple[float | None, float | None]:
    """From the previous session and over a year, as the market's board counts it."""
    points = [{'d': date.fromisoformat(c[0]), 'date': c[0], 'close': c[4]} for c in candles[-400:]]
    year = _window_change(points, MARKET_CHANGE_WINDOWS['1y'], date.fromisoformat(as_of))
    return (round((candles[-1][4] / candles[-2][4] - 1) * 100, 2) if len(candles) > 1 else None), year and year['pct']


def _share(ticker: str, known: dict[str, Any], rows: list[dict[str, Any]], market_days: list[str]) -> Share:
    actions = known['actions']
    found = sessions.build(rows, actions=actions, ticker=ticker, unplaced=known['unplaced'], filed=known['filed'])
    candles, last = found.candles, found.candles[-1][0] if found.candles else None
    idle = formulas.thresholds()['catalog']['inactive_after_days']
    halted = last is not None and (date.fromisoformat(market_days[-1]) - date.fromisoformat(last)).days > idle
    paid = dividends.build(known['dividends'], preferred=known['type'] == 'preferred', actions=actions,
                           market_days=market_days, candles=candles, today=date.today().isoformat())
    day_change, year_change = _change(candles, market_days[-1]) if candles else (None, None)
    verified = sum(c[0] > max(found.unverified_days, default='') for c in candles)
    until = None if not halted else (date.fromisoformat(last) + timedelta(days=1)).isoformat()
    return Share(ticker, known['name'], known['sector'], known['sector_labels'], known['type'],
                 price=candles[-1][4] if candles else None, change_pct=day_change, change_year_pct=year_change,
                 level=liquidity.level_at(candles, market_days, None)['level'] if candles else None,
                 halted=halted, last_trade=last, sessions=len(candles),
                 verified=verified, starts={} if halted else playing.drawn_starts(candles, market_days, verified),
                 traded_lately=liquidity.level_at(candles, market_days, until)['traded'], basis=_digest(actions),
                 body=encoded({'candles': candles, 'adjustments': found.adjustments, 'unverified_days': found.unverified_days,
                               'rejected': found.rejected, 'halted': halted, 'last_trade': last, 'dividends': paid}))


_made: dict[str, tuple[str, Share]] = {}  # ticker → (its stamp, the share); touched by the build alone
_failed = False  # whether the store could not be read when it was last asked


def _build() -> Market:
    global _made
    inputs = _inputs()
    changed = [ticker for ticker, stamp in inputs.stamps.items() if _made.get(ticker, ('',))[0] != stamp]
    rows = market_store.get_quote_history([inputs.known[t]['isin'] for t in changed], HISTORY_DAYS) if changed else {}
    made = {t: _made[t] for t in inputs.stamps if t not in changed}
    for ticker in changed:
        known = inputs.known[ticker]
        made[ticker] = inputs.stamps[ticker], _share(ticker, known, rows.get(known['isin'], []), inputs.market_days)
    _made = made
    return Market(inputs.market_days[-1] if inputs.market_days else None, encoded(inputs.market_days),
                  {ticker: made[ticker][1] for ticker in inputs.stamps})


_market = LastGood(_build)


async def prepare() -> None:
    global _failed
    try:
        key = (await asyncio.to_thread(_inputs)).key
        _failed = False
    except Exception:
        _failed = True
        raise
    await _market.aget(key)


# ---- reading it

async def read() -> Market:
    if (ready := _market.peek()) is not None:
        return ready
    try:
        await prepare()
    except Exception as exc:
        if _market.held is None:
            raise Unavailable from exc
    return _market.held


def named(share: Share, lang: str) -> dict[str, Any]:
    return {'ticker': share.ticker, 'name': share.name, 'sector': share.sector, 'sector_label': share.sector_labels[lang], 'type': share.type}


def securities(market: Market, lang: str) -> bytes:
    return encoded({'ok': True, 'as_of': market.as_of, 'items': [
        {**named(share, lang), 'price': share.price, 'change_pct': share.change_pct, 'change_year_pct': share.change_year_pct,
         'level': share.level, 'halted': share.halted, 'last_trade': share.last_trade,
         'unplayable': playing.refusal(share.sessions, share.traded_lately)} for share in market.shares.values()]})


async def reports_of(ticker: str) -> list[dict[str, Any]]:
    return reports.build((await chart_events.read_many([ticker]))[ticker])


async def histories(market: Market, tickers: Sequence[str], lang: str) -> dict[str, bytes]:
    """The histories of the shares among `tickers`, each as JSON."""
    shares = [market.shares[ticker] for ticker in tickers if ticker in market.shares]
    badges = await chart_events.read_many([share.ticker for share in shares])
    return {share.ticker: b'%s,"market_days":%s,"reports":%s,%s' % (
        encoded({'ok': True, **named(share, lang), 'as_of': market.as_of, 'stale': _failed})[:-1], market.market_days,
        encoded(reports.build(badges[share.ticker])), share.body[1:]) for share in shares}


def clear() -> None:
    global _made, _failed
    _market.clear()
    _made, _failed = {}, False
