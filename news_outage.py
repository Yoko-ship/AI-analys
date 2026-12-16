"""Tell an administrator that the news has stopped, while it is stopped.

Two outages (2026-10-17..27 and 2026-12-05..16) were noticed by a reader of the feed, not by
us: the collector ran every day, and in the first days even finished without an error.
So the alert does not ask whether a run finished. It asks the two things that matter:

* is the account that prepares the news still signed in — known at once, before the next run;
* when did a run last get any work out of it — which also covers every cause nobody foresaw.

The wording lives in the bell (``frontend/src/lib/newsAlert.js``); here are facts only.
"""
from __future__ import annotations

from datetime import datetime
from datetime import timedelta
from datetime import timezone
from typing import Any
import logging
import threading
import time

import catalogue.storage as catalogue_storage
import news_classifier

logger = logging.getLogger(__name__)

# The collector runs once a day and may take up to an hour. Over 91 recorded runs, every gap
# between working runs longer than this was a day without news, and no ordinary day reached it.
STOPPED_AFTER = timedelta(hours=26)

# The bell asks once a minute per administrator; the account is asked at most this often.
_SIGN_IN_TTL = 120.0
_sign_in: dict[str, Any] = {"checked": None, "signed_out": False}
_sign_in_lock = threading.Lock()


def _signed_out() -> bool:
    """True only when the service itself says nobody is signed in.

    No answer is not that: it restarts with every release, and a false alarm each time would
    teach people to ignore the real one. A long silence is caught by the age of the last run.
    """
    with _sign_in_lock:
        checked = _sign_in["checked"]
        if checked is not None and time.monotonic() - checked < _SIGN_IN_TTL:
            return _sign_in["signed_out"]
        signed_out = False
        try:
            # Only the production gateways have a shared sign-in to lose.
            health = getattr(news_classifier.get_classifier_client(), "health", None)
            if health is not None:
                signed_out = health(timeout=5).get("logged_in") is False
        except Exception as exc:  # noqa: BLE001 — the bell must open whatever happens here
            logger.warning("news sign-in check unavailable: %s", exc)
        _sign_in.update(checked=time.monotonic(), signed_out=signed_out)
        return signed_out


def _last_working_run() -> str | None:
    """When a scheduled or recovery run last had news prepared; ``calls`` is 0 when none was."""
    conn = catalogue_storage.get_catalog_conn()
    try:
        row = conn.execute(
            "SELECT MAX(finished_at) AS finished_at FROM news_usage_runs "
            "WHERE mode IN ('collect', 'catch_up') AND calls > 0").fetchone()
    finally:
        conn.close()
    return row["finished_at"] if row else None


def current_alert(now: datetime | None = None) -> dict[str, Any] | None:
    """The bell item for an outage that is happening now, or None.

    It is dated by the last working run, which does not move during an outage: the item keeps
    its identity, so reading or dismissing it holds, and the next outage is a new item.
    """
    last = _last_working_run()
    if _signed_out():
        kind = "news_signed_out"
    elif last and (now or datetime.now(timezone.utc)) - datetime.fromisoformat(last) > STOPPED_AFTER:
        kind = "news_stopped"
    else:
        return None
    return {"ticker": "ADMIN", "report_form": "NEWS", "year": None, "quarter": 0, "title": "",
            "detected_at": last, "kind": kind, "href": "/admin/streams"}
