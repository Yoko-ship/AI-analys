"""The hourly series: the trade feed's roll-up, its store, and the 1Д/1Н endpoint.

The bars come from uzse.uz/trade_results — the exchange's own execution feed.
Each record's ``header`` (a fixed-width protocol line) embeds the trade's
moment as {YYYYMMDD}{HHMMSS}; there is no trade_datetime field, and the quote
page's executions log was rejected as a source because it cannot say which
trades were negotiated (T1) deals.

Pinned here:

  * the moment is read from the header and VALIDATED against the record's own
    trade_date — a member number that happens to read like a date must not
    stamp a trade;
  * a negotiated deal never prints an hour's OHLC (the HMKB 14.08 lesson);
  * open/close follow the stamp, never input order — the feed lists newest
    first and pages interleave;
  * the store is deduplicated, idempotent and pruned — same PG constraints as
    catalog_quote_history;
  * the endpoint serves ISO-with-hour dates, which is what lets a series mixed
    with daily closes still sort as strings.
"""
from __future__ import annotations

import reports_catalog as subject_reports_catalog
import catalogue.market_store as catalogue_market_store
import catalogue.storage as catalogue_storage
import server.market.history as subject_server_market_history

import datetime as dt
import importlib

import pytest
from fastapi.testclient import TestClient

import reports_catalog as rc
import catalogue.market_store as catalogue_market_store
import catalogue.storage as catalogue_storage
import trade_stats as ts

api = importlib.import_module("api")

ISIN = "UZ7011340005"


def _trade(hhmmss: str, price, qty, value, *, day="20260817", board="G1",
           isin=ISIN, tid=None):
    return {
        "id": tid, "issue_code": isin, "trade_date": day, "board_id": board,
        "header": f"0910DATS00000057485009010090101{day}{hhmmss}039G 0000",
        "trade_price": str(price), "trade_quantity": qty, "trading_value": str(value),
    }


class TestTheFeedRollUp:
    def test_real_protocol_numbers_do_not_hide_overlapping_timestamps(self):
        import json
        from pathlib import Path
        rows = json.loads((Path(__file__).parent / "fixtures" / "uzse_executions_20260925.json")
                          .read_text(encoding="utf-8"))
        assert len(rows) == 50
        assert all(ts.trade_moment(row)[:2] == ("20260925", 16) for row in rows)
        bars = ts.hourly_bars(rows)
        assert sum(bar["quantity"] for bar in bars) == sum(row["trade_quantity"] for row in rows)
        assert sum(bar["turnover"] for bar in bars) == pytest.approx(
            sum(float(row["trading_value"]) for row in rows))

    def test_rolls_executions_up_into_hourly_bars(self):
        # Newest first, as the feed pages them. 10:xx traded 100→104→101.
        bars = ts.hourly_bars([
            _trade("110500", 102, 5, 510),
            _trade("105900", 101, 10, 1010),
            _trade("103000", 104, 2, 208),
            _trade("100000", 100, 3, 300),
        ])
        assert [b["hour"] for b in bars] == [10, 11]
        ten = bars[0]
        assert (ten["isin"], ten["date"]) == (ISIN, "20260817")
        # Open is the hour's EARLIEST stamp, close its latest — never input order.
        assert (ten["open"], ten["high"], ten["low"], ten["close"]) == (100, 104, 100, 101)
        assert ten["quantity"] == pytest.approx(15)
        assert ten["turnover"] == pytest.approx(1518)

    def test_a_negotiated_deal_never_prints_a_bar(self):
        """HMKB 14.08: one T1 block at 55,00 under a 98-сум session — folding it
        in would hand the hour a low the order book never stood at."""
        bars = ts.hourly_bars([
            _trade("100100", 98, 10, 980),
            _trade("100200", 55, 2_200_000, 121_000_000, board="T1"),
        ])
        assert len(bars) == 1
        assert bars[0]["low"] == pytest.approx(98)
        assert bars[0]["quantity"] == pytest.approx(10)

    def test_the_header_moment_must_agree_with_the_trade_date(self):
        # A header whose only date-like digits belong to ANOTHER day (or to a
        # member/account number) stamps nothing — the trade is dropped, not
        # misfiled onto a neighbouring session.
        t = _trade("100000", 100, 1, 100)
        t["header"] = "0910DATS0000005748500901009010120260816100000039G 0000"
        assert ts.trade_moment(t) is None
        assert ts.hourly_bars([t]) == []

    def test_two_sessions_stay_two_dates(self):
        bars = ts.hourly_bars([
            _trade("101000", 50, 1, 50, day="20260515"),
            _trade("154000", 49, 1, 49, day="20260514"),
        ])
        assert [b["date"] for b in bars] == ["20260514", "20260515"]

    def test_garbage_prices_do_not_invent_a_bar(self):
        assert ts.hourly_bars([
            _trade("100000", 0, 1, 0),
            _trade("100000", "", 1, 100),
        ]) == []


