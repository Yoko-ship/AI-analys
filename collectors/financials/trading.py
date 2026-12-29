"""Financials trading operations with explicit dependencies."""
from __future__ import annotations

import collectors.financials.delivery as collectors_financials_delivery
import collectors.financials.history as collectors_financials_history
import collectors.financials.market as collectors_financials_market
import collectors.financials.retry as collectors_financials_retry
import collectors.financials.settings as collectors_financials_settings
import json
import os
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Callable, Iterator, Sequence

import openinfo_http
import requests
import trade_stats as ts
import uzse_access
from collectors.openinfo import market_fallback as archive_market
from collection_ops.model import receipt

try:  # the server and macOS; elsewhere one process at a time keeps the record
    import fcntl
except ImportError:  # pragma: no cover
    fcntl = None

# --session-date / MARKET_SESSION_DATE: publish this finished openinfo session
# (YYYY-MM-DD) instead of the newest one.
SESSION_DATE: str | None = os.getenv("MARKET_SESSION_DATE") or None

_clock = time.monotonic


def _now() -> datetime:
    return datetime.now(timezone(timedelta(hours=5)))


# One post's minute bars; the site takes at most 20 000.
MINUTE_BATCH = 5000


def _post_minutes(bars: list[dict], source: str,
                  landed: Callable[[list[dict]], None] = lambda batch: None) -> int:
    """Send one-minute bars in batches; ``landed`` is told of each the site took."""
    for start in range(0, len(bars), MINUTE_BATCH):
        batch = bars[start:start + MINUTE_BATCH]
        status = collectors_financials_delivery._post(
            "/api/admin/quotes", {"minute_bars": [{**bar, "source": source} for bar in batch]})
        if status:
            collectors_financials_settings.log.error("minute bars: push of %d from %s failed", len(batch), source)
            return status
        landed(batch)
    if bars:
        collectors_financials_settings.log.info("minute bars: %d from %s pushed", len(bars), source)
    return 0


def _published_session() -> tuple[str | None, str | None]:
    """(session prod's board holds, newest session it holds OFFICIALLY).

    The first is set when BOTH its steps landed it; the second is the newest
    session published from openinfo's daily conclusions rather than provisionally
    from the executions. Read from the deployment's own step stamps
    (/api/coverage), not from openinfo. None when unreadable — nothing is skipped.
    """
    from collectors.api import get as collector_get

    base = os.getenv("FINANCIALS_PUSH_URL", collectors_financials_settings.DEFAULT_URL).rstrip("/")
    try:
        steps = (collector_get(f"{base}/api/coverage", timeout=30).json()
                 .get("collector", {}).get("steps", {}))
    except Exception:  # noqa: BLE001 — unknown means "publish"
        collectors_financials_settings.log.warning("published session unknown; running in full", exc_info=True)
        return None, None
    stats = str((steps.get("trade_stats") or {}).get("last_day") or "")
    quotes = str((steps.get("quotes") or {}).get("last_day") or "")
    held = stats if len(stats) == 8 and stats.isdigit() and stats == quotes else None
    # Before provisional sessions existed every published one was official, and
    # such a deployment carries no official_quotes stamp at all.
    official = str((steps.get("official_quotes") or {}).get("last_day") or "") or held
    return held, official


def _session_to_publish() -> str:
    """"published", "not yet" or "go" — decided in one or two openinfo requests.

    A run with nothing to do re-read the whole session and every security's
    quote (~80-320 requests) only to stop or to push the same numbers again:
    01.10's 16:10 run re-pushed an unchanged 30.09. So first ask openinfo for
    its newest session. openinfo posts a day's conclusions only overnight, but
    its executions are whole at the close, so a finished session is published
    provisionally from them (16:10) and again officially once the conclusions
    are there (the next morning). Hence:

      * prod holds it officially, or provisionally with no conclusions yet to
        replace it: stop ("published");
      * no conclusions and the session is still trading: stop ("not yet");
      * otherwise "go". Any doubt: "go".
    """
    published, official = _published_session()
    try:
        newest = archive_market.latest_session()
        posted = archive_market.conclusions_posted(newest)
        if newest == published and (official == newest or not posted):
            receipt("openinfo/session", ok=True, unchanged=True,
                    reason=f"Session {newest} is already published" +
                    (" officially." if official == newest else "; official conclusions are not posted yet."))
            collectors_financials_settings.log.info(
                "session %s is already published%s — nothing to do", newest,
                "" if official == newest else " (provisionally; conclusions not posted yet)")
            return "published"
        if not posted and not archive_market._session_finished(
                f"{newest[:4]}-{newest[4:6]}-{newest[6:]}"):
            receipt("openinfo/session", ok=False,
                    reason=f"Session {newest} is still trading; publication is deferred.")
            collectors_financials_settings.log.error(
                "session %s is still trading — nothing published", newest)
            return "not yet"
    except Exception:  # noqa: BLE001
        collectors_financials_settings.log.warning("openinfo's newest session unknown; running in full",
                                                   exc_info=True)
    return "go"


