"""Past sessions fill the minute chart, uzse.uz asked first.

The store holds minutes from the day it is released. Older sessions are read back
at night, after the evening run: uzse.uz's trade feed answers for a past date, and
openinfo.uz stands in for a day it cannot return whole. A past session costs
60-217 of the 25 requests a minute uzse.uz allows, and ~30 full walks a day got the
server blocked in September 2026, so what a night may read is limited.

At two sessions a run that takes about two weeks, and on 23.12.2026 a reader was
already asking where the minutes were. So every run also borrows recent sessions
from openinfo.uz; uzse.uz still reads each of them at night and replaces them.
"""
from __future__ import annotations

import json
import time
from datetime import datetime, timedelta, timezone

import pytest

import openinfo_http
import trade_stats as ts
from collectors.financials import delivery, trading
from collectors.openinfo import market_fallback as archive

TASHKENT = timezone(timedelta(hours=5))
EVENING = datetime(2026, 12, 23, 21, 30, tzinfo=TASHKENT)   # a Wednesday
ISIN = "UZ7043200003"


def _trade(day, n=1, **over):
    return {"id": int(day) * 100 + n, "header": f"0910DATS{n:010d}0901009010120{day}100100000G 0000",
            "trade_date": day, "trade_number": n, "issue_code": ISIN, "market_id": "STK", "board_id": "G1",
            "trade_price": "13200", "trade_quantity": 2, "trading_value": "26400", **over}


class Night:
    """One evening: what each source answers, what it cost, what was pushed."""

    def __init__(self, monkeypatch):
        self.time, self.walk_seconds = 0.0, 300.0
        self.uzse, self.openinfo = {}, {}
        self.asked, self.pushed, self.refuse = [], [], False
        self.again, self.mended, self.isins = [], set(), []   # openinfo asked for single securities
        monkeypatch.setenv("UZSE_ENABLED", "1")
        monkeypatch.setattr(trading, "_clock", lambda: self.time)
        monkeypatch.setattr(trading, "SESSION_DATE", None)
        monkeypatch.setattr(ts, "fetch_day_trades", self._day_trades)
        monkeypatch.setattr(archive, "fetch_session_bars", self._session_bars)
        monkeypatch.setattr(delivery, "_post", self._post)
        self.read_seconds, self.paused, self.pause_at = 60.0, False, None
        monkeypatch.setattr(openinfo_http, "paused_until", lambda: time.time() + 60 if self.paused else 0.0)

    def _day_trades(self, day, **_):
        self.asked.append(("uzse.uz", day))
        self.time += self.walk_seconds
        return self.uzse.get(day, [_trade(day)])

    def _session_bars(self, iso, only=None):
        day = iso.replace("-", "")
        if only:
            self.again.append((day, sorted(only)))
            if day == self.pause_at:
                self.paused = True
                return None
            still = [isin for isin in sorted(only) if isin not in self.mended]
            return {"bars": [], "withheld": still, "minutes": ts.minute_bars(
                [_trade(day, issue_code=isin) for isin in only if isin in self.mended])}
        self.asked.append(("openinfo.uz", day))
        self.time += self.read_seconds
        if day == self.pause_at:
            self.paused = True
            return None
        return {"withheld": [], **found} if (found := self.openinfo.get(
            day, {"bars": [], "minutes": ts.minute_bars([_trade(day)])})) else None

    def _post(self, path, body):
        if self.refuse:
            return 1
        self.pushed += [(b["date"], b["source"]) for b in body.get("minute_bars", [])]
        self.isins += [b["isin"] for b in body.get("minute_bars", [])]
        return 0

    def run(self, started=EVENING, took=1000.0):
        self.asked, self.pushed, self.again, self.isins, self.time = [], [], [], [], took
        trading.fill_minute_history(started, 0.0)
        return self.pushed

    def borrow(self, started=EVENING.replace(hour=16, minute=10), took=1000.0):
        self.asked, self.pushed, self.again, self.isins, self.time = [], [], [], [], took
        trading.borrow_recent_minutes(started, 0.0)
        return self.pushed