class TestTheMinuteRollUp:
    def test_a_real_feed_page_gives_its_minute(self):
        """uzse.uz states no ready candles, but every execution carries its second:
        the recorded page is the closing auction of 25.09.2026, 16:02:11-13."""
        import json
        from pathlib import Path
        rows = json.loads((Path(__file__).parent / "fixtures" / "uzse_executions_20260925.json")
                          .read_text(encoding="utf-8"))
        bars = ts.minute_bars(rows)
        assert {(b["date"], b["minute"]) for b in bars} == {("20260925", 16 * 60 + 2)}
        assert sum(b["quantity"] for b in bars) == sum(r["trade_quantity"] for r in rows)
        assert sum(b["turnover"] for b in bars) == pytest.approx(sum(float(r["trading_value"]) for r in rows))

    def test_the_minute_is_the_clocks_and_its_edges_follow_the_trades(self):
        same_second = [{**_trade("100105", 103, 1, 103), "trade_number": 8},
                       {**_trade("100105", 102, 1, 102), "trade_number": 7}]
        bars = ts.minute_bars([_trade("100130", 101, 1, 101), *same_second,
                               _trade("100100", 104, 2, 208), _trade("100059", 100, 3, 300)])
        assert [b["minute"] for b in bars] == [600, 601]
        assert (bars[1]["open"], bars[1]["high"], bars[1]["low"], bars[1]["close"]) == (104, 104, 101, 101)
        [tied] = ts.minute_bars(same_second)
        assert (tied["open"], tied["close"]) == (102, 103)

    def test_a_bar_counts_its_trades(self):
        rows = [_trade("100105", 103, 1, 103), _trade("100130", 101, 9, 909), _trade("100200", 100, 1, 100),
                {**_trade("100110", 55, 9, 495), "board_id": "T1"}, _trade("100120", 0, 1, 0)]
        assert [(b["minute"], b["trades"]) for b in ts.minute_bars(rows)] == [(601, 2), (602, 1)]
        assert [(b["hour"], b["trades"]) for b in ts.hourly_bars(rows)] == [(10, 3)]

    @pytest.mark.parametrize("off", [{"board_id": "T1"}, {"board_id": "NC"}, {"market_id": "RPO"}])
    def test_deals_off_the_board_print_no_bar_at_any_interval(self, off):
        rows = [_trade("100100", 98, 10, 980), {**_trade("100200", 55, 9, 495), **off}]
        assert [(b["minute"], b["quantity"]) for b in ts.minute_bars(rows)] == [(601, 10)]
        assert [(b["hour"], b["quantity"]) for b in ts.hourly_bars(rows)] == [(10, 10)]


@pytest.fixture()
def store(tmp_path, monkeypatch):
    """A scratch catalog DB, so the suite never writes the real one."""
    import db

    monkeypatch.setattr(db, "APP_DATA_DIR", tmp_path, raising=False)
    monkeypatch.setattr(catalogue_storage, "APP_DATA_DIR", tmp_path, raising=False)
    catalogue_storage.get_catalog_conn().close()
    return tmp_path


def _day(offset: int = 0) -> str:
    return (dt.date.today() - dt.timedelta(days=offset)).strftime("%Y%m%d")


def _bars():
    return [
        {"isin": ISIN, "trade_date": _day(), "hour": 10, "open": 100, "high": 104,
         "low": 100, "close": 101, "quantity": 15, "turnover": 1518},
        {"isin": ISIN, "trade_date": _day(), "hour": 11, "open": 101, "high": 102,
         "low": 101, "close": 102, "quantity": 5, "turnover": 510},
        {"isin": ISIN, "trade_date": _day(1), "hour": 15, "close": 99},
    ]