def push_trade_stats() -> int:
    """Fetch the latest-day per-trade stats and push to prod.

    From uzse.uz when it is switched on, else straight from openinfo's archive.
    openinfo gets ONE attempt: when its session is not there yet it is hours
    behind, not minutes, and re-walking it every five minutes only multiplies
    the requests — the next scheduled run is the retry.
    """
    started = _now()
    exchange = uzse_access.enabled() and not SESSION_DATE
    if not exchange and not SESSION_DATE:
        ready = _session_to_publish()
        if ready == "published":
            return collectors_financials_market.audit_board()
        if ready == "not yet":
            return 1
    attempts = collectors_financials_retry.RETRY_ATTEMPTS if exchange else 1
    for attempt in range(1, attempts + 1):
        if exchange:
            collectors_financials_settings.log.info("fetching UZSE trade stats (latest day) ...")
            data = ts.fetch_trade_stats()
        else:
            data = {}
        if not (data.get("reachable") and data.get("complete")):
            if exchange:
                collectors_financials_settings.log.warning("UZSE unavailable/incomplete; trying OpenInfo")
            data = archive_market.fetch_latest_trade_stats(min_day=data.get("trade_date"),
                                                           session_day=SESSION_DATE)
        stats = data.get("stats") or {}
        rows = list(stats.values())
        collectors_financials_settings.log.info("trade stats: %d securities for %s", len(rows), data.get("trade_date"))
        last_trades = data.get("last_trades") or []
        if data.get("reachable") and (data.get("complete") or
                                      (data.get("partial") and (rows or data.get("quotes") or last_trades))):
            break
        # A short read is a session with real ISINs and understated turnover, and
        # the board cannot tell it from a quiet day — so it is retried, not
        # published, exactly like a feed that never answered.
        why = ("the trade feed did not answer" if not data.get("reachable")
               else f"the trade feed stopped mid-session with {len(rows)} securities")
        if attempt >= attempts or not collectors_financials_retry._wait_and_retry(attempt, why):
            collectors_financials_settings.log.error("%s — giving up after %d attempts", why, attempt)
            return 1
    withheld = {r["isin"] for r in data.get("validation", {}).get("withheld", [])}
    # A validated official quote may publish even when this security's
    # execution-derived figures cannot. Without that day's official quote,
    # keep withholding it: older quotes are not a provisional replacement.
    official_quoted = {q["isin"] for q in data.get("quotes") or []
                       if not q.get("provisional") and q.get("trade_date") == data.get("trade_date")}
    excluded_quotes = withheld - official_quoted
    if not rows and not data.get("quotes") and not last_trades:
        # The feed is a two-day window, so a Monday-morning run reads Sat+Sun and
        # the exchange truthfully answers "nothing traded". Nothing to push and
        # nothing wrong: the stored session stays the newest one there is, and the
        # audit below still asserts it is coherent.
        collectors_financials_settings.log.info("the exchange published no session in the feed's window — "
                 "keeping the stored session")
        return collectors_financials_market.audit_board()
    # Board rows whose security did not trade today otherwise show dashes in
    # the qty/avg-price/avg-trade/largest columns forever, even though their
    # price/OHLC columns already display the LAST trading day. Backfill that
    # same day's stats from openinfo's trade-results archive so the whole row
    # is coherently "as of the last trade date".
    try:
        board_rows = collectors_financials_market.board_securities()
        targets = []
        seen: set[str] = set()
        no_date: list[str] = []
        for r in board_rows:
            isin = str(r.get("isin") or "").strip().upper()
            if not isin or isin in stats or isin in seen or isin in withheld:
                continue
            seen.add(isin)
            day = str(r.get("last_trade_date") or "").strip()
            if day:
                targets.append((isin, day))
            else:
                no_date.append(isin)
        # The live feed reports last_trade_date=null for some securities that
        # DID trade (e.g. FRAZP, UZML) — recover the day from the conclusions
        # archive; securities with genuinely no history are skipped.
        if no_date:
            import listings_collector as lc
            from collectors.openinfo.transport import _make_session
            session = _make_session()
            for isin in no_date:
                last = lc._last_conclusion(session, isin)
                day = str((last or {}).get("date") or "").strip()
                if day:
                    targets.append((isin, day))
        if targets:
            collectors_financials_settings.log.info("backfilling last-day stats for %d untraded securities ...", len(targets))
            back = ts.backfill_last_day_stats(targets)
            collectors_financials_settings.log.info("backfilled %d securities", len(back))
            rows.extend(back)
    except Exception:
        collectors_financials_settings.log.exception("last-day stats backfill failed (pushing today's only)")
    status = (collectors_financials_delivery._post("/api/admin/trade-stats", {
        "trade_date": data.get("trade_date"), "rows": rows}) if rows else 0)
    if status == 0 and not data.get("partial"):
        collectors_financials_delivery._stamp_step("trade_stats", str(data.get("trade_date") or ""))
    # Hourly bars for the 1Д/1Н chart, rolled up from the SAME walked executions
    # (negotiated T1 deals already excluded by trade_stats.hourly_bars). Failure
    # is logged, not fatal: the day statistics are what this step exists for.
    bars = data.get("intraday") or []
    if bars:
        try:
            if collectors_financials_delivery._post("/api/admin/quotes", {"rows": [], "history": [], "intraday": bars}):
                collectors_financials_settings.log.error("intraday bars push failed (%d bars)", len(bars))
            else:
                collectors_financials_settings.log.info("intraday: %d hourly bars pushed for %s", len(bars), data.get("trade_date"))
        except Exception:
            collectors_financials_settings.log.exception("intraday bars push failed")
    if not collectors_financials_market.SKIP_QUOTES:
        if last_trades:
            status = collectors_financials_delivery._post("/api/admin/quotes", {"last_trades": last_trades}) or status
        try:
            if data.get("source") == "openinfo":
                status = collectors_financials_market.push_quotes(
                    stats, source="openinfo", archive_quotes=data.get("quotes"),
                    **({"exclude_isins": excluded_quotes} if excluded_quotes else {})) or status
            else:
                status = collectors_financials_market.push_quotes(stats) or status
        except Exception:
            collectors_financials_settings.log.exception("quotes step failed")
            status = status or 1
    minutes = data.get("minutes") or []
    if minutes:
        openinfo = data.get("source") == "openinfo"
        try:
            sent = _post_minutes(minutes, "openinfo.uz" if openinfo else "uzse.uz") == 0
            # openinfo holds the whole session at the close, uzse.uz only by the evening.
            if sent and data.get("complete") and (openinfo or started.hour >= FILL_FROM_HOUR):
                _settle(str(data.get("trade_date")))
        except Exception:
            collectors_financials_settings.log.exception("minute bars push failed")
    if status == 0 and data.get("source") == "openinfo":
        validation = data.get("validation") or {"trade_date": data.get("trade_date"), "partial": False, "withheld": []}
        status = collectors_financials_delivery._post("/api/admin/facts", {"rows": [{
            "entity_id": "_collector", "dataset": "meta", "field": "market_validation",
            "period": "", "value": json.dumps(validation), "source": "collector"}]}) or status
    if status == 0 and not data.get("partial") and not data.get("provisional") and not collectors_financials_market.SKIP_QUOTES:
        # The session now stands on the exchange's own daily figures; a
        # provisional one (from the executions) is published again over itself.
        collectors_financials_delivery._stamp_step("official_quotes", str(data.get("trade_date") or ""))
    if withheld:
        tickers = sorted(r.get("ticker") or r["isin"] for r in data["validation"]["withheld"])
        receipt("openinfo/executions", ok=False,
                reason=f"Execution statistics withheld for {len(tickers)} securities: {', '.join(tickers)}.")
    return status