@pytest.fixture
def night(monkeypatch):
    return Night(monkeypatch)


def test_uzse_is_asked_first_and_two_sessions_a_run(night):
    assert night.run() == [("20261222", "uzse.uz"), ("20261221", "uzse.uz")]
    assert night.asked == [("uzse.uz", "20261222"), ("uzse.uz", "20261221")]
    # What landed is not asked for again; Sunday the 20th never is.
    assert night.run() == [("20261219", "uzse.uz"), ("20261218", "uzse.uz")]


@pytest.mark.parametrize("answer", [None, []])
def test_openinfo_stands_in_for_a_day_uzse_did_not_return(night, answer):
    """An empty answer is no proof of a day without trades: a filter that stopped
    working looks the same."""
    night.uzse["20261222"] = answer
    assert night.run() == [("20261222", "openinfo.uz"), ("20261221", "uzse.uz")]
    assert night.asked[:2] == [("uzse.uz", "20261222"), ("openinfo.uz", "20261222")]


def test_a_day_both_sources_leave_empty_is_settled_and_costs_no_place(night):
    night.uzse["20261222"], night.openinfo["20261222"] = [], {"bars": [], "minutes": []}
    assert [day for day, _ in night.run()] == ["20261221", "20261219"]
    night.run()
    assert ("uzse.uz", "20261222") not in night.asked


def test_a_day_neither_source_returns_is_never_stored_and_never_blocks_the_rest(night):
    night.uzse["20261222"], night.openinfo["20261222"] = None, None
    assert [day for day, _ in night.run()] == ["20261221", "20261219"]
    # It goes to the back of the queue, and is not asked for every night for ever.
    assert [day for day, _ in night.run()] == ["20261218", "20261217"]
    tried = 0
    for _ in range(60):
        night.run()
        tried += ("uzse.uz", "20261222") in night.asked
    assert 1 <= tried < trading.FILL_TRIES
    night.run()
    assert night.asked == []             # everything else is in: a night costs nothing


def test_minutes_the_site_did_not_take_are_asked_for_again(night):
    night.refuse = True
    assert night.run() == [] and night.asked == [("uzse.uz", "20261222")]   # the site is down: stop
    night.refuse = False
    assert ("20261222", "uzse.uz") in night.run()


@pytest.mark.parametrize("started, took", [
    (EVENING.replace(hour=16, minute=10), 60.0),   # uzse.uz is still publishing the day
    (EVENING.replace(hour=9), 60.0),
    (EVENING, 1801.0),                             # the service is stopped at 60 minutes
])
def test_the_history_waits_for_a_quiet_evening(night, started, took):
    assert night.run(started, took) == [] and night.asked == []


def test_a_slow_exchange_gets_no_second_session(night):
    night.walk_seconds = 700.0
    assert night.run() == [("20261222", "uzse.uz")]


def test_a_walk_cut_short_by_the_clock_is_not_a_day(night):
    night.walk_seconds, night.uzse["20261222"] = 1300.0, None
    assert night.run() == [] and night.asked == [("uzse.uz", "20261222")]


def test_the_evening_run_settles_its_own_day(night, monkeypatch):
    """The 21:30 walk has read the whole session: reading it again tomorrow would
    be 60-217 requests for nothing. The 16:10 one has not (uzse.uz is hours late)."""
    from collectors.financials import market
    monkeypatch.setattr(market, "SKIP_QUOTES", True)
    monkeypatch.setattr(market, "board_securities", list)
    monkeypatch.setattr(ts, "fetch_trade_stats", lambda: {
        "reachable": True, "complete": True, "trade_date": "20261223", "stats": {ISIN: {"isin": ISIN}},
        "intraday": [], "minutes": ts.minute_bars([_trade("20261223")])})
    tomorrow = EVENING + timedelta(days=1)
    monkeypatch.setattr(trading, "_now", lambda: EVENING.replace(hour=16, minute=27))
    assert trading.push_trade_stats() == 0
    assert night.pushed == [("20261223", "uzse.uz")]
    assert "20261223" in trading._days_to_fill(tomorrow)
    monkeypatch.setattr(trading, "_now", lambda: EVENING.replace(minute=47))
    assert trading.push_trade_stats() == 0
    assert "20261223" not in trading._days_to_fill(tomorrow)