class TestTheStore:
    def test_a_repeated_bar_in_one_batch_is_written_once(self, store):
        # The same hour arrives twice when a page is read twice in a run; PG
        # refuses one statement touching a key twice, so the batch dedupes.
        rows = _bars() + [{"isin": ISIN, "trade_date": _day(), "hour": 10, "close": 101.5}]
        assert catalogue_market_store.bulk_upsert_intraday_history(rows) == 3
        series = catalogue_market_store.get_intraday_history(ISIN, days=7)
        assert len(series) == 3
        # Last write wins: the log only grows through the day.
        assert series[-2]["close_price"] == pytest.approx(101.5)

    def test_rerunning_the_collector_does_not_duplicate_a_bar(self, store):
        catalogue_market_store.bulk_upsert_intraday_history(_bars())
        catalogue_market_store.bulk_upsert_intraday_history(_bars())
        assert len(catalogue_market_store.get_intraday_history(ISIN, days=7)) == 3

    def test_bars_older_than_the_window_are_kept_but_not_in_it(self, store):
        old = (dt.date.today() - dt.timedelta(days=catalogue_market_store.INTRADAY_KEEP_DAYS + 5)).strftime("%Y%m%d")
        catalogue_market_store.bulk_upsert_intraday_history(
            [{"isin": ISIN, "trade_date": old, "hour": 12, "close": 1}])
        catalogue_market_store.bulk_upsert_intraday_history(_bars())
        days = {r["trade_date"] for r in catalogue_market_store.get_intraday_history(ISIN, days=catalogue_market_store.INTRADAY_KEEP_DAYS)}
        assert old not in days
        conn = catalogue_storage.get_catalog_conn()
        assert conn.execute("SELECT COUNT(*) AS n FROM catalog_intraday_history WHERE trade_date = ?", (old,)).fetchone()["n"] == 1
        conn.close()

    def test_a_row_with_no_key_is_dropped_not_stored(self, store):
        assert catalogue_market_store.bulk_upsert_intraday_history([
            {"isin": "", "trade_date": _day(), "hour": 10, "close": 1},
            {"isin": ISIN, "trade_date": "not a date", "hour": 10, "close": 1},
            {"isin": ISIN, "trade_date": _day(), "hour": 99, "close": 1},
            {"isin": ISIN, "trade_date": _day(), "hour": "x", "close": 1},
        ]) == 0
        assert catalogue_market_store.get_intraday_history(ISIN) == []

    def test_the_window_is_calendar_days(self, store):
        """1Н means THIS week — stretching a quiet security's old bars under
        that label would date the chart wrong; the chart falls back to closes."""
        catalogue_market_store.bulk_upsert_intraday_history(_bars())
        assert len(catalogue_market_store.get_intraday_history(ISIN, days=1)) == 2


def _minute(minute, close, quantity=1.0, *, source="uzse.uz", day=None, **over):
    return {"isin": ISIN, "date": day or _day(), "minute": minute, "open": close, "high": close, "low": close,
            "close": close, "quantity": quantity, "turnover": close * quantity, "source": source, **over}


