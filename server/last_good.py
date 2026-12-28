"""A shared result that is served while its successor is being built.

For answers many readers need and that take seconds of CPU to compute (the
market table, the catalogue's peer pack and quality list). A reader waits
only when nothing usable is kept: right after a start, when nobody has
confirmed the result for `max_stale` seconds, or when `floor` has changed.

A result is current while its key is the one asked for and it is younger than
`max_age` (None: the key alone decides). Otherwise it is served as it is and
one background thread builds the next. A failed rebuild leaves it in place and
the next reader starts another. `floor` names what must never be served late,
such as the periods an administrator has withdrawn. Readers share the object:
never edit it.

A key that changes during a build is built next, with no other reader needed:
the one who asked for it was served the old result.

An answer that is itself kept must not be made of one that is behind: the mix
would then be kept as current. Such a build asks with `current=True` and waits
for the successor, while its own readers go on with the answer they have.
"""
from __future__ import annotations

import asyncio
from collections import OrderedDict
from concurrent.futures import Future
import logging
import threading
import time
from functools import partial
from typing import Any, Callable, NamedTuple

logger = logging.getLogger(__name__)
_EMPTY = object()
# How soon an incomplete result is built again. Not at once: a source that
# stays broken would keep the server rebuilding without a pause.
RETRY_S = 5 * 60


def now() -> float:
    return time.monotonic()


class Partial(NamedTuple):
    """What a build returns when part of its source could not be read: good
    enough to serve, not to keep for as long as its key stands."""
    value: Any


class LastGood:
    def __init__(self, build: Callable[[], Any], *, max_age: float | None = None, max_stale: float = 15 * 60):
        self._build, self._max_age, self._max_stale = build, max_age, max_stale
        self._lock = threading.Lock()
        self._pending: Future | None = None
        self._asked: Any = None  # the (key, floor) of the build under way
        self._next: Any = None  # the one asked for since it began, if another
        self._started = 0  # builds begun so far
        self.clear()

    def clear(self) -> None:
        with self._lock:
            self._value: Any = _EMPTY
            self._key = self._floor = self._limit = None
            self._built = self._current = 0.0  # when it was built, when it was last known current
            self._number = 0  # which build made it
            self._next = None

    @property
    def refreshing(self) -> bool:
        return self._pending is not None

    def _usable(self, floor: Any) -> bool:
        return self._value is not _EMPTY and self._floor == floor and now() - self._current <= self._max_stale

    def _read(self, key: Any, floor: Any, arrived: int, current: bool = False) -> tuple[Any, Future | None]:
        """(what can be served now or _EMPTY, the build to wait for if nothing can)."""
        with self._lock:
            at = now()
            if self._number > arrived:
                # Begun after this reader asked, so it saw all the reader knew of. A
                # reader from before a decision must not start a build over it.
                return self._value, None
            if (self._value is not _EMPTY and (self._key, self._floor) == (key, floor)
                    and (self._limit is None or at - self._built <= self._limit)):
                self._current = at
                return self._value, None
            if self._pending is None:
                self._start(key, floor)
            elif self._started <= arrived and self._asked != (key, floor):
                self._next = (key, floor)  # the build under way may have read before this change
            return (self._value, None) if self._usable(floor) and not current else (_EMPTY, self._pending)

    def _start(self, key: Any, floor: Any) -> None:
        """Begin a build. The lock is held."""
        build = Future()
        build.set_running_or_notify_cancel()  # a reader who leaves cannot cancel it
        # A thread of its own: readers wait without one, and a stopping server does not wait for it.
        threading.Thread(target=self._run, args=(build, self._started + 1, key, floor), name="last-good", daemon=True).start()
        self._started += 1
        self._pending, self._asked, self._next = build, (key, floor), None

    @property
    def kept_for(self) -> Any:
        """The key of the result now served: part of the key of what is made of it."""
        return self._key

    @property
    def held(self) -> Any | None:
        """The result in hand, however old: to name it, never to serve it."""
        return None if self._value is _EMPTY else self._value

    def peek(self, floor: Any = None) -> Any | None:
        """What would be served without waiting, or None. Starts nothing."""
        with self._lock:
            return self._value if self._usable(floor) else None

    def get(self, key: Any = None, floor: Any = None, *, current: bool = False) -> Any:
        arrived = self._started
        while True:
            value, build = self._read(key, floor, arrived, current)
            if build is None:
                return value
            # Round again: the build under way may have begun before `floor` changed.
            build.result()

    def ask(self, key: Any = None, floor: Any = None) -> Any | Future:
        """For a request that must not wait: the current result, or the build
        under way (begun now if none is)."""
        value, build = self._read(key, floor, self._started, current=True)
        return value if build is None else build

    async def aget(self, key: Any = None, floor: Any = None, *, current: bool = False) -> Any:
        """`get` for a request: any number may wait without holding a thread."""
        arrived = self._started
        while True:
            value, build = self._read(key, floor, arrived, current)
            if build is None:
                return value
            await asyncio.wrap_future(build)

    def _run(self, build: Future, number: int, key: Any, floor: Any) -> None:
        try:
            value, limit = self._build(), self._max_age
            if isinstance(value, Partial):
                value, limit = value.value, min(RETRY_S, limit or RETRY_S)
        except BaseException as exc:  # noqa: BLE001 — the last good result stands
            logger.exception("rebuild failed; the last good result is kept")
            with self._lock:
                self._pending = None
            build.set_exception(exc)
            return
        with self._lock:
            self._value, self._key, self._floor, self._limit = value, key, floor, limit
            self._built = self._current = now()
            self._number = number
            self._pending, following = None, self._next
            if following:
                self._start(*following)
        build.set_result(None)


class LastGoodByRequest:
    """A LastGood for each question readers ask, the `most` last asked ones kept."""

    def __init__(self, build: Callable[..., Any], *, most: int = 32, **ages: Any):
        self._build, self._most, self._ages = build, most, ages
        self._lock = threading.Lock()
        self._kept: OrderedDict[tuple, LastGood] = OrderedDict()

    def of(self, *asked: Any) -> LastGood:
        with self._lock:
            if asked not in self._kept:
                self._kept[asked] = LastGood(partial(self._build, *asked), **self._ages)
            self._kept.move_to_end(asked)
            while len(self._kept) > self._most:
                self._kept.popitem(last=False)
            return self._kept[asked]

    def clear(self) -> None:
        with self._lock:
            self._kept.clear()