def test_the_manual_backfill_writes_hours_and_minutes(night, monkeypatch):
    posted = []
    monkeypatch.setattr(trading, "_now", lambda: EVENING)
    monkeypatch.setattr(delivery, "_post", lambda path, body: posted.append(body) or 0)
    night.uzse["20261222"] = None
    assert trading.backfill_intraday(1) == 0
    # The stand-in for the 22nd holds minutes only; the 23rd has both.
    assert [sorted(body) for body in posted] == [["minute_bars"], ["history", "intraday", "rows"], ["minute_bars"]]
    assert [b["source"] for body in posted for b in body.get("minute_bars", [])] == ["openinfo.uz", "uzse.uz"]


# ── Recent sessions borrowed from openinfo.uz ─────────────────────────────────

def _weekdays_back(count, before=EVENING):
    days = (before.date() - timedelta(days=n) for n in range(1, 100))
    return [d.strftime("%Y%m%d") for d in days if d.weekday() != 6][:count]


@pytest.mark.parametrize("hour, minute", [(9, 30), (16, 10), (18, 0), (21, 30), (23, 30)])
def test_every_run_borrows_the_newest_missing_sessions_from_openinfo_alone(night, hour, minute):
    first = _weekdays_back(trading.BORROW_SESSIONS)
    at = EVENING.replace(hour=hour, minute=minute)
    assert night.borrow(at) == [(day, "openinfo.uz") for day in first]
    assert night.asked == [("openinfo.uz", day) for day in first]          # nothing for uzse.uz to answer
    both = _weekdays_back(2 * trading.BORROW_SESSIONS)
    assert [day for day, _ in night.borrow(at)] == both[len(first):]        # goes on, repeats nothing


def test_the_kept_window_is_in_within_a_few_runs_and_then_costs_nothing(night):
    runs = 0
    while night.borrow():
        runs += 1
    assert runs <= 9 and night.asked == []          # five runs a day: under two days, not two weeks
    assert len(trading._days_to_fill(EVENING)) > 45


def test_a_borrowed_day_is_still_read_from_uzse_at_night_and_a_settled_one_is_not_borrowed(night):
    night.borrow()
    assert night.run() == [("20261222", "uzse.uz"), ("20261221", "uzse.uz")]
    assert ("openinfo.uz", "20261222") not in night.asked
    trading._history_path().unlink()
    trading._settle("20261222")
    assert "20261222" not in [day for day, _ in night.borrow()]


def test_a_day_openinfo_cannot_read_goes_last_and_leaves_uzse_its_tries(night):
    night.openinfo["20261222"] = None
    pushed = [day for day, _ in night.borrow()]
    # It costs a place in the run: a site that answers nothing is not asked for 50 days.
    assert pushed == _weekdays_back(trading.BORROW_SESSIONS)[1:]
    night.borrow()
    assert ("openinfo.uz", "20261222") not in night.asked
    asked = 1
    for _ in range(40):
        night.borrow()
        asked += ("openinfo.uz", "20261222") in night.asked
    assert asked == trading.FILL_TRIES
    assert trading._history_state()[1] == {}
    assert night.run()[0] == ("20261222", "uzse.uz")