# From this many shares on, the strip failing half of those that traded is a
# broken strip and not a few odd entries (21.12.2026: it stated 68 of 68).
STRIP_MISSES = 3


def push_uzse_live_prints() -> int:
    """Move the board during the session: uzse.uz's ticker strip, openinfo's
    screener for what the strip leaves out, then uzse.uz's deals.

    Each share that traded today gets its last price as a last print, with the
    shares and сумы traded so far (see uzse_live and _add_session). With
    uzse.uz switched off there is nothing to read and nothing is wrong. A strip
    that cannot be read fails the run, and one that fails half the traded shares
    leaves a failed receipt, so the collection monitor shows it although
    openinfo's prices went out. The deals follow once the prices are out.
    """
    import uzse_live

    log = collectors_financials_settings.log
    if not uzse_access.enabled():
        log.info("live board: uzse.uz is switched off — nothing read")
        return 0
    prints: list[dict] = []
    refused: list[dict] = []
    failed = 0
    try:
        prints, refused = uzse_live.fetch_live_prints()
    except (requests.RequestException, uzse_live.StripMissing) as exc:
        log.error("live board: uzse.uz ticker strip unreadable: %s", exc)
        receipt("uzse/ticker-strip", ok=False, reason=f"uzse.uz ticker strip unreadable: {type(exc).__name__}")
        failed = 1
    stated = len(prints)
    _add_session(prints, uzse_live._now())
    if not failed:
        _report_strip(stated, prints, refused)
    if not prints:
        if failed or refused:
            log.error("live board: no price could be read")
            return 1
        log.info("live board: nothing traded today yet")
        return 0
    status = collectors_financials_delivery._post("/api/admin/quotes", {"last_trades": prints})
    if status:
        log.error("live board: push of %d last prints failed", len(prints))
        return status
    log.info("live board: %d last prints pushed, %d of them from openinfo", len(prints), len(prints) - stated)
    # The header's quote time and /api/coverage read this: prices were read now.
    collectors_financials_delivery._stamp_step("live_prints", prints[0]["traded_at"][:10].replace("-", ""))
    _push_uzse_deals()
    return failed