class TestTheMinuteStore:
    def stored(self, days=7):
        return [(r["trade_date"], r["minute"], r["close_price"], r["quantity"], r["source"])
                for r in catalogue_market_store.get_minute_history(ISIN, days)]

    def test_a_minute_only_grows(self, store):
        """uzse.uz has published hours late (07.08.2026): a read that knows fewer
        trades of a minute than the stored one must not replace it."""
        save = catalogue_market_store.bulk_upsert_minute_history
        save([_minute(601, 100, 5, source="openinfo.uz")])
        save([_minute(601, 90, 3)])
        assert self.stored() == [(_day(), 601, 100, 5, "openinfo.uz")]
        save([_minute(601, 101, 5)])                          # the same trades: uzse.uz orders them
        save([_minute(601, 99, 5, source="openinfo.uz")])
        assert self.stored() == [(_day(), 601, 101, 5, "uzse.uz")]
        save([_minute(601, 102, 6, source="openinfo.uz")])    # a trade more
        assert self.stored() == [(_day(), 601, 102, 6, "openinfo.uz")]
        save([_minute(601, 102, 6, source="openinfo.uz")])
        assert len(self.stored()) == 1

    def test_one_batch_may_name_a_minute_twice(self, store):
        assert catalogue_market_store.bulk_upsert_minute_history(
            [_minute(601, 100, 5), _minute(601, 90, 3)]) == 1
        assert self.stored()[0][2:4] == (100, 5)

    def test_old_minutes_are_kept(self, store):
        """Specification of 23.12.2026, part 8: minutes are collected and never deleted."""
        old = _day(catalogue_market_store.INTRADAY_KEEP_DAYS + 5)
        catalogue_market_store.bulk_upsert_minute_history([_minute(601, 100, day=old)])
        catalogue_market_store.bulk_upsert_minute_history([_minute(601, 100)])
        conn = catalogue_storage.get_catalog_conn()
        assert [r["trade_date"] for r in conn.execute(
            "SELECT trade_date FROM catalog_minute_history ORDER BY trade_date")] == [old, _day()]
        conn.close()

    def test_a_count_is_filled_in_and_never_lost(self, store):
        """Minutes stored before trades were counted get their number from a second
        read of the same trades, and a read without one does not wipe it."""
        save = catalogue_market_store.bulk_upsert_minute_history
        kept = lambda: [(r["close_price"], r["quantity"], r["source"], r["trades"])  # noqa: E731
                        for r in catalogue_market_store.get_minute_history(ISIN, 7)]
        save([_minute(601, 101, 5)])
        assert kept() == [(101, 5, "uzse.uz", None)]
        save([_minute(601, 99, 5, source="openinfo.uz", trades=3)])      # uzse.uz's own prices stay
        assert kept() == [(101, 5, "uzse.uz", 3)]
        save([_minute(601, 101, 5)])
        assert kept() == [(101, 5, "uzse.uz", 3)]
        save([_minute(601, 99, 4, source="openinfo.uz", trades=2)])      # fewer shares: not all of its trades
        assert kept() == [(101, 5, "uzse.uz", 3)]
        save([_minute(601, 102, 6, trades=4)])
        assert kept() == [(102, 6, "uzse.uz", 4)]
        save([_minute(601, 103, 7)])                                     # more trades, their number not stated
        assert kept() == [(103, 7, "uzse.uz", None)]

    @pytest.mark.parametrize("wrong", [0, -1, "x", 1.5, True])
    def test_a_count_that_is_no_count_is_left_out(self, store, wrong):
        catalogue_market_store.bulk_upsert_minute_history([_minute(601, 100, trades=wrong)])
        assert catalogue_market_store.get_minute_history(ISIN, 7)[0]["trades"] is None

    def test_a_table_from_before_the_counts_gets_the_column(self, store):
        from catalogue import schema
        catalogue_market_store.bulk_upsert_minute_history([_minute(601, 100)])
        conn = catalogue_storage.get_catalog_conn()
        with conn:
            conn.execute("ALTER TABLE catalog_minute_history DROP COLUMN trades")
        schema._init_schema(conn)
        conn.close()
        assert catalogue_market_store.get_minute_history(ISIN, 7)[0]["trades"] is None

    @pytest.mark.parametrize("wrong", [{"isin": ""}, {"date": "x"}, {"minute": 1440}, {"minute": None},
                                       {"close": 0}, {"quantity": 0}, {"open": None}, {"source": "example.com"}])
    def test_a_row_that_states_nothing_is_not_stored(self, store, wrong):
        assert catalogue_market_store.bulk_upsert_minute_history([{**_minute(601, 100), **wrong}]) == 0

    def test_an_off_session_day_loses_its_minutes_too(self, store):
        catalogue_market_store.bulk_upsert_minute_history([_minute(601, 100)])
        assert catalogue_market_store.purge_off_session_days(
            frozenset({(ISIN, _day())})) == {"catalog_minute_history": 1}