def test_a_day_without_trades_costs_no_place(night):
    night.openinfo["20261222"] = {"bars": [], "minutes": []}
    assert [day for day, _ in night.borrow()] == _weekdays_back(trading.BORROW_SESSIONS + 1)[1:]
    night.borrow()
    assert ("openinfo.uz", "20261222") not in night.asked
    assert "20261222" in trading._days_to_fill(EVENING)      # uzse.uz has not been asked


def test_a_pause_stops_the_run_and_counts_against_no_day(night):
    night.paused = True
    assert night.borrow() == [] and night.asked == []
    night.paused, night.pause_at = False, "20261221"          # refused in the middle of a day
    assert night.borrow() == [("20261222", "openinfo.uz")]
    assert night.asked[-1] == ("openinfo.uz", "20261221")
    night.paused, night.pause_at = False, None
    assert night.borrow()[0] == ("20261221", "openinfo.uz")


def test_borrowed_minutes_the_site_did_not_take_are_asked_for_again(night):
    night.refuse = True
    assert night.borrow() == [] and night.asked == [("openinfo.uz", "20261222")]
    night.refuse = False
    assert night.borrow()[0] == ("20261222", "openinfo.uz")


def test_no_session_is_started_that_the_service_has_no_time_for(night, monkeypatch):
    assert night.borrow(took=trading.BORROW_START_BY + 1.0) == [] and night.asked == []
    night.read_seconds = 400.0                                # a slow site: 15 minutes, not six days
    assert len(night.borrow(took=60.0)) == 3
    assert len(night.borrow(took=trading.BORROW_START_BY - 100.0)) == 1
    monkeypatch.setattr(trading, "SESSION_DATE", "2026-12-01")
    assert night.borrow() == [] and night.asked == []


def test_the_record_written_before_borrowing_keeps_its_days(night):
    path = trading._history_path()
    path.write_text(json.dumps({"done": ["20261222"], "tries": {"20261221": 2}}), encoding="utf-8")
    assert "20261222" not in [day for day, _ in night.borrow()]
    assert trading._history_state() == ({"20261222"}, {"20261221": 2})
    borrowed = set(json.loads(path.read_text(encoding="utf-8"))["borrowed"])
    trading._settle("20261219")                               # what the night writes keeps the borrowed days
    assert set(json.loads(path.read_text(encoding="utf-8"))["borrowed"]) == borrowed - {"20261219"}


# ── A day read whole but for some securities ──────────────────────────────────
BECMP, SQBNP = "UZ701204K014", "UZ701095K018"


def _but_for(day, *withheld):
    return {"bars": [], "minutes": ts.minute_bars([_trade(day)]), "withheld": list(withheld)}


def _withheld():
    return trading._read_record()["withheld"]


def _fill_the_window(night):
    while night.borrow():
        pass


@pytest.mark.parametrize("step", ["borrow", "run"])
def test_a_withheld_security_costs_the_day_nothing_and_is_asked_for_alone(night, step):
    """09.10.2026: one BECMP row too many, and no issuer had that day."""
    night.uzse["20261222"], night.openinfo["20261222"] = None, _but_for("20261222", BECMP, SQBNP)
    assert ("20261222", "openinfo.uz") in getattr(night, step)()
    assert night.again == []                       # not twice in one run
    assert _withheld() == {"20261222": {BECMP: 1, SQBNP: 1}}
    night.uzse["20261222"] = [_trade("20261222")]
    _fill_the_window(night)
    night.mended = {SQBNP}
    trading._remember("20261222", done=step == "run", borrowed=step == "borrow", withheld=[BECMP, SQBNP])
    night.borrow()
    assert ("openinfo.uz", "20261222") not in night.asked        # the day is not read in full again
    assert night.again == [("20261222", sorted([BECMP, SQBNP]))] and night.isins == [SQBNP]
    assert list(_withheld()["20261222"]) == [BECMP]


