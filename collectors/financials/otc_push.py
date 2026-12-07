"""Collect off-listing («Вне листинга») sessions and push them to the deployment."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import collectors.financials.delivery as collectors_financials_delivery
import collectors.financials.settings as collectors_financials_settings
import collectors.openinfo.otc as otc
import collectors.openinfo.transport as openinfo_transport

TASHKENT = timezone(timedelta(hours=5))
# Days rebuilt from trades on every run, so a day the screener moved past while
# no run read it (a missed run, a holiday weekend) is still banked.
RECENT_DAYS = 4
BACKFILL_BATCH_DAYS = 20


def _reader():
    session = openinfo_transport._make_session()
    return lambda path, params: openinfo_transport._json_get(session, path, params)


def _ticker_cache():
    from openinfo_id_cache import IdCache
    return IdCache("otc-tickers")


def push_otc(days_back: int = RECENT_DAYS) -> int:
    """Bank today's screener and the last ``days_back`` days rebuilt from trades."""
    log = collectors_financials_settings.log
    cache = _ticker_cache()
    result = otc.collect(_reader(), today=datetime.now(TASHKENT).date(), days_back=days_back, cache=cache)
    cache.save()
    rows, skipped = result["rows"], result["skipped"]
    if skipped:
        log.warning("OTC: not banked (incomplete reads): %s", ", ".join(skipped))
    if not rows:
        log.info("OTC: no sessions to push")
        return 0
    status = collectors_financials_delivery._post("/api/admin/otc", {"rows": rows})
    if not status:
        newest = max(r["trade_date"] for r in rows)
        log.info("OTC: pushed %d sessions, newest %s", len(rows), newest)
        collectors_financials_delivery._stamp_step("otc", newest)
    return status


def backfill_otc(start: date, end: date | None = None) -> int:
    """One-off: bank every OTC day in [start, end] rebuilt from the trade feed.

    Idempotent — sessions upsert on (isin, day) and never replace the screener's
    figures. Days that cannot be read completely are skipped and listed; run it
    again to retry them.
    """
    log = collectors_financials_settings.log
    end = end or datetime.now(TASHKENT).date() - timedelta(days=1)
    cache = _ticker_cache()
    batch: list[dict] = []
    failures = 0

    def flush() -> None:
        nonlocal batch, failures
        if batch:
            if collectors_financials_delivery._post("/api/admin/otc", {"rows": batch}):
                failures += 1
            batch = []
            cache.save()

    days = {"n": 0}

    def on_day(day: date, rows: list[dict]) -> None:
        batch.extend(rows)
        days["n"] += 1
        log.info("OTC backfill %s: %d securities", day, len(rows))
        if days["n"] % BACKFILL_BATCH_DAYS == 0:
            flush()

    skipped = otc.backfill(_reader(), start, end, cache=cache, on_day=on_day)
    flush()
    if skipped:
        log.error("OTC backfill: %d days could not be read completely: %s", len(skipped), ", ".join(skipped))
    log.info("OTC backfill %s..%s: %d trading days banked", start, end, days["n"])
    return 1 if failures or skipped else 0
