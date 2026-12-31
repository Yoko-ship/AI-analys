"""The news list, prepared once for everyone who opens the page.

Every visit used to read, rank and merge the whole month's stories, twice: for
the top of the page and for the list below it (1.3-1.5 s and 1.9-2.1 s on
production, 2026-12-26). The list is made again when a story is added or
changed, and every few minutes, because a story's rank falls with its age.
"""
from __future__ import annotations

import asyncio
from typing import Any

import catalogue.market_store as market_store
import news_store
import securities_catalog as securities_store
import server.http as http
from server.last_good import LastGoodByRequest

MAX_AGE_S = 5 * 60
# What the page asks for when it is opened without filters (useNewsFeed.js).
_PAGE = dict(days=30, section="general", include_publishers=True, include_regions=True)
OPENED = (dict(_PAGE, limit=60), dict(_PAGE, limit=2000))

# TZ §3.11: every news signal is statistical/analytical, never a diagnosis or a
# claim of manipulation. Returned with every editorial-news response.
NEWS_DISCLAIMER = (
    "Тональность новостей и оценка влияния — статистический сигнал, а не рекомендация "
    "и не утверждение о манипуляции. Оценки сформированы моделью и могут быть неточными."
)


def _build(limit, days, type, order, instrument, category, section, publisher,
           include_publishers, region, include_regions) -> bytes:
    ticker_types = None
    notes: dict[str, Any] = {}
    if str(instrument or "").lower() in ("stock", "bond"):
        # TWO sources, because the traded universe is not the listed one.
        # `securities` is filled from the exchange feed, so it knows only what
        # trades — the eleven dormant listings (AGMK, TGBK, UZNG…) are absent
        # from it, and a filing about one of them would have fallen out of both
        # «Акции» and «Облигации» without a word. The registry carries them, and
        # its `share_type` is a SHARE class, so a row that has one is a share.
        # The feed's own `type` is layered on top and wins, which is how all
        # fifteen bonds stay bonds.
        listings, smap = market_store.get_all_listings(), securities_store.get_securities_map()
        ticker_types = {}
        for tk, row in (listings or {}).items():
            klass = str((row or {}).get("share_type") or "").strip().lower()
            if klass in ("ordinary", "preferred"):
                ticker_types[str(tk).upper()] = "stock"
            elif klass == "bond":
                ticker_types[str(tk).upper()] = "bond"
        for tk, s in (smap or {}).items():
            kind = str((s or {}).get("type") or "").strip().lower()
            if kind in ("stock", "bond"):
                ticker_types[str(tk).upper()] = kind
    items = news_store.get_news_feed(limit=limit, days=days, news_type=type,
                      order="recent" if order == "recent" else "rank",
                      instrument=instrument, ticker_types=ticker_types, notes=notes,
                      category=category, section=section, publishers=None if publisher is None else list(publisher), include_publishers=include_publishers,
                      region=region, include_regions=include_regions)
    body: dict[str, Any] = {"ok": True, "count": len(items), "items": items,
                            "disclaimer": NEWS_DISCLAIMER}
    # Diagnostic, not rendered: the news page showed this and the customer had
    # it removed — a reader does not care that TNGB has no catalog type. It
    # stays on the response because it is the only place the gap is visible at
    # all, and the items themselves are still reachable under «Все бумаги».
    if include_publishers:
        body["publishers"] = notes.get("publishers", [])
        body["publisher_counts"] = notes.get("publisher_counts", {})
        body["sources"] = notes.get("sources", [])
        body["newest"] = notes.get("newest")
    if include_regions:
        body.update({key: notes[key] for key in ("period", "regions", "placed", "total", "tones", "latest", "tickers") if key in notes})
    if notes.get("untyped_tickers"):
        body["untyped_tickers"] = notes["untyped_tickers"]
    return http._json_bytes(body)


_lists = LastGoodByRequest(_build, max_age=MAX_AGE_S)


async def aread(*, limit: int = 60, days: int = 30, type: str | None = None, order: str = "rank",
                instrument: str | None = None, category: str | None = None, section: str | None = None,
                publisher: list[str] | None = None, include_publishers: bool = False,
                region: str | None = None, include_regions: bool = False) -> bytes:
    """The answer to one request, encoded."""
    state = await asyncio.to_thread(news_store.feed_state)
    names = None if publisher is None else tuple(sorted(set(publisher)))
    return await _lists.of(limit, days, type, order, instrument, category, section, names,
                           include_publishers, region, include_regions).aget(state, news_store.decisions())


# What the company's «Новости» asks for (IssuerPage.jsx, TerminalPanels.jsx).
TICKER_LIMIT, TICKER_DAYS = 30, 90


def ticker_answer(ticker: str, limit: int = TICKER_LIMIT, days: int = TICKER_DAYS, exclude_news_id: int | None = None) -> dict[str, Any]:
    """One company's news and their coverage-weighted tone. Blocking."""
    items = news_store.get_news_for_ticker(ticker, limit=limit, days=days, exclude_news_id=exclude_news_id)
    return {"ok": True, "ticker": ticker, "count": len(items), "items": items,
            "sentiment": news_store.get_news_sentiment(ticker, days=days), "disclaimer": NEWS_DISCLAIMER}


_tickers = LastGoodByRequest(lambda ticker: http._json_bytes(ticker_answer(ticker)), most=128, max_age=MAX_AGE_S)


async def aticker(ticker: str) -> bytes:
    """One company's news as its page asks for them. Made in some 20 ms, so a
    new story is waited for and never shown late."""
    state = await asyncio.to_thread(news_store.feed_state)
    return await _tickers.of(ticker).aget(floor=(state, news_store.decisions()))


async def prepare() -> None:
    for asked in OPENED:
        await aread(**asked)


def clear() -> None:
    _lists.clear()
    _tickers.clear()