def test_a_security_is_given_up_on_after_its_tries_and_named(night, caplog):
    night.openinfo["20261222"] = _but_for("20261222", BECMP)
    asked = 0
    for _ in range(30):
        night.borrow()
        asked += len(night.again)
    assert asked == trading.FILL_TRIES - 1                        # the first was the day itself
    assert [r for r in caplog.records if BECMP in r.getMessage() and "given up" in r.getMessage()]
    assert night.asked == night.again == []


def test_the_whole_day_from_uzse_settles_the_withheld_too(night):
    night.openinfo["20261222"] = _but_for("20261222", BECMP)
    night.borrow()
    assert "20261222" in _withheld()
    assert ("20261222", "uzse.uz") in night.run()
    assert _withheld() == {}


def test_a_refused_push_records_no_withheld_security(night):
    night.openinfo["20261222"], night.refuse = _but_for("20261222", BECMP), True
    night.borrow()
    assert _withheld() == {}
    night.refuse = False
    _fill_the_window(night)
    night.refuse, night.mended = True, {BECMP}
    trading._remember("20261222", done=True, borrowed=True, withheld=[BECMP])
    before = _withheld()
    night.borrow()
    assert night.again and _withheld() == before                 # got it, the site did not take it: again next run


def test_a_pause_counts_against_no_security_and_no_day(night):
    night.openinfo["20261222"] = _but_for("20261222", BECMP)
    _fill_the_window(night)
    trading._remember("20261222", done=True, borrowed=True, withheld=[BECMP])
    before = _withheld()
    night.pause_at = "20261222"
    night.borrow()
    assert night.again == [("20261222", [BECMP])] and _withheld() == before
    # Nor in the evening, when it is asked for a day uzse.uz did not return.
    night.uzse["20261222"], night.paused = None, False
    night.run()
    assert ("openinfo.uz", "20261222") in night.asked and trading._history_state()[1] == {}


def test_retries_share_the_time_and_places_of_a_run(night, monkeypatch):
    _fill_the_window(night)
    for day in _weekdays_back(trading.BORROW_SESSIONS + 3):
        trading._remember(day, done=True, borrowed=True, withheld=[BECMP])
    night.borrow()
    assert len(night.again) == trading.BORROW_SESSIONS
    assert night.borrow(took=trading.BORROW_START_BY + 1.0) == [] and night.again == []


def test_the_older_record_keeps_its_days_and_gets_its_lost_ones_back_once(night):
    """Days given up on before single securities could be set aside may have
    fallen to one bad record."""
    path = trading._history_path()
    path.write_text(json.dumps({"done": ["20261221"], "borrowed": ["20261219"],
                                "tries": {"20261222": trading.FILL_TRIES, "20261218": 2},
                                "borrow_tries": {"20261222": trading.FILL_TRIES}}), encoding="utf-8")
    record = trading._read_record()
    assert (record["done"], record["borrowed"]) == ({"20261221"}, {"20261219"})
    assert (record["tries"], record["borrow_tries"], record["withheld"]) == ({"20261218": 2}, {}, {})
    night.openinfo["20261222"] = None
    for _ in range(40):
        night.borrow()
    assert trading._read_record()["borrow_tries"] == {"20261222": trading.FILL_TRIES}    # and only once


def test_the_manual_backfill_keeps_the_good_securities_and_names_the_rest(night, monkeypatch):
    monkeypatch.setattr(trading, "_now", lambda: EVENING)
    night.uzse["20261222"], night.openinfo["20261222"] = None, _but_for("20261222", BECMP)
    assert trading.backfill_intraday(1) == 1                     # not all of it is in, and it says so
    assert ("20261222", "openinfo.uz") in night.pushed
    assert _withheld() == {"20261222": {BECMP: 1}}


# ── One past session from uzse.uz ─────────────────────────────────────────────

