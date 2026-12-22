"""The latest-year screener rows of every issuer, computed once for everyone.

«Оценка», «Дивиденды», the comparing tabs' multiples and the market screens
all read the same rows: each issuer's latest annual figures beside today's
price. Reading every issuer's reports takes tens of seconds of CPU, so no
request does it for itself: the table is rebuilt in the background when a
filing or a reviewed figure changes, and every MAX_AGE_S for the prices, which
reuses the reports already read (`histories`). server.catalog.jobs keeps the
NSBU one warm.
"""
from __future__ import annotations

import asyncio
import threading
from typing import Any

import catalogue.version as catalogue_version
from server.last_good import LastGood

# Quotes load every five minutes while the exchange is open.
MAX_AGE_S = 5 * 60

_tables: dict[tuple[str, str], LastGood] = {}
_lock = threading.Lock()


def version() -> str:
    return catalogue_version.fingerprint()


def _state() -> tuple[str, str]:
    """(what the table is current for, what it must never be served without)."""
    return version(), catalogue_version.reviews()


def _build(form: str, scope: str) -> dict[str, Any]:
    from server.terminal import service
    return asyncio.run(service.screener(form, scope))


def _table(form: str, scope: str) -> LastGood:
    with _lock:
        return _tables.setdefault((form, scope), LastGood(lambda: _build(form, scope), max_age=MAX_AGE_S))


def read(form: str = "NSBU", scope: str = "separate") -> dict[str, Any]:
    """The screener's answer for the latest year. Shared by every reader,
    never edit it. Blocking: a request uses `aread`."""
    return _table(form, scope if form == "MSFO" else "separate").get(*_state())


async def aread(form: str = "NSBU", scope: str = "separate") -> dict[str, Any]:
    state = await asyncio.to_thread(_state)
    return await _table(form, scope if form == "MSFO" else "separate").aget(*state)


def peek(form: str = "NSBU", scope: str = "separate") -> dict[str, Any] | None:
    """The table when one is at hand, None while the first is being built."""
    return _table(form, scope if form == "MSFO" else "separate").peek(catalogue_version.reviews())


def peers(table: dict[str, Any], ticker: str) -> dict[str, Any]:
    """The rows of one issuer's own kind, as screener(peer_ticker=…) gives them."""
    kind = next((r["kind"] for r in table["rows"] if r["ticker"] == ticker.upper()), None)
    rows = [r for r in table["rows"] if kind is not None and r["kind"] == kind]
    return {**table, "rows": rows,
            "years": sorted({p for r in rows for p in r["years"] if len(str(p)) == 4}, reverse=True)}


def clear() -> None:
    with _lock:
        _tables.clear()