class TestTheIntervals:
    DAY = [_minute(m, c, q) for m, c, q in
           [(601, 100, 5), (603, 110, 1), (604, 90, 2), (605, 95, 1), (629, 97, 1), (630, 99, 4), (960, 120, 3)]]

    @pytest.fixture()
    def client(self, store, monkeypatch, authenticated_reader):
        async def _isin(_ticker):
            return ISIN
        monkeypatch.setattr(subject_server_market_history, '_resolve_isin', _isin)
        return TestClient(api.app)

    @pytest.mark.parametrize("interval, buckets", [
        (1, ["10:01", "10:03", "10:04", "10:05", "10:29", "10:30", "16:00"]),
        (3, ["10:00", "10:03", "10:27", "10:30", "16:00"]),
        (5, ["10:00", "10:05", "10:25", "10:30", "16:00"]),
        (10, ["10:00", "10:20", "10:30", "16:00"]),
        (15, ["10:00", "10:15", "10:30", "16:00"]),
        (30, ["10:00", "10:30", "16:00"]),
        (60, ["10:00", "16:00"]),
    ])
    def test_every_interval_is_the_same_trades(self, client, interval, buckets):
        """Buckets sit on the clock, a quiet one has no bar, and a day's volume
        is one number at every interval."""
        yesterday = [{**bar, "date": _day(1)} for bar in self.DAY]
        catalogue_market_store.bulk_upsert_minute_history(self.DAY + yesterday)
        body = client.get(f"/api/intraday/URTS?days=8&interval={interval}").json()
        iso = [f"{d[:4]}-{d[4:6]}-{d[6:]}" for d in (_day(1), _day())]
        assert [p["date"] for p in body["points"]] == [f"{d}T{b}" for d in iso for b in buckets]
        assert (body["interval"], body["minutes_from"]) == (interval, iso[0])
        today = [p for p in body["points"] if p["date"] > iso[1]]
        assert sum(p["volume"] for p in today) == 17
        assert sum(p["value"] for p in today) == pytest.approx(sum(b["turnover"] for b in self.DAY))

    def test_a_bucket_opens_on_its_first_minute_and_closes_on_its_last(self, client):
        catalogue_market_store.bulk_upsert_minute_history(self.DAY)
        first = client.get("/api/intraday/URTS?interval=5").json()["points"][0]
        assert (first["open"], first["high"], first["low"], first["close"], first["volume"]) == (100, 110, 90, 90, 8)

    def test_a_bar_adds_up_its_minutes_trades(self, client):
        """One minute whose trades were not counted leaves the bar's number unknown:
        a sum without it would be a wrong number, and 0 would be a lie."""
        catalogue_market_store.bulk_upsert_minute_history(
            [_minute(601, 100, 5, trades=2), _minute(604, 110, 1, trades=1), _minute(606, 90, 2)])
        points = client.get("/api/intraday/URTS?interval=5").json()["points"]
        assert [p.get("trades") for p in points] == [3, None]
        assert [p.get("trades") for p in client.get("/api/intraday/URTS?interval=30").json()["points"]] == [None]
        assert "trades" not in client.get("/api/intraday/URTS").json()

    def test_older_bars_come_a_page_at_a_time(self, client):
        """Nothing is deleted any more, so the chart reads the past in parts. A share
        that did not trade for months does not cost a request for each empty part."""
        save = catalogue_market_store.bulk_upsert_minute_history
        save([_minute(601, 100, day=_day(n)) for n in (0, 59, 60, 119, 300)])
        catalogue_market_store.bulk_upsert_intraday_history(
            [{"isin": ISIN, "date": _day(n), "hour": 10, "close": 99, "quantity": 1, "turnover": 99} for n in (61, 400)])
        iso = lambda n: f"{_day(n)[:4]}-{_day(n)[4:6]}-{_day(n)[6:]}"  # noqa: E731
        first = client.get("/api/intraday/URTS?interval=5&days=60").json()
        seen, answer = [first], first
        while answer["older"]:
            answer = client.get(f"/api/intraday/URTS?interval=5&days=60&before={answer['from']}").json()
            seen.append(answer)
        assert [[p["date"][:10] for p in page["points"]] for page in seen] == [
            [iso(59), iso(0)], [iso(119), iso(61), iso(60)], [iso(300)], [iso(400)]]
        assert seen[1]["points"][1]["hourly"] is True
        assert first["from"] == iso(59)
        # Nothing before the first bar: an empty page that says so.
        end = client.get(f"/api/intraday/URTS?interval=5&days=60&before={iso(400)}").json()
        assert (end["points"], end["older"]) == ([], False)

    def test_the_page_boundary_is_a_real_date(self, client):
        assert client.get("/api/intraday/URTS?interval=5&before=yesterday").status_code == 422
        assert client.get("/api/intraday/URTS?interval=5&before=2026-02-30").status_code == 422

    @pytest.mark.parametrize("hour_quantity, shown", [(13, 14), (14, 14), (20, 20)])
    def test_the_hour_takes_the_fuller_record_of_the_day(self, client, hour_quantity, shown):
        """The stored hourly bars reach further back than the minutes do. A tie goes
        to the minutes, so 1ч agrees with M30."""
        catalogue_market_store.bulk_upsert_minute_history([_minute(601, 100, 14)])
        catalogue_market_store.bulk_upsert_intraday_history([
            {"isin": ISIN, "date": _day(), "hour": 10, "open": 1, "high": 1, "low": 1, "close": 1,
             "quantity": hour_quantity, "turnover": hour_quantity},
            {"isin": ISIN, "date": _day(1), "hour": 15, "close": 99, "quantity": 1, "turnover": 99}])
        points = client.get("/api/intraday/URTS?interval=60").json()["points"]
        assert [p["date"][-5:] for p in points] == ["15:00", "10:00"]
        assert (points[1]["volume"], points[1]["close"]) == (shown, 1 if hour_quantity > 14 else 100)

    @pytest.mark.parametrize("interval, today", [(1, 3), (3, 3), (5, 2), (10, 1), (15, 1), (30, 1)])
    def test_a_day_without_minutes_shows_its_hours(self, client, interval, today):
        """23.12.2026, URTS: 1ч filled the month and M5 drew one day, because the
        minutes of past sessions were not read back yet and those days vanished."""
        catalogue_market_store.bulk_upsert_minute_history(
            [_minute(601, 100, 5), _minute(604, 110, 1), _minute(606, 90, 2)])
        hour = {"isin": ISIN, "open": 98, "high": 99, "low": 97, "close": 98, "quantity": 7, "turnover": 686}
        catalogue_market_store.bulk_upsert_intraday_history(
            [{**hour, "date": _day(n), "hour": h, "quantity": 7 if n else 500} for n in (0, 1, 5, 25) for h in (10, 15)])
        body = client.get(f"/api/intraday/URTS?interval={interval}&days=60").json()
        iso = lambda n: f"{_day(n)[:4]}-{_day(n)[4:6]}-{_day(n)[6:]}"  # noqa: E731
        earlier = [p for p in body["points"] if p["date"] < iso(0)]
        assert [p["date"] for p in earlier] == [f"{iso(n)}T{h}:00" for n in (25, 5, 1) for h in (10, 15)]
        assert all(p["hourly"] is True and p["volume"] == 7 for p in earlier)
        # A day that has minutes shows them alone, even where the hours hold more shares.
        now = [p for p in body["points"] if p["date"] >= iso(0)]
        assert len(now) == today and sum(p["volume"] for p in now) == 8
        assert not any("hourly" in p for p in now)
        assert body["minutes_from"] == iso(0)
        assert body["market_minutes"] == {"from": iso(0), "complete": False}

    def test_a_share_with_hours_alone_shows_them(self, client):
        catalogue_market_store.bulk_upsert_intraday_history(
            [{"isin": ISIN, "date": _day(2), "hour": 11, "close": 99, "quantity": 1, "turnover": 99}])
        body = client.get("/api/intraday/URTS?interval=5&days=60").json()
        assert [(p["date"][-5:], p["hourly"]) for p in body["points"]] == [("11:00", True)]
        assert (body["minutes_from"], body["market_minutes"]) == (None, {"from": None, "complete": False})
        # At an hour these are the interval asked for, not a substitute.
        assert "hourly" not in client.get("/api/intraday/URTS?interval=60&days=60").json()["points"][0]

    def test_a_security_without_minutes_says_so(self, client):
        body = client.get("/api/intraday/URTS?interval=5").json()
        assert (body["ok"], body["points"], body["minutes_from"]) == (True, [], None)

    @pytest.mark.parametrize("minute_days, hourly_days, stated", [
        ([], [0, 3, 40], {"from": None, "complete": False}),           # 23.12.2026: nothing read back yet
        ([0, 3], [0, 3, 40], {"from": 3, "complete": False}),
        ([0, 3, 40], [0, 3, 40], {"from": 40, "complete": True}),
        ([0, 40], [0, 3, 40], {"from": 40, "complete": False}),        # a session in between is missing
        ([3], [], {"from": 3, "complete": False}),                     # nothing to compare it with
    ])
    def test_no_minutes_for_a_share_is_told_from_none_loaded(self, client, minute_days, hourly_days, stated):
        """An empty answer says how much of the market's minutes is in: a share
        cannot be said to have none for 60 days while two of them are stored."""
        other = "UZ7043200003"
        catalogue_market_store.bulk_upsert_minute_history(
            [{**_minute(601, 100, day=_day(n)), "isin": other} for n in minute_days])
        catalogue_market_store.bulk_upsert_intraday_history(
            [{"isin": other, "date": _day(n), "hour": 10, "close": 1, "quantity": 1} for n in hourly_days])
        iso = stated["from"] is not None and _day(stated["from"])
        body = client.get("/api/intraday/URTS?interval=5&days=60").json()
        assert (body["points"], body["minutes_from"]) == ([], None)
        assert body["market_minutes"] == {
            **stated, "from": f"{iso[:4]}-{iso[4:6]}-{iso[6:]}" if iso else None}

    def test_an_answer_with_bars_does_not_describe_the_market(self, client):
        catalogue_market_store.bulk_upsert_minute_history([_minute(601, 100)])
        assert "market_minutes" not in client.get("/api/intraday/URTS?interval=5").json()

    def test_old_hours_do_not_leave_the_loading_open_for_ever(self, client):
        """Hours are kept for ever too, and minutes are only read back 60 days."""
        catalogue_market_store.bulk_upsert_minute_history([_minute(601, 100, day=_day(3))])
        catalogue_market_store.bulk_upsert_intraday_history(
            [{"isin": ISIN, "date": _day(n), "hour": 10, "close": 1, "quantity": 1} for n in (3, 90)])
        assert catalogue_market_store.minute_history_loaded() == (_day(3), True)

    @pytest.mark.parametrize("interval", ["2", "0", "61", "x"])
    def test_an_interval_the_chart_does_not_offer_is_refused(self, client, interval):
        assert client.get(f"/api/intraday/URTS?interval={interval}").status_code == 422

    def test_the_push_stores_minutes_beside_the_rest(self, store):
        import asyncio
        from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
        from collection_ops.model import outcome
        answer = asyncio.run(api_admin_quotes(AdminQuotesRequest(minute_bars=self.DAY)))
        assert "errors" not in answer
        # A push of minutes alone is a write the collection report counts.
        run = {"invocation": "x", "result": "success", "exit_code": 0, "receipts": [
            {"stage": "/api/admin/quotes", "ok": True, "phase": "publication",
             "counts": {k: n for k, n in answer.items() if type(n) is int}}]}
        assert outcome(run)["publication"] == "acknowledged"
        assert sum(n for n in answer.values() if type(n) is int) == 7
        assert len(catalogue_market_store.get_minute_history(ISIN, 1)) == 7


