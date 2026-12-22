"""What the market table reads from issuers' reports, kept between rebuilds.

The table is rebuilt every few minutes for the prices, while the reports
behind it change a few times a day. Reading them is nearly all of a rebuild
(40 s of CPU for 71 issuers on 2026-12-22), so each issuer's reading is kept
until the catalogue's figures change. MAX_AGE_S bounds how long an input that
`catalogue.version` does not cover can go unseen.
"""
from __future__ import annotations

import threading
import time
from typing import Any

from catalogue import read_batch
import catalogue.version as catalogue_version

MAX_AGE_S = 60 * 60

_kept: dict[tuple, tuple[str, float, Any]] = {}
_lock = threading.Lock()


def now() -> float:
    return time.monotonic()


def version() -> str:
    """The filing state, read once per batch and before the reports are, so a
    filing that lands meanwhile is read again and never missed."""
    return read_batch.get("catalogue_version", catalogue_version.fingerprint)


def get(key: tuple, state: str) -> Any | None:
    with _lock:
        kept = _kept.get(key)
    return kept[2] if kept and kept[0] == state and now() - kept[1] <= MAX_AGE_S else None


def keep(key: tuple, state: str, value: Any) -> None:
    """Readers share the value: never edit it."""
    with _lock:
        _kept[key] = (state, now(), value)


def of(ticker: str) -> list[tuple[tuple, str, Any]]:
    """What is kept for one issuer, as `keep` takes it."""
    with _lock:
        return [(key, state, value) for key, (state, _, value) in _kept.items() if key[1] == ticker]


def clear() -> None:
    with _lock:
        _kept.clear()
