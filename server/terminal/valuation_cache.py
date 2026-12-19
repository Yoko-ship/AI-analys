"""One issuer's fair-value result, kept so the catalogue's «Оценка» is
calculated once and then read by every catalogue user.

The result depends on the filings (peer_pack.fingerprint, which also turns
with the day), the active valuation rule's version and today's quotes. Quotes
move during a session, so a stored result also expires after TTL_S. Scenario
requests (explicit parameters) are never stored.
"""
from __future__ import annotations

import threading
import time
from copy import deepcopy
from typing import Any, Callable

TTL_S = 15 * 60
LIMIT = 512
_store: dict[tuple, tuple[float, dict[str, Any]]] = {}
_lock = threading.Lock()


def now() -> float:
    return time.monotonic()


def clear() -> None:
    with _lock:
        _store.clear()


def key(ticker: str, form: str, scope: str, version: str) -> tuple:
    from server.catalog import peer_pack
    return (ticker.upper(), form, scope, str(version), peer_pack.fingerprint())


def get(k: tuple) -> dict[str, Any] | None:
    with _lock:
        hit = _store.get(k)
        if hit is None:
            return None
        if now() - hit[0] > TTL_S:
            _store.pop(k, None)
            return None
        return deepcopy(hit[1])


def put(k: tuple, result: dict[str, Any]) -> None:
    with _lock:
        if len(_store) >= LIMIT:
            _store.pop(next(iter(_store)))
        _store[k] = (now(), deepcopy(result))


async def cached(k: tuple, build: Callable[[], Any]) -> dict[str, Any]:
    hit = get(k)
    if hit is not None:
        return hit
    result = await build()
    put(k, result)
    return result
