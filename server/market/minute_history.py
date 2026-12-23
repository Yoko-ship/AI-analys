"""Loading the minute chart's past sessions from the web app itself.

The collector borrows missing sessions from openinfo.uz after each quotes run,
and a release stops a run under way: with several releases a day the charts
stayed at the one session they had. This loop needs no run. It starts a few
minutes after the app does, goes on from the days already recorded, and once
none is missing only looks once an hour.

It asks openinfo.uz alone, at that module's pace and under its pause, never
while the exchange trades. uzse.uz is still read by the evening run, whose bars
replace these. MINUTE_HISTORY_WORKER=0 turns it off.
"""
from __future__ import annotations

import os
import threading
from datetime import datetime
from typing import Callable

import catalogue.market_store as market_store
import server.http as http
from collectors.financials import trading

FIRST_WAIT = 3 * 60
NEXT_PASS = 5 * 60
# After a pass that brought nothing: all is in, openinfo.uz does not answer, or
# the store does not write. A day has FILL_TRIES tries, not to be spent in minutes.
IDLE = 60 * 60


def _exchange_trades(now: datetime) -> bool:
    """10:00 to 16:30 in Tashkent, any day but Sunday; the chart's own sessionIsOpen."""
    return now.weekday() != 6 and 600 <= now.hour * 60 + now.minute < 990


def _store(bars: list[dict], source: str) -> int:
    try:
        market_store.bulk_upsert_minute_history([{**bar, "source": source} for bar in bars])
    except Exception:  # noqa: BLE001 — the day stays unrecorded and is read again
        http.logger.exception("minute history: %d bars could not be stored", len(bars))
        return 1
    return 0


def run_pass(halt: Callable[[], bool] = lambda: False) -> float:
    """Load a few of the missing sessions; the seconds to wait before the next pass."""
    now = trading._now()
    if _exchange_trades(now):
        return NEXT_PASS
    landed = trading.borrow_recent_minutes(
        now, trading._clock(), deliver=_store, halt=lambda: halt() or _exchange_trades(trading._now()))
    if landed:
        http.logger.info("minute history: %d sessions loaded from openinfo.uz", landed)
    return NEXT_PASS if landed else IDLE


def _loop(stop: threading.Event) -> None:
    wait = FIRST_WAIT
    while not stop.wait(wait):
        try:
            wait = run_pass(stop.is_set)
        except Exception:  # noqa: BLE001 — the site never depends on it
            http.logger.exception("minute history pass failed")
            wait = IDLE


def start() -> threading.Event | None:
    """Start the loop; set the returned event to end it.

    A daemon thread, not the event loop's executor: that one is joined at
    shutdown, and a session being read would hold a release up.
    """
    if os.getenv("MINUTE_HISTORY_WORKER", "1") != "1":
        return None
    stop = threading.Event()
    threading.Thread(target=_loop, args=(stop,), name="minute-history", daemon=True).start()
    return stop