@pytest.mark.parametrize("trades, expected", [
    (0, ["trades", "heartbeat", "fill", "borrow"]),
    (1, ["trades", "heartbeat"]),                          # a failed run reads nothing more
])
def test_the_history_is_read_after_the_run_has_reported(monkeypatch, trades, expected):
    import collectors.financials.cli as cli
    calls = []
    monkeypatch.setattr(trading, "push_trade_stats", lambda: calls.append("trades") or trades)
    monkeypatch.setattr(delivery, "push_heartbeat", lambda status: calls.append("heartbeat"))
    monkeypatch.setattr(trading, "fill_minute_history", lambda started, begun: calls.append("fill"))
    monkeypatch.setattr(trading, "borrow_recent_minutes", lambda started, begun: calls.append("borrow"))
    monkeypatch.setattr("sys.argv", ["collector_financials.py", "--trades-only", "--no-otc"])
    assert cli.main() == trades
    assert calls == expected


class _Feed:
    def __init__(self, pages):
        self.pages, self.calls = pages, 0

    def get(self, url, *, params, **kwargs):
        self.calls += 1
        body = self.pages[min(params["page"], len(self.pages)) - 1]

        class Answer:
            def raise_for_status(self):
                pass

            def json(self):
                if isinstance(body, Exception):
                    raise body
                return body
        return Answer()


def _page(rows, pages=2):
    return {"results": rows, "meta": {"total_pages": pages}}


@pytest.fixture
def no_waiting(monkeypatch):
    slept = []
    monkeypatch.setattr(ts.time, "sleep", slept.append)
    return slept


def test_a_past_day_is_read_to_its_last_page(no_waiting):
    feed = _Feed([_page([_trade("20261222", 2)]), _page([_trade("20261222", 1), _trade("20261222", 2)])])
    assert [t["trade_number"] for t in ts.fetch_day_trades("20261222", session=feed)] == [2, 1]
    assert ts.fetch_day_trades("20261220", session=_Feed([_page([], 1)])) == []


@pytest.mark.parametrize("pages", [
    [_page([_trade("20261222")]), ValueError("an HTML throttle page")],
    [_page([_trade("20261222")]), {"error": "busy"}],
    [_page([_trade("20261222")]), _page([])],                    # a page that must hold trades
    [{"results": [_trade("20261222")]}],                          # does not say how many pages there are
    [_page([_trade("20261222")]), _page([_trade("20261223", 9)])],  # the date filter was not honoured
])
def test_a_past_day_is_whole_or_nothing(no_waiting, pages):
    assert ts.fetch_day_trades("20261222", session=_Feed(pages)) is None


def test_a_past_day_is_dropped_at_the_page_limit_and_at_the_deadline(no_waiting):
    pages = [_page([_trade("20261222", n)], 3) for n in (3, 2, 1)]
    assert ts.fetch_day_trades("20261222", session=_Feed(pages), max_pages=2) is None
    ticks = iter([False, False, True])
    feed = _Feed(pages)
    assert ts.fetch_day_trades("20261222", session=feed, expired=lambda: next(ticks)) is None
    assert feed.calls == 2


# ── The site loads the missing days itself ────────────────────────────────────
# 23.12.2026: every release stopped the quotes run the days were loaded after, and
# UZTLP at M1 showed that day alone.

class Site:
    """The web app's own loader against the stand-in sources and a store in memory."""

    def __init__(self, night, monkeypatch):
        from server.market import minute_history as job
        self.job, self.night, self.stored, self.down = job, night, [], False
        monkeypatch.setattr(job.market_store, "bulk_upsert_minute_history", self._store)
        monkeypatch.setattr(trading, "_now", lambda: self.now)
        self.now = EVENING.replace(hour=19)

    def _store(self, rows):
        if self.down:
            raise OSError("database is locked")
        self.stored += [(row["date"], row["source"]) for row in rows]
        return len(rows)

    def run(self):
        self.night.asked, self.stored = [], []
        return self.job.run_pass(), self.stored


@pytest.fixture
def site(night, monkeypatch):
    return Site(night, monkeypatch)


