"""The home page's public summary.

Market data and news need a signed-in reader (server/auth/member_routes.py).
The home page is the one exception the owner approved (2026-12-17): the latest
session's date, the number of issuers, its most traded shares and three
headlines. The acceptance document of 25.12.2026 («Лидеры сессии») made them
eight shares, each with the closes its small chart draws. The fields are listed
below, so nothing else can slip out when a source grows a column.

The shares travel as ordinary board rows with their day statistics, not as
finished figures: the browser runs the same preparation as on the market page,
so a price here cannot differ from the price there.
"""
from __future__ import annotations

import asyncio
import math
import re
import time
from datetime import datetime
from functools import partial
from typing import Any, Iterable

from fastapi import APIRouter, Request
from fastapi.responses import Response

import catalogue.market_store as catalogue_market_store
import corporate_actions
import news_store
import securities_catalog as securities_store
import server.catalog.routes as catalog_routes
import server.http as http
import server.market.board as market_board
import server.market.routes as market_routes
from company_industries import classification_for, registry

router = APIRouter()

SHARES, HEADLINES = 8, 3
CLOSES = 30  # sessions in a card's small chart, as in every other list (/api/quotes/series)
TTL_SEC = 60
ROW_FIELDS = ("ticker", "isin", "name", "type", "last_price", "close_price", "close_date",
              "last_trade_date", "volume", "quantity", "trade_count", "last_trade_only")
STAT_FIELDS = ("trade_date", "total_value", "total_qty", "trade_count", "avg_price", "vwap", "close_price")
SECURITY_FIELDS = ("ticker", "name", "short_name", "sector", "type", "logo_url")
COMPANY_FIELDS = ("ticker", "company_name", "sector")
NEWS_FIELDS = ("id", "lang", "title", "title_ru", "title_en", "title_uz", "source", "source_name", "published_at")

_summary: tuple[float, dict[str, Any]] | None = None
_lock = asyncio.Lock()


def _only(source: dict[str, Any] | None, fields: Iterable[str]) -> dict[str, Any]:
    return {key: source[key] for key in fields if source and source.get(key) is not None}


