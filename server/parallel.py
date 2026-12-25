"""One job per issuer, spread over the server's processors.

Reading an issuer's reports is pure Python arithmetic, and one process does
one such job at a time however many processors stand idle: 71 issuers took
75 s after every restart (2026-12-22). Processes live for one batch, so they
hold no memory between batches and always run the code of this release.
"""
from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
import logging
import multiprocessing
import os
import threading
from typing import Any, Callable, Iterable

import corporate_actions

logger = logging.getLogger(__name__)
_turn = threading.Lock()  # batches take turns: the limit is the server's, not each batch's
_active: ProcessPoolExecutor | None = None
# Starting a process takes about as long as reading two issuers.
MIN_JOBS_EACH = 4


def workers(jobs: int) -> int:
    """How many processes to start; below two the caller does the work itself.
    CATALOG_PROCESSES sets the most there may be (0: none)."""
    limit = os.getenv("CATALOG_PROCESSES")
    most = int(limit) if limit else min(8, (os.cpu_count() or 1) // 2)
    count = min(most, jobs // MIN_JOBS_EACH)
    return count if count > 1 else 0


def _tried(task: Callable, job: Any) -> tuple[Any, str | None]:
    try:
        return task(job), None
    except Exception as exc:  # noqa: BLE001 — one issuer must not cost the others
        logger.exception("%s failed", getattr(task, "__name__", task))
        return None, repr(exc)


def _start(splits: dict) -> None:
    corporate_actions.use_exchange_splits(splits)   # a new process has only the register
    try:
        os.nice(10)
    except (AttributeError, OSError):
        pass


def each(task: Callable, jobs: Iterable) -> list[tuple[Any, str | None]]:
    """(result, None) or (None, error) for every job, in order. `task` is a
    module's own function: another process finds it by name."""
    global _active
    jobs = list(jobs)
    count = workers(len(jobs))
    if count:
        try:
            # spawn: a copy of a process with running threads can deadlock.
            with _turn, ProcessPoolExecutor(count, mp_context=multiprocessing.get_context("spawn"),
                                            initializer=_start,
                                            initargs=(corporate_actions.exchange_splits(),)) as pool:
                _active = pool
                try:
                    return [f.result() for f in [pool.submit(_tried, task, job) for job in jobs]]
                finally:
                    _active = None
        except (BrokenProcessPool, OSError):
            logger.exception("reading in several processes failed; reading in this one")
    return [_tried(task, job) for job in jobs]


def stop() -> None:
    """Drop the queued jobs of a running batch: a stopping server would wait for them all."""
    if (pool := _active) is not None:
        pool.shutdown(wait=False, cancel_futures=True)