def test_the_site_loads_the_missing_days_without_a_quotes_run(site, night):
    first = _weekdays_back(trading.BORROW_SESSIONS)
    wait, stored = site.run()
    assert stored == [(day, "openinfo.uz") for day in first] and wait == site.job.NEXT_PASS
    assert night.asked == [("openinfo.uz", day) for day in first]            # nothing goes to uzse.uz
    assert night.pushed == []                                                # nor through its own HTTP door
    # A restart goes on from the record; once all is in, it looks once an hour.
    second = _weekdays_back(2 * trading.BORROW_SESSIONS)[len(first):]
    assert [day for day, _ in site.run()[1]] == second
    while site.run()[1]:
        pass
    assert site.run()[0] == site.job.IDLE and night.asked == []


@pytest.mark.parametrize("day, hour, minute, quiet", [
    (23, 9, 59, True), (23, 10, 0, False), (23, 16, 29, False), (23, 16, 30, True), (20, 12, 0, True)])
def test_the_site_leaves_openinfo_alone_while_the_exchange_trades(site, night, day, hour, minute, quiet):
    site.now = EVENING.replace(day=day, hour=hour, minute=minute)
    assert bool(site.run()[1]) is quiet and bool(night.asked) is quiet


def test_a_pass_under_way_stops_when_trading_starts_or_the_site_does(site, night, monkeypatch):
    read = night._session_bars

    def slow(iso, only=None):
        site.now = EVENING.replace(hour=10)
        return read(iso, only)
    site.now = EVENING.replace(hour=9, minute=58)
    monkeypatch.setattr(archive, "fetch_session_bars", slow)
    assert [day for day, _ in site.run()[1]] == ["20261222"]
    site.now = EVENING
    monkeypatch.setattr(archive, "fetch_session_bars", read)
    night.asked = []
    site.job.run_pass(lambda: True)
    assert night.asked == []


def test_the_site_stops_at_a_pause_and_keeps_a_day_it_could_not_store(site, night):
    night.paused = True
    assert site.run() == (site.job.IDLE, []) and night.asked == []
    night.paused, site.down = False, True
    assert site.run() == (site.job.IDLE, [])                  # not the same day read again every few minutes
    assert night.asked == [("openinfo.uz", "20261222")]
    site.down = False
    assert site.run()[1][0] == ("20261222", "openinfo.uz")


def test_an_openinfo_that_answers_nothing_is_asked_once_an_hour(site, night):
    """Five tries a day at five-minute steps would give up on every day in one evening."""
    night.openinfo = dict.fromkeys(_weekdays_back(60))
    assert site.run() == (site.job.IDLE, []) and len(night.asked) == trading.BORROW_SESSIONS


def test_two_passes_never_run_at_once(site, night, monkeypatch):
    inner = []
    read = night._session_bars

    def while_reading(iso, only=None):
        if not inner:
            inner.append(trading.borrow_recent_minutes(EVENING, night.time))   # the collector starts meanwhile
        return read(iso, only)
    monkeypatch.setattr(archive, "fetch_session_bars", while_reading)
    _, stored = site.run()
    assert inner == [0] and night.pushed == []
    assert [day for day, _ in stored] == _weekdays_back(trading.BORROW_SESSIONS)
    assert night.borrow()                                     # and the next one is free to


def test_two_writers_lose_nothing_of_the_record(monkeypatch):
    """The evening reader and the site's write the same file."""
    import threading
    write = trading._write_record
    monkeypatch.setattr(trading, "_write_record", lambda record: (time.sleep(0.002), write(record)))
    days = _weekdays_back(24)
    writers = [threading.Thread(target=lambda part=days[i::4], own=i % 2: [
        trading._remember(day, done=True, borrowed=bool(own)) for day in part]) for i in range(4)]
    [w.start() for w in writers]
    [w.join() for w in writers]
    record = trading._read_record()
    assert record["done"] | record["borrowed"] == set(days)


