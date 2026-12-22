"""The latest-year screener rows of every issuer, computed once for everyone.

«Оценка», «Дивиденды», the comparing tabs' multiples and the market screens
all read the same rows: each issuer's latest annual figures beside today's
price. Reading every issuer's reports takes tens of seconds of CPU, so no
request does it for itself: the table is rebuilt in the background when a
filing, a reviewed figure or a price changes. A price reuses the reports
already read (`histories`). server.catalog.jobs keeps the
NSBU one warm.
"""
from __future__ import annotations

import asyncio
import hashlib
import threading
from typing import Any

from catalogue import read_batch
import catalogue.market_store as market_store
import catalogue.version as catalogue_version
from server import parallel
from server.last_good import LastGood
from server.terminal import histories

# For what `_state` does not cover: dividends, central bank rates.
MAX_AGE_S = 5 * 60

_tables: dict[tuple[str, str], LastGood] = {}
_lock = threading.Lock()


def version() -> str:
    return catalogue_version.fingerprint()


def _state() -> tuple[tuple[str, str], str]:
    """(what the table is current for, what it must never be served without)."""
    return (version(), prices()), catalogue_version.reviews()


def _build(form: str, scope: str) -> dict[str, Any]:
    from server.terminal import service
    with read_batch.scope():  # one filing state for the reports and the rows
        if form == "NSBU":
            _read_reports()
        return asyncio.run(service.screener(form, scope))


def _read_reports() -> None:
    """Read the issuers not kept yet on several processors. One that fails is
    left to the screener, which reads it itself and names the reason."""
    from server.terminal import service
    state = histories.version()
    jobs = [(c["ticker"], c["kind"], state) for c in service.universe() if histories.get(("series", c["ticker"]), state) is None]
    if parallel.workers(len(jobs)):
        for entries, _ in parallel.each(service.read_reports, jobs):
            for entry in entries or ():
                histories.keep(*entry)


def prices() -> str:
    """Changes when a price, a market value or a share count does."""
    rows = [{k: v for k, v in row.items() if k != "updated_at"}
            for stored in (market_store.get_all_quotes(), market_store.get_all_listings()) for row in stored.values()]
    return hashlib.sha256("\n".join(sorted(map(str, rows))).encode()).hexdigest()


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