class TestShareActions:
    """The daily chart is in today's shares; minutes before a split must be too."""

    @pytest.fixture()
    def at(self, store, monkeypatch, authenticated_reader):
        async def _isin(ticker):
            return {"ALSM": "UZ7045320007", "URTS": ISIN}[ticker]
        monkeypatch.setattr(subject_server_market_history, "_resolve_isin", _isin)

        def answer(ticker, day, interval):
            class Clock(dt.date):
                @classmethod
                def today(cls):
                    return cls.fromisoformat(day)
            monkeypatch.setattr(catalogue_market_store, "date", Clock)
            isin, stamp = ("UZ7045320007" if ticker == "ALSM" else ISIN), day.replace("-", "")
            bar = {"isin": isin, "date": stamp, "open": 1500, "high": 1510, "low": 1490, "close": 1495,
                   "quantity": 4, "turnover": 5980}
            catalogue_market_store.bulk_upsert_minute_history([{**bar, "minute": 601, "source": "uzse.uz"}])
            catalogue_market_store.bulk_upsert_intraday_history([{**bar, "hour": 10}])
            query = f"&interval={interval}" if interval else ""
            [point] = TestClient(api.app).get(f"/api/intraday/{ticker}?days=8{query}").json()["points"]
            [raw] = catalogue_market_store.get_minute_history(isin, 8)
            assert (raw["close_price"], raw["quantity"]) == (1495, 4)      # stored as printed
            return point
        return answer

    @pytest.mark.parametrize("interval", [None, 5, 60])
    @pytest.mark.parametrize("day, ratio", [("2025-04-03", 3), ("2025-06-02", 1.5), ("2025-10-07", 1)])
    def test_alsm_is_in_todays_shares_on_both_sides_of_each_event(self, at, day, ratio, interval):
        point = at("ALSM", day, interval)
        assert [point[k] for k in ("open", "high", "low", "close")] == pytest.approx(
            [v / ratio for v in (1500, 1510, 1490, 1495)])
        assert (point["volume"], point["value"]) == (4, 5980)              # what changed hands that day
        if ratio == 3:
            assert round(point["close"], 2) == 498.33

    @pytest.mark.parametrize("interval", [None, 5, 60])
    def test_a_share_without_events_is_left_alone(self, at, interval):
        assert at("URTS", "2025-04-03", interval)["close"] == 1495