def _number(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    return number if math.isfinite(number) else 0.0


def _day(value: Any) -> str:
    match = re.match(r"^(\d{4})-?(\d{2})-?(\d{2})", str(value or ""))
    return "".join(match.groups()) if match else ""


def _turnover(row: dict[str, Any], stat: dict[str, Any], session: str) -> float:
    """A share's auction turnover in `session`, by the board's own rule: the day
    statistics win when they describe this session, otherwise the quote's figure
    counts only if the quote itself is from this session. Negotiated deals and
    older sessions are not turnover (frontend/src/lib/marketData.js)."""
    if _day(stat.get("trade_date")) == session and (_number(stat.get("trade_count")) or _number(stat.get("total_qty"))):
        return _number(stat.get("total_value")) or _number(row.get("volume"))
    return _number(row.get("volume")) if _day(row.get("last_trade_date")) == session else 0.0


def _settled(row: dict[str, Any], stat: dict[str, Any]) -> dict[str, Any] | None:
    """The row as of its last closed session. A last print (uzse.uz's ticker strip
    during the session) dates a price, not a session: until its day has statistics
    the row stands as the official quote it covers, or not at all. The same rule is
    frontend/src/features/landing/landingData.js `settledRow`."""
    if not row.get("last_trade_only"):
        return row
    if _day(stat.get("trade_date")) == _day(row.get("last_trade_date")) and (
            _number(stat.get("trade_count")) or _number(stat.get("total_qty"))):
        return row
    quote = row.get("session_quote")
    if not quote:
        return None
    return {key: value for key, value in {**row, **quote}.items() if key not in ("last_trade_only", "session_quote")}


def pick_session(board: dict[str, Any], stats: dict[str, dict[str, Any]], trade_date: Any,
                 bonds: frozenset[str] = frozenset()) -> dict[str, Any]:
    def stat(row):
        return stats.get(row.get("isin") or "") or {}
    rows = [settled for row in board.get("stocks") or []
            if row.get("ticker") and row.get("type") != "bond" and row["ticker"] not in bonds
            and (settled := _settled(row, stat(row))) is not None]
    session = max([_day(trade_date), *(_day(r.get("last_trade_date")) for r in rows),
                   *(_day(s.get("trade_date")) for s in stats.values())], default="")
    traded = [(_turnover(row, stat(row), session), row) for row in rows] if session else []
    best = sorted((pair for pair in traded if pair[0] > 0),
                  key=lambda pair: (-pair[0], -_number(stat(pair[1]).get("trade_count") or pair[1].get("trade_count")),
                                    pair[1]["ticker"]))[:SHARES]
    chosen = [row for _, row in best]
    return {
        "trade_date": session or None,
        "stocks": [_only(row, ROW_FIELDS) for row in chosen],
        "stats": {row["isin"]: _only(stat(row), STAT_FIELDS) for row in chosen if stat(row)},
    }


def closes(rows: list[dict[str, Any]], session: str | None) -> dict[str, list[float]]:
    """Each share's last closes, oldest first and restated onto today's share, read in
    one query. No dates or turnover: the small chart needs neither."""
    if not rows or not session:
        return {}
    history = catalogue_market_store.get_quote_history(
        [row.get("isin") for row in rows], CLOSES, datetime.strptime(session, "%Y%m%d").date())
    series = {}
    for row in rows:
        points, _ = corporate_actions.adjust_history(
            history.get(str(row.get("isin") or "").upper()), row["ticker"], row.get("isin"),
            date_key="trade_date", price_fields=("close_price",))
        line = [point["close_price"] for point in points if point.get("close_price") is not None]
        if len(line) > 1:
            series[row["ticker"]] = line
    return series


async def _closes(market: dict[str, Any]) -> dict[str, list[float]]:
    try:
        return await asyncio.get_running_loop().run_in_executor(
            None, partial(closes, market["stocks"], market["trade_date"]))
    except Exception:
        # The prices stand without their charts.
        http.logger.exception("landing summary: price history is unavailable")
        return {}


def issuer_count(tickers: Iterable[str]) -> int:
    """Companies in the directory, where share classes of one issuer are one company."""
    known = {str(t).upper() for t in tickers} | {t for issuer in registry()["issuers"] for t in issuer["tickers"]}
    return len({(classification_for(t) or {}).get("issuer_id") or t for t in known})


async def _market() -> dict[str, Any]:
    loop = asyncio.get_running_loop()
    board, trades, companies, securities = await asyncio.gather(
        market_board._cached_market_board("stock"),
        market_routes.api_market_trade_stats(),
        catalog_routes.api_companies(),
        loop.run_in_executor(None, securities_store.get_securities_map),
    )
    bonds = frozenset(t for t, s in securities.items() if (s or {}).get("type") == "bond")
    market = pick_session(board, trades.get("stats") or {}, trades.get("trade_date"), bonds)
    market["closes"] = await _closes(market)
    shown = {row["ticker"] for row in market["stocks"]}
    market["securities"] = {t: _only(securities[t], SECURITY_FIELDS) for t in shown if securities.get(t)}
    market["companies"] = [_only(c, COMPANY_FIELDS) for c in companies["companies"] if c["ticker"] in shown]
    listed = [c["ticker"] for c in companies["companies"]] + [t for t in securities if t not in bonds]
    return {"issuers": issuer_count(listed), "market": market}


async def _news() -> list[dict[str, Any]]:
    items = await asyncio.get_running_loop().run_in_executor(
        None, partial(news_store.get_news_feed, limit=HEADLINES, days=30, order="recent", section="general"))
    return [_only(item, NEWS_FIELDS) for item in items[:HEADLINES]]


@router.get("/api/landing")
async def api_landing(request: Request) -> Response:
    """Public: one answer for every reader, so it is built once a minute at most."""
    global _summary
    async with _lock:
        if not _summary or time.monotonic() - _summary[0] >= TTL_SEC:
            market, news = await asyncio.gather(_market(), _news(), return_exceptions=True)
            payload = {"ok": True, "issuers": None, "market": None, "news": None}
            if isinstance(market, BaseException):
                http.logger.error("landing summary: market is unavailable", exc_info=market)
            else:
                payload |= market
            if isinstance(news, BaseException):
                http.logger.error("landing summary: news is unavailable", exc_info=news)
            else:
                payload["news"] = news
            if payload["market"] is None or payload["news"] is None:
                return http._etag_json(request, payload, max_age=0)
            _summary = (time.monotonic(), payload)
        return http._etag_json(request, _summary[1], max_age=TTL_SEC)
