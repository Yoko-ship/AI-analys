"""An issuer among its peers, kept as sent while the figures and prices it draws stand.

«Коэффициенты» and «Аналоги» used to calculate it in the request, again for
every issuer after each change of any price, and encode its 300 KB twice while
every other request waited. The comparison without prices is made for every
issuer in the background; the one with prices when somebody asks for it.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import catalogue.version as catalogue_version
from catalogue import read_batch
import server.http as http
from server.last_good import LastGoodByRequest
from server.metrics import base as unified_base
from server.terminal import market_table
from . import issuer_service, peer_pack

logger = logging.getLogger(__name__)
# Every issuer's comparison without prices (71 on 2026-12-28), then the ones
# with prices or in dollars last asked for. About 0.3 MB each.
KEPT = 160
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


async def compare(ticker: str, ccy: str = 'UZS', priced: bool = False) -> bytes:
    """The answer to one request, encoded."""
    key, decided = await asyncio.to_thread(_figures)
    if priced:
        # Waited for here, where waiting for the first table holds no thread.
        table = await asyncio.to_thread(market_table.peek) or await market_table.aread()
        key = (*key, (await asyncio.to_thread(_prices, table))[1])
    answer = await _answers.of(ticker.upper(), ccy, priced).aget(key, decided)
    if isinstance(answer, issuer_service.NotFiled):
        raise issuer_service.NotFiled(str(answer))
    return answer


def keep_ready(budget_s: float = 10) -> None:
    """Have every issuer's comparison without prices ready. One pass works
    `budget_s` seconds, the next goes on from there. Blocking."""
    until = time.monotonic() + budget_s
    tickers = [t for t, issuer in (peer_pack.build().get('issuers') or {}).items() if issuer.get('kind')]
    key, decided = _figures()
    for ticker in tickers:
        if time.monotonic() >= until:
            return
        try:
            _answers.of(ticker, 'UZS', False).get(key, decided, current=True)
        except Exception:  # noqa: BLE001 — one broken issuer must not cost the others
            logger.exception('preparing the comparison of %s failed', ticker)


def clear() -> None:
    global _market
    _market = (None, {}, '')
    _answers.clear()