def test_one_market_session_gives_every_kind_of_security_its_minutes(store, monkeypatch, authenticated_reader):
    """No issuer list anywhere: an ordinary and a preferred share and a bond come
    from the same day's trades, each with its own."""
    from collectors.openinfo import market_fallback as archive
    isins = {"URTS": ("UZ7043200003", "STK", 13200), "BECMP": ("UZ701204K014", "STK", 900),
             "ACMT2B5": ("UZ6058118AE8", "BND", 107800)}
    day = dt.date.today().isoformat()
    rows = [{"isin_code": isin, "trade_datetime": f"{day}T10:0{n}:01.000000", "market_id": market, "board_id": "G1",
             "trade_price": price, "trade_quantity": 1, "trading_value": price}
            for isin, market, price in isins.values() for n in (1, 7)]
    monkeypatch.setattr(archive, "_json_get", lambda client, path, params: {
        "count": 6, "total_pages": 1, "page_size": 1000, "current_page": 1, "has_next": False, "results": rows})
    read = archive.fetch_session_bars(day, session=object())
    catalogue_market_store.bulk_upsert_minute_history([{**b, "source": "openinfo.uz"} for b in read["minutes"]])

    async def _isin(ticker):
        return isins[ticker][0]
    monkeypatch.setattr(subject_server_market_history, "_resolve_isin", _isin)
    client = TestClient(api.app)
    for ticker, (_, _, price) in isins.items():
        for interval, times in [(1, ["10:01", "10:07"]), (5, ["10:00", "10:05"]), (30, ["10:00"])]:
            points = client.get(f"/api/intraday/{ticker}?interval={interval}").json()["points"]
            assert [(p["date"], p["close"]) for p in points] == [(f"{day}T{t}", price) for t in times]


