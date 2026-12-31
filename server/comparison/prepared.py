"""Comparisons kept while the figures and prices they are made of stand.

Each visit used to calculate one again (1.9-2.2 s on production, 2026-12-26).
"""
from __future__ import annotations

import asyncio
from typing import Any

import audit
from catalogue import read_batch, switches
import catalogue.version as catalogue_version
from reporting import store as report_store
import server.http as http
from server.last_good import LastGoodByRequest
from server.market import multiples
from server.metrics import base as unified_base
from server.terminal import market_table, service as terminal
from . import service

# For what the key does not see: IFRS publications, central-bank figures, dividends decided.
MAX_AGE_S = 5 * 60
# What the page opens with (features/comparison/model.js DEFAULT_TICKERS).
OPENED = "HMKB,IPKY,SQBN"


def _withheld() -> tuple:
    """What the auditor's open findings take off the screen: not the run itself,
    which follows every load of quotes and mostly changes nothing."""
    return tuple(sorted((ticker, *sorted(fields)) for ticker, fields in audit.blocking_index().items()))


def _state() -> tuple[Any, Any]:
    """(the figures and prices, the decisions that withdraw a figure)."""
    return ((catalogue_version.fingerprint(), market_table.prices()),
            (catalogue_version.reviews(), report_store.publication_state(), _withheld()))


def shown() -> tuple[dict[str, dict], dict[str, dict]] | None:
    """({ticker: record}, {ticker: the market's multiples}), None under the old
    calculation. Both as of now: the comparison is kept, and one made of last
    quarter's records and a new filing would agree with no page. Blocking, for
    a worker thread."""
    if not switches.unified():
        return None
    items = asyncio.run(multiples.prepare(current=True)).get("items") or []
    return unified_base.current(), {i["ticker"]: i for i in items}


def compared(tickers: Any, period: str, standard: str, scope: str) -> dict[str, Any]:
    """The comparison with the figures of every other page. Blocking."""
    return service.compare(tickers, period, standard, scope, shown(), terminal.market_context)


def _build(question: str, *asked: Any) -> bytes | ValueError:
    try:
        with read_batch.scope():
            return http._json_bytes(compared(*asked) if question == "compare" else service.options(*asked))
    except ValueError as exc:  # a question with no answer, not a failure
        return exc


_answers = LastGoodByRequest(_build, most=128, max_age=MAX_AGE_S, max_stale=MAX_AGE_S)


async def _aread(question: str, *asked: Any) -> bytes:
    state = await asyncio.to_thread(_state)
    answer = await _answers.of(question, *asked).aget(*state)
    if isinstance(answer, ValueError):
        raise answer
    return answer


async def compare(tickers: str, period: str, standard: str, scope: str) -> bytes:
    return await _aread("compare", tuple(service.normalize(tickers, period, standard, scope)), period, standard, scope)


async def options(tickers: str, standard: str, scope: str) -> bytes:
    return await _aread("options", tuple(service.normalize(tickers, standard=standard, scope=scope)), standard, scope)


async def prepare() -> None:
    await options(OPENED, "NSBU", "separate")
    await compare(OPENED, "latest", "NSBU", "separate")


def clear() -> None:
    _answers.clear()
