"""An issuer among its peers, kept as sent while the figures and prices it draws stand.

«Коэффициенты» and «Аналоги» used to calculate it in the request, again for
every issuer after each change of any price, and encode its 300 KB twice while
every other request waited. The comparison without prices is made for every
issuer in the background; the one with prices when somebody asks for it.

«Анализ» of «Обзор» (`issuer_text`) is written from the same comparison, so it
is kept beside it: a reader of the page never waits for either.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any, Callable

import catalogue.version as catalogue_version
from catalogue import read_batch
import server.http as http
from server.last_good import LastGood, LastGoodByRequest
from server.metrics import base as unified_base
from server.terminal import market_table
from . import issuer_service, issuer_text, peer_pack, usd_rates

logger = logging.getLogger(__name__)
# Every issuer's comparison without prices (71 on 2026-12-28), then the ones
# with prices or in dollars last asked for. About 0.3 MB each.
KEPT = 160
# Every company's analysis (82), and the dollar ones last asked for. About 8 KB each.
KEPT_TEXTS = 200
# For a CBU table or an issuer that could not be read when it was made.
MAX_AGE_S = 15 * 60

# (the market table, its rows by ticker, the digest of what a comparison draws)
_market: tuple[Any, dict, str] = (None, {}, '')


def _prices(table: dict[str, Any]) -> tuple[dict, str]:
    """The table is one object until a price or a filing changes it."""
    global _market
    if _market[0] is not table:
        rows = issuer_service.market_map(table)
        _market = (table, rows, issuer_service.market_digest(rows))
    return _market[1:]


def _figures() -> tuple[Any, Any]:
    """(the figures, the decisions that withdraw one or change the calculation)."""
    return (catalogue_version.recent().key, issuer_service._cbu_stamp()), catalogue_version.reviews()


def _build(ticker: str, ccy: str, priced: bool) -> bytes | issuer_service.NotFiled:
    try:
        with read_batch.scope():
            # What is kept must not be made of a pack that is behind the filings (server.last_good).
            peer_pack.current()
            unified_base.current()
            rows = _prices(market_table.peek() or market_table.read())[0] if priced else {}
            return http._json_bytes(issuer_service.compared(ticker, ccy, rows))
    except issuer_service.NotFiled as exc:  # an issuer without statements, not a failure
        return exc


_answers = LastGoodByRequest(_build, most=KEPT, max_age=MAX_AGE_S)


def written(ticker: str, ccy: str, compared: dict[str, Any]) -> dict[str, Any]:
    """«Анализ» of an issuer, from its page, its quarters and its comparison as sent."""
    view = issuer_service.statement(ticker)
    if not view['supported']:
        return {'ok': True, 'supported': False}
    return issuer_text.build(ticker, view, compared, issuer_service.quarters(ticker), [c['ticker'] for c in issuer_service.share_classes(ticker)],
                             usd_rates.period_rates if ccy == 'USD' else None)


def _build_text(ticker: str, ccy: str) -> bytes | issuer_service.NotFiled:
    key, decided = _figures()
    compared = _answers.of(ticker, 'UZS', False).get(key, decided, current=True)
    if isinstance(compared, issuer_service.NotFiled):
        return compared
    with read_batch.scope():
        peer_pack.current()
        return http._json_bytes(written(ticker, ccy, json.loads(compared)))


_texts = LastGoodByRequest(_build_text, most=KEPT_TEXTS, max_age=MAX_AGE_S)


async def compare(ticker: str, ccy: str = 'UZS', priced: bool = False) -> bytes:
    """The answer to one request, encoded."""
    key, decided = await asyncio.to_thread(_figures)
    if priced:
        # Waited for here, where waiting for the first table holds no thread.
        table = await asyncio.to_thread(market_table.peek) or await market_table.aread()
        key = (*key, (await asyncio.to_thread(_prices, table))[1])
    return _filed(await _answers.of(ticker.upper(), ccy, priced).aget(key, decided))


async def analysis(ticker: str, ccy: str = 'UZS') -> bytes:
    """«Анализ» for one request, encoded."""
    key, decided = await asyncio.to_thread(_figures)
    return _filed(await _texts.of(ticker.upper(), ccy).aget(key, decided))


def _filed(answer: bytes | issuer_service.NotFiled) -> bytes:
    if isinstance(answer, issuer_service.NotFiled):
        raise issuer_service.NotFiled(str(answer))
    return answer


def keep_ready(budget_s: float = 10) -> None:
    """Have every issuer's comparison without prices ready. One pass works
    `budget_s` seconds, the next goes on from there. Blocking."""
    _each(lambda ticker: _answers.of(ticker, 'UZS', False), 'comparison', budget_s)


def keep_texts_ready(budget_s: float = 10) -> None:
    """The same for «Анализ» in soums, made of those comparisons."""
    _each(lambda ticker: _texts.of(ticker, 'UZS'), 'analysis', budget_s)


def _each(kept: Callable[[str], LastGood], name: str, budget_s: float) -> None:
    until = time.monotonic() + budget_s
    tickers = [t for t, issuer in (peer_pack.build().get('issuers') or {}).items() if issuer.get('kind')]
    key, decided = _figures()
    for ticker in tickers:
        if time.monotonic() >= until:
            return
        try:
            kept(ticker).get(key, decided, current=True)
        except Exception:  # noqa: BLE001 — one broken issuer must not cost the others
            logger.exception('preparing the %s of %s failed', name, ticker)


def clear() -> None:
    global _market
    _market = (None, {}, '')
    _answers.clear()
    _texts.clear()
