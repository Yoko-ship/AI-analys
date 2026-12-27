"""The multiples of the whole market, prepared once and read by everyone.

A visitor used to wait while the statements, ratios and listings of every
issuer were read, and only then was it checked whether the answer was already
there (2-4 s on production, 2026-12-25). Now the answer is prepared in the
background when a price, a ratio or the audit changes, and once a minute for
what the collectors write from their own processes. server.catalog.jobs keeps
it warm. A company page reads its issuer out of the same answer.

The last answer is also stored, so a release does not make readers wait.
"""
from __future__ import annotations

import asyncio
import json
import time
from typing import Any

import catalogue.filings as filings
import catalogue.ratios as catalogue_ratios
import catalogue.version as catalogue_version
import public_contract
import server.http as http
import server.market.board as market_board
import server.market.valuations as valuations
from catalogue import switches
from server.last_good import LastGood
from server.metrics import base as unified_base
from server.metrics import ledger

# How long a change made by another process can go unseen.
MAX_AGE_S = 60
# How old a stored answer may be and still be shown after a restart.
STORED_FOR_S = 15 * 60
_STORE_EVERY_S = 5 * 60
_STATE_KEY = "market_multiples"
# Raised when a figure or a field means something else: an answer stored by the
# code before a release is then not shown by the code after it.
_SHAPE = "unified-2"

_boards: tuple[dict[str, Any], dict[str, Any]] = ({}, {})
_stored: tuple[list[str], float] | None = None  # what the stored answer is for, when it was stored
_first: asyncio.Task | None = None  # preparing while a restart's readers get the stored answer


def _audit_version() -> str:
    """The latest audit run; an audit outage is a constant."""
    try:
        from audit import latest_run

        run = latest_run() or {}
        return str(run.get("id") or run.get("run_id") or "") + str(run.get("finished_at") or "")
    except Exception:  # noqa: BLE001 — publication must survive an audit outage
        return "none"


def _state() -> tuple[str, str]:
    """(the audit whose findings withhold figures, the administrator's decisions)."""
    return _audit_version(), catalogue_version.reviews()


def _build() -> dict[str, Any]:
    state = _state()  # before the reads: a later decision must not pass for one they saw
    payload = valuations._multiples_payload(valuations.read_inputs(*_boards))
    _store(payload, state)
    _keep_figures(payload)
    return payload


def _keep_figures(payload: dict[str, Any]) -> None:
    if not switches.unified():
        return
    try:
        ledger.keep(payload["items"], unified_base.read())
    except Exception:  # noqa: BLE001 — the pages are served from the answer itself
        http.logger.exception("the unified figures could not be stored")


def _store(payload: dict[str, Any], state: tuple[str, str]) -> None:
    global _stored
    label = [public_contract.CONTRACT_VERSION, _SHAPE, *state]
    if _stored and _stored[0] == label and time.monotonic() - _stored[1] < _STORE_EVERY_S:
        return
    try:
        filings.set_state(_STATE_KEY, json.dumps(
            {"for": label, "at": time.time(), "payload": http._json_safe(payload)}, ensure_ascii=False))
        _stored = (label, time.monotonic())
    except Exception:  # noqa: BLE001 — only the next restart is slower
        http.logger.exception("the prepared multiples could not be stored")


def _restored(state: tuple[str, str]) -> dict[str, Any] | None:
    try:
        kept = json.loads(filings.get_state(_STATE_KEY) or "null")
    except ValueError:
        return None
    if not kept or kept["for"] != [public_contract.CONTRACT_VERSION, _SHAPE, *state] or time.time() - kept["at"] > STORED_FOR_S:
        return None
    return kept["payload"]


_prepared = LastGood(_build, max_age=MAX_AGE_S)


async def prepare(*, current: bool = False) -> dict[str, Any]:
    """The current answer, or the last one while its successor is prepared
    (`current` waits for that). Shared by every reader, never edit it."""
    global _boards
    audit, reviews = await asyncio.to_thread(_state)
    _boards = boards = tuple(await asyncio.gather(
        market_board._cached_market_board("stock"), market_board._cached_market_board("bond")))
    filed = await asyncio.to_thread(catalogue_version.fingerprint)  # a new filing at once, not a minute later
    return await _prepared.aget((boards, audit, catalogue_ratios.revision(), filed), reviews, current=current)


async def aread() -> dict[str, Any]:
    """`prepare` for a request: right after a restart, the stored answer while
    the first one is prepared."""
    global _first
    state = await asyncio.to_thread(_state)
    if _prepared.peek(state[1]) is None and (kept := await asyncio.to_thread(_restored, state)):
        if _first is None or _first.done():
            _first = asyncio.create_task(_prepare_quietly())
        return kept
    return await prepare()


async def _prepare_quietly() -> None:
    try:
        await prepare()
    except Exception:  # noqa: BLE001 — the next reader tries again
        http.logger.exception("the first multiples after a restart could not be prepared")


def peek() -> dict[str, Any] | None:
    """The answer at hand, None while the first is being prepared."""
    return _prepared.peek(_state()[1])


def of(payload: dict[str, Any], ticker: str) -> dict[str, Any]:
    """The market's answer cut down to one security and its issuer."""
    items = [row for row in payload["items"] if str(row.get("ticker") or "").upper() == ticker]
    issuers = {row.get("issuer") for row in items}
    return {**payload, "count": len(items), "issuers": len(issuers), "items": items,
            "by_issuer": {key: value for key, value in payload["by_issuer"].items() if key in issuers}}


def clear() -> None:
    global _prepared, _stored
    _prepared, _stored = LastGood(_build, max_age=MAX_AGE_S), None  # a build under way ends in the old one