def test_the_loader_runs_behind_its_switch_and_outlives_an_error(site, monkeypatch):
    import threading
    monkeypatch.setenv("MINUTE_HISTORY_WORKER", "0")
    assert site.job.start() is None
    waits, stop = [], threading.Event()

    class Stop:
        def wait(self, seconds):
            waits.append(seconds)
            return len(waits) > 2

        is_set = stop.is_set
    monkeypatch.setattr(site.job, "run_pass", lambda halt: 1 / 0)
    site.job._loop(Stop())
    assert waits == [site.job.FIRST_WAIT, site.job.IDLE, site.job.IDLE]


def test_the_loader_starts_and_ends_with_the_app(site, monkeypatch):
    import asyncio
    import threading
    from types import SimpleNamespace
    from server import lifecycle
    monkeypatch.setenv("MINUTE_HISTORY_WORKER", "1")
    ended = threading.Event()
    monkeypatch.setattr(site.job, "_loop", lambda stop: stop.wait(10) and ended.set())

    async def startup(app):
        app.state.minute_history_stop = lifecycle.minute_history.start()

    async def nothing(app):
        pass
    monkeypatch.setattr(lifecycle, "_on_startup", startup)
    monkeypatch.setattr(lifecycle, "_stop_sector_analysis_worker", nothing)
    monkeypatch.setattr(lifecycle.parallel, "stop", lambda: None)

    async def live():
        async with lifecycle.lifespan(SimpleNamespace(state=SimpleNamespace())):
            assert not ended.is_set()
    asyncio.run(live())
    assert ended.wait(5)


def test_a_security_given_up_on_before_doubled_lists_were_read_is_asked_for_once_more(night):
    """BECMP's lists came whole twice and used up every try; the site must not wait
    for ever for a day that can be read now."""
    day = trading._kept_days(EVENING)[0]
    trading._write_record({"done": {day}, "borrowed": set(), "tries": {}, "borrow_tries": {},
                           "withheld": {day: {BECMP: trading.FILL_TRIES}}, "counted": {day}})
    record = trading._read_record()
    assert record["withheld"] == {day: {BECMP: 0}}
    assert trading._withheld_to_retry(EVENING, record["withheld"]) == [(day, [BECMP])]
    record["withheld"][day][BECMP] = trading.FILL_TRIES
    trading._write_record(record)
    assert trading._read_record()["withheld"] == {day: {BECMP: trading.FILL_TRIES}}      # and only once


def test_a_day_stored_before_trades_were_counted_is_read_once_more(night):
    """23.12.2026: the chart's line states how many trades a candle is made of. The
    days already stored have no such number, and openinfo.uz gives it without a
    single request to uzse.uz. Days not stored at all still come first."""
    kept = trading._kept_days(EVENING)
    trading._write_record({"done": {kept[0]}, "borrowed": set(kept[1:3]), "tries": {}, "borrow_tries": {},
                           "withheld": {}, "counted": set()})
    old = json.loads(trading._history_path().read_text(encoding="utf-8"))
    del old["counted"]                                    # a record from before
    trading._history_path().write_text(json.dumps(old), encoding="utf-8")
    seen = []
    for _ in range(15):
        night.borrow()
        seen += [day for _, day in night.asked]
    assert {site for site, _ in night.asked} <= {"openinfo.uz"}
    assert sorted(seen) == sorted(kept)                   # each of them once
    assert set(seen[-3:]) == set(kept[:3])
    assert trading._history_state()[0] == {kept[0]}       # settled stays settled


def test_a_day_that_cannot_be_counted_is_given_up_on(night):
    kept = trading._kept_days(EVENING)
    trading._write_record({"done": set(kept), "borrowed": set(), "tries": {}, "borrow_tries": {},
                           "withheld": {}, "counted": set(kept[1:])})
    night.openinfo[kept[0]] = None
    asked = sum(len(night.asked) for _ in range(20) if night.borrow() is not None)
    assert asked == trading.FILL_TRIES
    assert trading._history_state()[0] == set(kept)
