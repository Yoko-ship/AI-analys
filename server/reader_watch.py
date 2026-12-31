"""Ends a process that can no longer serve readers; Docker starts it again.

Files and most answers need a thread of one shared pool. When all of them wait
for something that never comes, the pages stay blank while `/health`, which
needs no thread, says ok: on 30.12.2026 that lasted for hours. So a free thread
is asked for every minute. After `MISSES` minutes without one the process
writes down what every thread is doing and exits: the container is run with
`--restart unless-stopped`.
"""
from __future__ import annotations

import asyncio
import faulthandler
import logging
import os
import sys

import anyio.to_thread

logger = logging.getLogger(__name__)
EVERY_S = 60
WAIT_S = 30
MISSES = 5


async def _thread_is_free() -> bool:
    try:
        await asyncio.wait_for(anyio.to_thread.run_sync(int, abandon_on_cancel=True), WAIT_S)
        return True
    except asyncio.TimeoutError:
        return False


def _end() -> None:
    faulthandler.dump_traceback(file=sys.__stderr__, all_threads=True)
    sys.__stderr__.flush()
    os._exit(1)  # an ordinary exit would wait for the threads that never end


async def watch() -> None:
    missed = 0
    while missed < MISSES:
        await asyncio.sleep(EVERY_S)
        if await _thread_is_free():
            missed = 0
            continue
        missed += 1
        logger.error("no thread was free for a reader within %s s (%d of %d)", WAIT_S, missed, MISSES)
    logger.critical("readers are not served: this process ends and is started again")
    _end()