def _report_strip(stated: int, prints: list[dict], refused: list[dict]) -> None:
    """Leave a failed receipt when the strip priced too few of the shares that traded."""
    missed = {p["isin"] for p in prints[stated:]} | {r["isin"] for r in refused}
    if len(missed) < STRIP_MISSES or 2 * len(missed) < stated + len(missed):
        return
    receipt("uzse/ticker-strip", ok=False,
            counts={"stated": stated, "missed": len(missed), "refused": len(refused)},
            reason=f"uzse.uz ticker strip gave no usable price for {len(missed)} of {stated + len(missed)} "
                   f"shares traded today ({len(refused)} refused); openinfo priced {len(prints) - stated}.")


def _push_uzse_deals() -> None:
    """The average and largest deal of the session so far and its new minute bars,
    both from one read of uzse.uz's trade feed.

    Never fails the run: the prices are out already, and openinfo's hourly read
    (push_live_bars) fills whatever this one could not.
    """
    import uzse_deals
    import uzse_live

    log = collectors_financials_settings.log
    try:
        read = uzse_deals.read_session(uzse_live._now())
    except Exception:  # noqa: BLE001 — the prices do not depend on it
        log.exception("live board: uzse.uz trades step failed")
        return
    deals = read["deals"]
    try:
        if not deals:
            pass
        elif collectors_financials_delivery._post("/api/admin/quotes", {"session_deals": deals}):
            log.error("live board: push of the deals of %d securities failed", len(deals))
        else:
            log.info("live board: deals of %d securities pushed", len(deals))
    except Exception:  # noqa: BLE001 — nor do the minute bars
        log.exception("live board: uzse.uz deals step failed")
    try:
        _post_minutes(uzse_deals.unsent_minutes(read["minutes"]), uzse_deals.SOURCE, uzse_deals.minutes_landed)
    except Exception:  # noqa: BLE001 — what did not land is sent again by the next run
        log.exception("live board: minute bars step failed")


def _add_session(prints: list[dict], now: datetime) -> None:
    """Complete the strip's prints from openinfo's screener, in place.

    The strip states prices only. The screener keeps the day's running totals
    and each security's last trade, so one more request (to openinfo, not
    uzse.uz) fills the board's turnover and quantity, and prices the shares that
    traded today but have no usable strip entry. A price the strip agrees on
    stays. Without openinfo the strip's prices still go out: a turnover that
    waits is better than prices that wait for it.
    """
    log = collectors_financials_settings.log
    now = now.astimezone(archive_market.TASHKENT)
    markets = tuple(sorted({"STK", *(p["market"] for p in prints)}))
    try:
        session = archive_market.session_so_far(now.date().isoformat(), markets)
    except Exception as exc:  # noqa: BLE001 — the strip's prices do not depend on it
        log.warning("live board: openinfo session totals unreadable: %s", exc)
        return
    known = {p["isin"] for p in prints}
    added = []
    for isin, found in session.items():
        trade = found.get("last_trade")
        if isin in known or not trade:
            continue
        # The trade's own time, so an older trade never replaces a newer print;
        # one dated ahead of the clock must not outrank every later read.
        if datetime.fromisoformat(trade["traded_at"]) > now:
            trade = {**trade, "traded_at": now.isoformat()}
        added.append(trade)
    prints.extend(added)
    if added:
        log.warning("live board: %d shares without a usable strip price, priced from openinfo: %s",
                    len(added), ", ".join(sorted(t["ticker"] for t in added)))
    for item in prints:
        item.update(session.get(item["isin"], {}).get("totals", {}))
    missing = [p["ticker"] for p in prints if "turnover" not in p]
    if missing:
        log.warning("live board: no session totals for %s", ", ".join(missing))