class TestTheEndpoint:
    @pytest.fixture()
    def client(self, monkeypatch):
        async def _isin(_ticker):
            return ISIN

        monkeypatch.setattr(subject_server_market_history, '_resolve_isin', _isin)
        monkeypatch.setattr(catalogue_market_store, 'get_intraday_history', lambda isin, days: [
            {"trade_date": "20260817", "hour": 10, "open_price": 100.0, "high_price": 104.0,
             "low_price": 100.0, "close_price": 101.0, "quantity": 15.0, "turnover": 1518.0},
        ])
        return TestClient(api.app)

    def test_serves_iso_dates_with_the_hour(self, client, authenticated_reader):
        """"2026-08-17T10:00" — sorts as a string against a daily "2026-08-17"."""
        body = client.get("/api/intraday/HMKB").json()
        assert body["ok"] is True
        point = body["points"][0]
        assert point["date"] == "2026-08-17T10:00"
        assert point["close"] == pytest.approx(101.0)
        assert point["value"] == pytest.approx(1518.0)
        assert set(body) == {"ok", "ticker", "isin", "points"}   # as before the intervals

    def test_an_unknown_ticker_is_a_404(self, monkeypatch, authenticated_reader):
        async def _no_isin(_ticker):
            return None

        monkeypatch.setattr(subject_server_market_history, '_resolve_isin', _no_isin)
        assert TestClient(api.app).get("/api/intraday/NOPE").status_code == 404


class TestWhereMinutesAreMissing:
    """The owner sees the date and the security whose minutes were not saved."""
    OTHER = "UZ7045320007"

    def _hour(self, day, isin=ISIN):
        return {"isin": isin, "trade_date": day, "hour": 11, "open": 1, "high": 1, "low": 1, "close": 1,
                "quantity": 1, "turnover": 1}

    def _fill(self):
        minute = {**self._hour("20260817"), "date": "20260817", "minute": 660, "source": "uzse.uz"}
        catalogue_market_store.bulk_upsert_minute_history([minute])
        catalogue_market_store.bulk_upsert_intraday_history(
            [self._hour(d) for d in ("20260814", "20260817", dt.date.today().strftime("%Y%m%d"))])
        catalogue_market_store.bulk_upsert_quote_history([
            {"isin": self.OTHER, "trade_date": d, "close_price": 5, "quantity": q, "turnover": q * 5}
            for d, q in (("20260810", 4), ("20260814", 4), ("20260817", 4), ("20260818", 0))])

    def test_past_days_newest_first_and_what_is_only_likely_is_kept_apart(self, store):
        assert catalogue_market_store.missing_minutes(10) == {"days": 0, "items": []}
        self._fill()
        # Not today, not 10.08 (nothing was collected yet), not 18.08 (nobody traded).
        first = {"date": "20260817", "isins": [], "unconfirmed": [self.OTHER]}
        second = {"date": "20260814", "isins": [ISIN], "unconfirmed": [self.OTHER]}
        assert catalogue_market_store.missing_minutes(10) == {"days": 2, "items": [first, second]}
        assert catalogue_market_store.missing_minutes(1, 1) == {"days": 2, "items": [second]}

    def test_only_an_administrator_reads_it_with_tickers(self, store, monkeypatch):
        import securities_catalog
        import server.auth.access as access
        from types import SimpleNamespace

        self._fill()
        monkeypatch.setattr(securities_catalog, "get_securities_map",
                            lambda: {"HMKB": {"isin": ISIN}})
        client, path = TestClient(api.app), "/api/admin/minutes/missing"
        assert client.get(path).status_code == 401
        monkeypatch.setitem(api.app.dependency_overrides, access._require_user,
                            lambda: SimpleNamespace(id=7, email="reader@example.test"))
        monkeypatch.setattr(access, "_admin_role", lambda user: None)
        assert client.get(path).status_code == 403
        monkeypatch.setattr(access, "_admin_role", lambda user: "administrator")
        # A security without a ticker on the site is still named.
        assert client.get(path).json() == {"ok": True, "days": 2, "offset": 0, "limit": 30, "items": [
            {"date": "2026-08-17", "tickers": [], "unconfirmed": [self.OTHER]},
            {"date": "2026-08-14", "tickers": ["HMKB"], "unconfirmed": [self.OTHER]}]}
        assert [i["date"] for i in client.get(path + "?offset=1").json()["items"]] == ["2026-08-14"]
        assert client.get(path + "?offset=-1").status_code == 422
