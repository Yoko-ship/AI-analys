"""A shared result that is served while its successor is being built.

For answers many readers need and that take seconds of CPU to compute (the
market table, the catalogue's peer pack and quality list). A reader waits
only when nothing usable is kept: right after a start, or when nobody has
confirmed the result for `max_stale` seconds.

A result is current while its key is the one asked for and it is younger than
`max_age` (None: the key alone decides). Otherwise it is served as it is and
one background thread builds the next. A failed rebuild leaves it in place and
the next reader starts another. Readers share the object: never edit it.
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Any, Callable

logger = logging.getLogger(__name__)
_EMPTY = object()


def now() -> float:
    return time.monotonic()


class LastGood:
    def __init__(self, build: Callable[[], Any], *, max_age: float | None = None, max_stale: float = 15 * 60):
        self._build, self._max_age, self._max_stale = build, max_age, max_stale
        self._lock, self._building = threading.Lock(), threading.Lock()
        self.clear()

    def clear(self) -> None:
        with self._lock:
            self._value: Any = _EMPTY
            self._key: Any = None
            self._built = self._current = 0.0  # when it was built, when it was last known current
            self.refreshing = False

    def _state(self, key: Any) -> tuple[Any, bool]:
        """(the value or _EMPTY, whether it is current)."""
        with self._lock:
            at = now()
            if self._value is _EMPTY:
                return _EMPTY, False
            if self._key == key and (self._max_age is None or at - self._built <= self._max_age):
                self._current = at
                return self._value, True
            return (self._value if at - self._current <= self._max_stale else _EMPTY), False

    def peek(self) -> Any | None:
        """What would be served without waiting, or None. Starts nothing."""
        with self._lock:
            usable = self._value is not _EMPTY and now() - self._current <= self._max_stale
            return self._value if usable else None

    def get(self, key: Any = None) -> Any:
        value, current = self._state(key)
        if current:
            return value
        if value is not _EMPTY:
            with self._lock:
                start, self.refreshing = not self.refreshing, True
            if start:
                threading.Thread(target=self._refresh, args=(key,), name="last-good-refresh", daemon=True).start()
            return value
        return self._renew(key)

    def _renew(self, key: Any) -> Any:
        with self._building:
            value, current = self._state(key)
            if current:
                return value
            value = self._build()
            with self._lock:
                self._value, self._key = value, key
                self._built = self._current = now()
            return value

    def _refresh(self, key: Any) -> None:
        try:
            self._renew(key)
        except Exception:  # noqa: BLE001 — the last good result stands
            logger.exception("background refresh failed; the last good result is kept")
        finally:
            with self._lock:
                self.refreshing = False
