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

from catalogue import read_batch, switches
import catalogue.market_store as market_store
import catalogue.version as catalogue_version
from server import parallel
from server.last_good import LastGood
from server.market import multiples
from server.metrics import base as unified_base, screener as unified_screener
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
        for entries, _ in parallel.each(service.read_reports, jobs, unified_base.current()):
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


_shown: tuple[tuple, dict[str, Any]] | None = None


def _unified(table: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """The table with the market's own multiples and the unified twelve months.
    A price moves the multiples without a new table, so it is laid over the
    table when read, once per pair of answers."""
    global _shown
    records = unified_base.read()
    if not records:  # the old calculation is switched on
        return table
    pair = (table, payload, records)
    if _shown is None or any(a is not b for a, b in zip(_shown[0], pair)):
        _shown = (pair, unified_screener.overlay(table, payload, records))
    return _shown[1]


def on(payload: dict[str, Any]) -> dict[str, Any]:
    """The NSBU table under this very market answer (the auditor compares the
    two, and a price must not move between them). Blocking."""
    return unified_screener.overlay(_table("NSBU", "separate").get(*_state()), payload, unified_base.read())


def read(form: str = "NSBU", scope: str = "separate") -> dict[str, Any]:
    """The screener's answer for the latest year. Shared by every reader,
    never edit it. Blocking: a request uses `aread`."""
    if form == "NSBU":
        return asyncio.run(aread(form, scope))
    return _table(form, scope).get(*_state())


async def aread(form: str = "NSBU", scope: str = "separate") -> dict[str, Any]:
    state = await asyncio.to_thread(_state)
    table = await _table(form, scope if form == "MSFO" else "separate").aget(*state)
    if form != "NSBU":
        return table
    return await asyncio.to_thread(_unified, table, await multiples.aread())


def peek(form: str = "NSBU", scope: str = "separate") -> dict[str, Any] | None:
    """The table when one is at hand, None while the first is being built."""
    table = _table(form, scope if form == "MSFO" else "separate").peek(catalogue_version.reviews())
    if table is None or form != "NSBU":
        return table
    payload = multiples.peek()
    return _unified(table, payload) if payload else None


async def over(table: dict[str, Any], ticker: str) -> dict[str, Any]:
    """Rows read apart from the table (the peers of one issuer, a panel's own
    snapshot) with the figures every page shows, those of peers over other
    twelve months under a mark."""
    if not switches.unified():
        return table
    payload = await multiples.aread()
    records = await asyncio.to_thread(unified_base.read)
    end = ((records.get(ticker) or {}).get("base") or {}).get("end")
    return unified_screener.overlay(table, payload, records, end)


async def of_year(table: dict[str, Any]) -> dict[str, Any]:
    """The table of a chosen year without the figures of a refused balance."""
    if not switches.unified():
        return table
    return unified_screener.of_year(table, await asyncio.to_thread(unified_base.read))


def alone(table: dict[str, Any]) -> dict[str, Any]:
    """One issuer's own row, read while the table is still being built: with the
    market's multiples when those are at hand. Before that it has none, rather
    than those the old calculation would put there; the next read has them."""
    if not switches.unified():
        return table
    payload, records = multiples.peek(), unified_base.peek()
    if payload and records is not None:
        return unified_screener.overlay(table, payload, records)
    return {**table, "rows": [{**r, "pe": None, "ep": None, "pb": None, "ps": None} for r in table["rows"]]}


def sent(table: dict[str, Any]) -> dict[str, Any]:
    """The table as a reader gets it, without what the issuer page alone is made of."""
    return {k: v for k, v in table.items() if k != "market_years"}


def peers(table: dict[str, Any], ticker: str) -> dict[str, Any]:
    """The rows of one issuer's own kind, as screener(peer_ticker=…) gives them."""
    kind = next((r["kind"] for r in table["rows"] if r["ticker"] == ticker.upper()), None)
    rows = [r for r in table["rows"] if kind is not None and r["kind"] == kind]
    return {**table, "rows": rows,
            "years": sorted({p for r in rows for p in r["years"] if len(str(p)) == 4}, reverse=True)}


def clear() -> None:
    with _lock:
        _tables.clear()