def push_live_bars() -> int:
    """Refresh the chart's hourly and minute bars from today's session so far.

    The same executions back up the board's average and largest deal when
    uzse.uz's own feed is late or down (_push_uzse_deals). They ride with the bars, not as day statistics:
    those would make a session still trading look closed to the home page and
    to ``_published_session``. The hourly timer publishes bars during trading. The 16:10 collector
    publishes provisional daily statistics after the close. A later run
    replaces them when OpenInfo posts its conclusions.
    """
    live = archive_market.fetch_live_session()
    if live is None:
        return 1
    bars, deals = live["bars"], live["deals"]
    if not bars:
        collectors_financials_settings.log.info("live bars: nothing traded today yet")
        return 0
    status = collectors_financials_delivery._post("/api/admin/quotes",
                                                  {"rows": [], "history": [], "intraday": bars,
                                                   "session_deals": deals})
    if status:
        collectors_financials_settings.log.error("live bars: push of %d hourly bars failed", len(bars))
    else:
        collectors_financials_settings.log.info("live bars: %d hourly bars for %s pushed, deals of %d securities",
                                                len(bars), bars[0]["date"], len(deals))
    return _post_minutes(live["minutes"], "openinfo.uz") or status


# ── The minute chart's past sessions ─────────────────────────────────────────
# A past session is 60-217 pages of uzse.uz's feed at 25 a minute. Two a run, in
# the two evening runs only, inside the 60 minutes the service has.
FILL_FROM_HOUR = 21
FILL_SESSIONS = 2
FILL_SECONDS = 20 * 60
FILL_AFTER_AT_MOST = 30 * 60
# A new session is started only with the time a busy one takes (217 pages).
FILL_ONE_SESSION = 9 * 60
# A day neither source returns is not asked for every night for ever.
FILL_TRIES = 5
# Until uzse.uz's turn comes, a recent session is borrowed from openinfo.uz, after
# every run and by the web app between them (server/market/minute_history.py).
# A session is 30-150 pages there, three a second at most.
BORROW_SESSIONS = 6
BORROW_SECONDS = 15 * 60
BORROW_START_BY = 45 * 60


def _history_path():
    return uzse_access._state_dir() / "minute-history.json"


