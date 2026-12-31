"""One job per issuer, spread over the server's processors.

Reading an issuer's reports is pure Python arithmetic, and one process does
one such job at a time however many processors stand idle: 71 issuers took
75 s after every restart (2026-12-22). Processes live for one batch, so they
hold no memory between batches and always run the code of this release. The
filings they parse come home with the answers, for readers and later batches.
"""
from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
import logging
import multiprocessing
import os
import threading
import time
from typing import Any, Callable, Iterable

from catalogue import snapshots
import corporate_actions
from server.metrics import checked

logger = logging.getLogger(__name__)
_turn = threading.Lock()  # batches take turns: the limit is the server's, not each batch's
_active: ProcessPoolExecutor | None = None
# Starting a process takes about as long as reading two issuers.
MIN_JOBS_EACH = 4
# A batch takes well under two minutes. One that takes longer than this is given
# up: every later batch, and in time every reader, waits for it (30.12.2026).
LIMIT_S = 5 * 60
GRACE_S = 10  # for the processes to end by themselves once their work is done


def workers(jobs: int) -> int:
    """How many processes to start; below two the caller does the work itself.
    CATALOG_PROCESSES sets the most there may be (0: none). A worker starts none
    of its own: ending with them at work, it would wait for them for ever."""
    if multiprocessing.parent_process() is not None:
        return 0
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


def _tried_there(task: Callable, job: Any) -> tuple[tuple[Any, str | None], dict]:
    """In another process: the answer, and the filings parsed for it."""
    known = snapshots.parsed_forms()
    answer = _tried(task, job)
    return answer, {v: row for v, row in snapshots.parsed_forms().items() if v not in known}


def _start(splits: dict, forms: dict, records: dict | None) -> None:
    if records is not None:
        checked.provide(lambda: records, lambda: records, given=True)
    snapshots.keep_parsed_forms(forms)
    corporate_actions.use_exchange_splits(splits)   # a new process has only the register
    try:
        os.nice(10)
    except (AttributeError, OSError):
        pass


def each(task: Callable, jobs: Iterable, records: dict | None = None) -> list[tuple[Any, str | None]]:
    """(result, None) or (None, error) for every job, in order. `task` is a
    module's own function: another process finds it by name. A task that reads
    reports needs the issuers' `records` with it."""
    jobs = list(jobs)
    count = workers(len(jobs))
    if count:
        try:
            with _turn:
                return _spread(count, task, jobs, (corporate_actions.exchange_splits(), snapshots.parsed_forms(),
                                                   None if records is None else checked.handed(records)))
        except (BrokenProcessPool, OSError):
            logger.exception("reading in several processes failed; reading in this one")
    return [_tried(task, job) for job in jobs]


def _spread(count: int, task: Callable, jobs: list, given: tuple) -> list[tuple[Any, str | None]]:
    """`each` in `count` processes, which are gone when it returns."""
    global _active
    until, answers = time.monotonic() + LIMIT_S, []
    # spawn: a copy of a process with running threads can deadlock.
    pool = ProcessPoolExecutor(count, mp_context=multiprocessing.get_context("spawn"), initializer=_start, initargs=given)
    _active, manager, processes = pool, None, {}
    try:
        futures = [pool.submit(_tried_there, task, job) for job in jobs]
        # The pool forgets both when it is told to stop.
        manager, processes = getattr(pool, "_executor_manager_thread", None), getattr(pool, "_processes", None) or {}
        for future in futures:
            try:
                answer, forms = future.result(timeout=max(0.0, until - time.monotonic()))
            except TimeoutError:
                answers.append((None, f"not read within {LIMIT_S} s"))
                continue
            snapshots.keep_parsed_forms(forms)
            answers.append(answer)
        return answers
    finally:
        _active = None
        pool.shutdown(wait=False, cancel_futures=True)
        _end(manager, processes, getattr(task, "__name__", task))


def _end(manager: threading.Thread | None, processes: dict, name: Any) -> None:
    """Wait for the processes, a short time only, then stop them."""
    if manager is None:
        return
    manager.join(GRACE_S)  # it ends after the last of them
    if manager.is_alive():
        logger.error("%s: worker processes did not end and were stopped", name)
        for process in list(processes.values()):
            process.kill()
        manager.join(GRACE_S)


def stop() -> None:
    """Drop the queued jobs of a running batch: a stopping server would wait for them all."""
    if (pool := _active) is not None:
        pool.shutdown(wait=False, cancel_futures=True)