@contextmanager
def _file_lock(name: str, *, wait: bool = True) -> Iterator[bool]:
    """Hold ``name`` beside the record, against other processes and threads alike.

    The collector and the web app (server/market/minute_history.py) both load
    sessions. Yields False when ``wait`` is off and somebody else holds it.
    """
    if fcntl is None:  # pragma: no cover
        yield True
        return
    path = _history_path().with_name(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8") as fh:      # closing it lets the lock go
        try:
            fcntl.flock(fh, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        except BlockingIOError:
            yield False
            return
        yield True


def _record_lock():
    """For reading the record, changing it and writing it back as one step."""
    return _file_lock("minute-history.lock")


def _read_record() -> dict:
    """The days settled (``done``) and how often each other one was ``tries``-d in
    vain; the same two for the days borrowed from openinfo.uz (``borrowed``,
    ``borrow_tries``), which uzse.uz has still to be asked for. ``withheld`` is, of
    the days that are in, the securities openinfo.uz could not give whole and how
    often each was asked for: day -> {ISIN: times}. ``counted`` are the days read
    since a minute states its number of trades. ``doubled``, always empty, marks a
    record written since a list served twice can be read.

    Deleting the file costs reading the kept sessions again.
    """
    try:
        state = json.loads(_history_path().read_text(encoding="utf-8"))
        # A record written before days were borrowed has the first two only.
        record = {"done": set(state["done"]), "borrowed": set(state.get("borrowed", [])),
                  "counted": set(state.get("counted", [])),
                  "doubled": set(),
                  # Before that such a security used up its tries: it gets them back once.
                  "withheld": {str(day): {str(isin): int(n) if "doubled" in state else 0 for isin, n in found.items()}
                               for day, found in state.get("withheld", {}).items()}}
        for key, found in (("tries", state["tries"]), ("borrow_tries", state.get("borrow_tries", {}))):
            # Before single securities were withheld, one bad record used up a
            # day's tries for the whole market: such a day is asked for again.
            record[key] = {str(day): int(n) for day, n in found.items()
                           if "withheld" in state or int(n) < FILL_TRIES}
        return record
    except FileNotFoundError:
        pass
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        collectors_financials_settings.log.warning("minute history: the record is unreadable, starting it again: %s", exc)
    return {"done": set(), "tries": {}, "borrowed": set(), "borrow_tries": {}, "withheld": {}, "counted": set(),
            "doubled": set()}


def _history_state() -> tuple[set[str], dict[str, int]]:
    """(days the site holds whole, how often each other day was tried in vain)."""
    record = _read_record()
    return record["done"], record["tries"]


def _remember(day: str, *, done: bool, borrowed: bool = False, withheld: Sequence[str] = ()) -> None:
    """Record how reading ``day`` went; ``withheld`` are the ISINs it is in without."""
    with _record_lock():
        record = _read_record()
        held, tries = ((record["borrowed"], record["borrow_tries"]) if borrowed
                       else (record["done"], record["tries"]))
        if done:
            held.add(day)
            tries.pop(day, None)
            record["counted"].add(day)
            _set_withheld(record, day, withheld)
        elif day not in held or day not in record["counted"]:
            tries[day] = tries.get(day, 0) + 1
        if day in record["done"]:                # settled: nothing is left to borrow
            record["borrowed"].discard(day)
            if day in record["counted"]:
                record["borrow_tries"].pop(day, None)
        _write_record(record)


def _set_withheld(record: dict, day: str, isins: Sequence[str]) -> None:
    asked = record["withheld"].pop(day, {})
    if not isins:
        return
    counted = record["withheld"][day] = {isin: asked.get(isin, 0) + 1 for isin in sorted(isins)}
    log = collectors_financials_settings.log
    log.warning("minute history: %s is in without %s", day, ", ".join(counted))
    if spent := [isin for isin, n in counted.items() if n == FILL_TRIES]:
        log.warning("minute history: %s of %s given up on after %d reads of openinfo.uz",
                    ", ".join(spent), day, FILL_TRIES)


def _write_record(record: dict) -> None:
    oldest = (_now().date() - timedelta(days=400)).strftime("%Y%m%d")
    path = _history_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_text(json.dumps({
            key: {d: n for d, n in sorted(days.items()) if d > oldest} if isinstance(days, dict)
            else sorted(d for d in days if d > oldest) for key, days in record.items()}), encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _settle(day: str, withheld: Sequence[str] = ()) -> None:
    _remember(day, done=True, withheld=withheld)


def _days_to_fill(now: datetime) -> list[str]:
    """Kept days not in yet: the least tried first, the newest of those first."""
    return _missing_days(now, *_history_state())


def _kept_days(now: datetime) -> list[str]:
    """The past days the chart keeps, newest first, Sundays left out."""
    from catalogue.market_store import INTRADAY_KEEP_DAYS

    days = [now.date() - timedelta(days=back) for back in range(1, INTRADAY_KEEP_DAYS)]
    return [day.strftime("%Y%m%d") for day in days if day.weekday() != 6]


def _withheld_to_retry(now: datetime, withheld: dict[str, dict[str, int]]) -> list[tuple[str, list[str]]]:
    """(day, ISINs) still worth asking openinfo.uz for: the least tried first, then the newest."""
    left = {day: {isin: n for isin, n in withheld.get(day, {}).items() if n < FILL_TRIES} for day in _kept_days(now)}
    return [(day, list(isins)) for day, isins in sorted(
        ((day, isins) for day, isins in left.items() if isins), key=lambda item: min(item[1].values()))]


def _missing_days(now: datetime, held: set[str], tries: dict[str, int]) -> list[str]:
    return sorted((day for day in _kept_days(now) if day not in held and tries.get(day, 0) < FILL_TRIES),
                  key=lambda day: tries.get(day, 0))


def _past_session(day: str, expired: Callable[[], bool] = lambda: False) -> dict | None:
    """One past session's ``bars``, ``minutes``, ``source`` and the ISINs it is
    ``withheld`` for; None if not read whole.

    uzse.uz first. openinfo.uz stands in for a day uzse.uz did not return, and
    for one it left empty: a date filter that stopped working looks the same as
    a day off, so an empty day is one both sources call empty.
    """
    if uzse_access.enabled():
        trades = ts.fetch_day_trades(day, expired=expired)
        if trades:
            return {"bars": ts.hourly_bars(trades), "minutes": ts.minute_bars(trades), "source": "uzse.uz",
                    "withheld": []}
        if expired():
            return None
        collectors_financials_settings.log.warning(
            "past session %s: uzse.uz %s, asking openinfo.uz", day,
            "could not be read whole" if trades is None else "returned no trades")
    read = archive_market.fetch_session_bars(f"{day[:4]}-{day[4:6]}-{day[6:]}")
    return read and {**read, "source": "openinfo.uz"}


def fill_minute_history(started: datetime, begun: float) -> None:
    """Read back sessions the minute chart lacks, after an evening run.

    ``started`` / ``begun`` are that run's wall clock and ``_clock``. Waits for
    21:00, when uzse.uz has published the day and nobody is reading it live,
    and for a run that left the service time to spare.
    """
    log = collectors_financials_settings.log
    fill_start = _clock()
    if SESSION_DATE or started.hour < FILL_FROM_HOUR or fill_start - begun > FILL_AFTER_AT_MOST:
        return

    def expired() -> bool:
        return _clock() - fill_start >= FILL_SECONDS

    filled = 0
    for day in _days_to_fill(started):
        if filled >= FILL_SESSIONS or _clock() - fill_start > FILL_SECONDS - FILL_ONE_SESSION:
            break
        read = _past_session(day, expired)
        if read is None:
            log.warning("minute history: %s could not be read whole, left for another night", day)
            if not openinfo_http.paused_until():      # else openinfo.uz was not really asked
                _remember(day, done=False)
            continue
        if _post_minutes(read["minutes"], read["source"]):
            break                        # the site did not take it: ask again next run
        _settle(day, read["withheld"])
        filled += bool(read["minutes"])
        log.info("minute history: %s is in, %d bars from %s", day, len(read["minutes"]), read["source"])


def borrow_recent_minutes(started: datetime, begun: float, *,
                          deliver: Callable[[list[dict], str], int] | None = None,
                          halt: Callable[[], bool] = lambda: False) -> int:
    """Put openinfo.uz's minutes in for the newest sessions the chart still lacks.

    uzse.uz fills two sessions a run in the evenings only, so on its own the
    chart would stay almost empty for about two weeks. These days are not
    settled: ``fill_minute_history`` still reads each from uzse.uz, whose bars
    replace the borrowed ones (see bulk_upsert_minute_history). Not one request
    here goes to uzse.uz, and openinfo's own pacing and pause hold as they do
    for every reader. What time and places are left go to the securities a day
    is in without, each asked for alone.

    ``deliver`` stores one read's bars and answers 0 when they are in (by
    default they are posted to the site); ``halt`` ends the pass before its next
    read. Returns how many reads landed, 0 also when another pass is under way.
    """
    if SESSION_DATE:
        return 0
    with _file_lock("minute-history-borrow.lock", wait=False) as free:
        if free:
            return _borrow(started, begun, deliver or _post_minutes, halt)
    collectors_financials_settings.log.info("minute history: another pass is reading openinfo.uz, skipped")
    return 0


def _borrow(started: datetime, begun: float, deliver: Callable[[list[dict], str], int],
            halt: Callable[[], bool]) -> int:
    log = collectors_financials_settings.log
    record = _read_record()
    pass_start, asked, landed = _clock(), 0, 0

    def spent() -> bool:
        now = _clock()
        return bool(asked >= BORROW_SESSIONS or now - pass_start >= BORROW_SECONDS
                    or now - begun >= BORROW_START_BY or openinfo_http.paused_until() or halt())

    # None for a whole day; the days come first, so the market never waits for one security.
    # A day stored before trades were counted is read once more, after those not stored at all.
    held, tries = record["done"] | record["borrowed"], record["borrow_tries"]
    work = [(day, None) for day in [*_missing_days(started, held, tries),
                                    *_missing_days(started, record["counted"] | set(_kept_days(started)) - held, tries)]]
    for day, isins in [*work, *_withheld_to_retry(started, record["withheld"])]:
        if spent():
            break
        read = archive_market.fetch_session_bars(f"{day[:4]}-{day[4:6]}-{day[6:]}", only=isins)
        if openinfo_http.paused_until():
            break                        # refused on the way: that says nothing about the day
        if read is None:
            asked += 1
            log.warning("minute history: %s could not be borrowed from openinfo.uz", day)
            if isins is None:
                _remember(day, done=False, borrowed=True)
            continue
        if deliver(read["minutes"], "openinfo.uz"):
            break                        # the site did not take it: ask again next run
        if isins is None:
            _remember(day, done=True, borrowed=True, withheld=read["withheld"])
        else:
            _retried(day, isins, read["withheld"])
        # a day without trades is one request
        asked += bool(read["minutes"] or read["withheld"])
        landed += isins is None or bool(read["minutes"])
    return landed


def _retried(day: str, asked: Sequence[str], withheld: Sequence[str]) -> None:
    """Record a read of single securities; those not ``asked`` for keep their count."""
    with _record_lock():
        record = _read_record()
        others = {isin: n for isin, n in record["withheld"].get(day, {}).items() if isin not in asked}
        _set_withheld(record, day, withheld)
        if others:
            record["withheld"].setdefault(day, {}).update(others)
        _write_record(record)


def backfill_intraday(days: int = 30) -> int:
    """One-off: bank hourly and minute bars for the last ``days`` calendar days.

    The exchange's trade feed honours begin/end months back when date-filtered
    (the two-day window is only what the unfiltered view shows), so the hourly
    series does not have to start the day the collector first ran. Idempotent:
    every bar upserts on (isin, day, hour), and a day that cannot be walked
    COMPLETELY is skipped rather than pushed short — understated volumes over
    correct ones would be the worse outcome. The same goes for one security of a
    day; the runs after this one ask for it again.
    """
    log = collectors_financials_settings.log
    today = _now().date()
    status = total = 0
    for offset in range(days, -1, -1):
        when = today - timedelta(days=offset)
        if when.weekday() == 6:
            continue                     # known to be empty without asking
        day = when.strftime("%Y%m%d")
        read = _past_session(day)
        if read is None:
            log.error("intraday backfill: %s could not be read completely — skipped", day)
            status = 1
            continue
        bars, minutes = read["bars"], read["minutes"]
        log.info("intraday backfill %s: %d hourly and %d minute bars from %s",
                 day, len(bars), len(minutes), read["source"])
        failed = bars and collectors_financials_delivery._post(
            "/api/admin/quotes", {"rows": [], "history": [], "intraday": bars})
        failed = _post_minutes(minutes, read["source"]) or failed
        if failed:
            status = failed
        elif offset:
            _settle(day, read["withheld"])
        if read["withheld"]:
            log.error("intraday backfill: %s pushed without %s", day, ", ".join(read["withheld"]))
            status = status or 1
        total += len(bars)
    log.info("intraday backfill: %d hourly bars pushed across %d days", total, days + 1)
    return status


def backfill_day_stats(days: int = 365) -> int:
    """One-off: bank per-session day STATISTICS for the last ``days`` days.

    The quote history has always carried closes; what it could not carry was the
    rest of a session — how many deals it was made of and the largest of them —
    because ``catalog_trade_stats`` keeps only the latest session and nothing
    banked the others. Without them a period can report a turnover and a percent
    and nothing else, which is exactly what the board did.

    Sourced per SECURITY from openinfo's execution archive, not from the
    exchange's own feed: date-filtered, that feed answers for the whole market at
    fifty records a page — one past session is 217 requests, ~18 minutes, so a
    year of history would take a year of walking. The archive filtered by ISIN
    serves a thousand records a page, and a year of even the busiest line is four
    requests. It is the same execution record, and it is the one that carries
    ``board_id`` for certain, which is what keeps negotiated deals out of a
    session's numbers.

    Aggregated by the same ``trade_stats._aggregate`` the live pass uses, so a
    banked session and a live one are the same numbers computed the same way.
    Idempotent: every session upserts on (isin, day) and NULLs never overwrite,
    so re-running only fills gaps.
    """
    from datetime import date, timedelta

    from collectors.openinfo.transport import _make_session

    end_day = date.today()
    start_day = end_day - timedelta(days=max(1, days))
    codes = sorted(collectors_financials_history._history_universe())
    session = _make_session()
    collectors_financials_settings.log.info("day-stats backfill: %d securities, %s..%s", len(codes), start_day, end_day)
    rows: list[dict] = []
    failed = 0
    for index, isin in enumerate(codes, 1):
        try:
            trades = ts.archive_executions(isin, start_day.isoformat(), end_day.isoformat(),
                                           session=session)
        except Exception:  # noqa: BLE001 — one unreadable code is not the run
            collectors_financials_settings.log.exception("day-stats backfill: %s unreadable", isin)
            failed += 1
            continue
        # Days made only of off-session deals (board T1/NC) are not sessions.
        # Tagged as rebuilt: the store keeps the exchange's own close and turnover
        # where it has them, and these only fill the sessions it does not.
        sessions = [{**r, "source": "executions"} for r in ts.aggregate_by_day(isin, trades)
                    if r.get("trade_count") or r.get("total_qty")]
        rows.extend(sessions)
        if index % 20 == 0:
            collectors_financials_settings.log.info("day-stats backfill: %d/%d codes, %d sessions so far",
                     index, len(codes), len(rows))
        time.sleep(0.25)
    collectors_financials_settings.log.info("day-stats backfill: %d sessions from %d codes (%d unreadable)",
             len(rows), len(codes) - failed, failed)
    if not rows:
        return 1
    # Pushed as quote HISTORY, not as the statistics cache: the cache holds the
    # latest session only and a past day must never replace it.
    # bulk_upsert_quote_history reads total_value/total_qty as the session's
    # turnover and quantity, so the aggregate goes over as it is.
    status = 0
    for start in range(0, len(rows), 5000):
        status = collectors_financials_delivery._post("/api/admin/quotes",
                       {"rows": [], "history": rows[start:start + 5000]}) or status
    return status
