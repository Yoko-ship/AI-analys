"""Off-listing («Вне листинга», market SMS) sessions from openinfo.

The fixtures are the exchange's own publication for 07.12.2026, read after the
session closed: the screener's daily snapshot (102 securities) and every trade of
that day (1937 of a stated count of 1937).

What the tests pin:

* the screener is the day's figures, and a day rebuilt from the trade feed must
  reproduce it exactly — close is the HIGHEST-ID trade, not the latest
  ``trade_time`` (several trades share a second);
* the trade feed's pagination drops and repeats rows at page boundaries, and a
  re-read at the same page size drops the same rows, so a day is complete only
  when its unique trade ids reach the stated count; a day that cannot be
  completed is refused, never banked short;
* OTC sessions live in their own table: the listed board, its quotes and its
  history are read unfiltered by many endpoints, so an OTC row there would
  appear on the shares board.
"""
from __future__ import annotations

from datetime import date
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import api
from conftest import sign_in
import catalogue.market_store as market_store
import catalogue.otc_store as otc_store
import collectors.openinfo.otc as otc
import server.auth.access as access

FIXTURES = Path(__file__).with_name("fixtures") / "openinfo"


def screener_raw() -> list[dict]:
    return json.loads((FIXTURES / "otc_screener_sms_20261207.json").read_text(encoding="utf-8"))


def trades_raw() -> list[dict]:
    data = json.loads((FIXTURES / "otc_trades_20261207.json").read_text(encoding="utf-8"))
    return [dict(zip(data["columns"], row)) for row in data["rows"]]


def paged(rows: list[dict], params: dict, *, drop: set | None = None, repeat: bool = False) -> dict:
    """One page of a DRF-style listing, optionally losing rows like the live feed."""
    size = int(params["page_size"])
    page = int(params.get("page") or 1)
    chunk = rows[(page - 1) * size: page * size]
    if drop:
        chunk = [r for r in chunk if r["id"] not in drop]
    if repeat and page > 1:
        chunk = [rows[(page - 1) * size - 1], *chunk[1:]]
    return {"count": len(rows), "current_page": page, "page_size": size,
            "has_next": page * size < len(rows), "results": chunk}


@pytest.fixture
def store(monkeypatch, tmp_path):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.db"))
    return otc_store


# --- the screener is the day's figures --------------------------------------------------

def test_screener_rows_carry_the_exchange_snapshot_of_the_day():
    rows = otc.sessions_from_screener(screener_raw())
    assert len(rows) == 102
    first = next(r for r in rows if r["isin"] == "UZ7044590006")
    assert first["trade_date"] == "20261207"
    assert first["market"] == "SMS"
    assert first["close_price"] == 19000.0
    assert first["quantity"] == 22.0 and first["turnover"] == 418000.0
    assert first["last_trade_id"] == 984733
    assert first["source"] == "screener"
    moved = next(r for r in rows if r["change_value"] == -1389.33)
    assert moved["prev_close"] == pytest.approx(moved["close_price"] + 1389.33)


def test_a_day_rebuilt_from_trades_reproduces_the_screener_for_every_security():
    # Real data: all 102 securities, every figure, the screener's own last trade id.
    rebuilt = {r["isin"]: r for r in otc.sessions_from_trades(trades_raw())}
    published = otc.sessions_from_screener(screener_raw())
    assert set(rebuilt) == {r["isin"] for r in published}
    for row in published:
        mine = rebuilt[row["isin"]]
        for field in ("trade_date", "close_price", "high_price", "low_price", "quantity", "last_trade_id"):
            assert mine[field] == pytest.approx(row[field]), (row["isin"], field)
        assert mine["turnover"] == pytest.approx(row["turnover"], abs=0.5)
        assert mine["source"] == "trades" and mine["trade_count"] >= 1


def test_close_is_the_highest_id_trade_not_the_latest_time():
    trades = [
        {"id": 10, "stock": "UZ0000000001", "trade_time": "2026-12-07T15:00:00", "quantity": 1, "price": 100.0, "volume": 100.0},
        {"id": 12, "stock": "UZ0000000001", "trade_time": "2026-12-07T14:59:59", "quantity": 2, "price": 90.0, "volume": 180.0},
        {"id": 11, "stock": "UZ0000000001", "trade_time": "2026-12-07T15:00:00", "quantity": 1, "price": 120.0, "volume": 120.0},
    ]
    (row,) = otc.sessions_from_trades(trades)
    assert row["close_price"] == 90.0 and row["last_trade_id"] == 12
    assert (row["high_price"], row["low_price"], row["quantity"], row["trade_count"]) == (120.0, 90.0, 4, 3)


def test_trades_from_two_days_make_two_sessions():
    trades = [
        {"id": 1, "stock": "UZ0000000001", "trade_time": "2026-12-04T11:00:00", "quantity": 1, "price": 10.0, "volume": 10.0},
        {"id": 2, "stock": "UZ0000000001", "trade_time": "2026-12-07T11:00:00", "quantity": 1, "price": 11.0, "volume": 11.0},
    ]
    assert sorted(r["trade_date"] for r in otc.sessions_from_trades(trades)) == ["20261204", "20261207"]


# --- reading the feed completely ----------------------------------------------------------

def test_day_read_fills_the_pagination_gap_with_another_page_size():
    trades = trades_raw()
    lost = {trades[100]["id"], trades[777]["id"]}
    sizes = []

    def get(path, params):
        assert path == otc.TRADES_PATH
        assert (params["start_date"], params["end_date"]) == ("2026-12-07", "2026-12-08")
        sizes.append(params["page_size"])
        # The live feed loses the same rows on every read at one page size.
        if params["page_size"] == otc.PAGE_SIZES[0]:
            return paged(trades, params, drop=lost, repeat=True)
        return paged(trades, params)

    got = otc.read_day_trades(get, date(2026, 12, 7))
    assert len(got) == len(trades) == 1937
    assert len({t["id"] for t in got}) == 1937
    assert set(sizes) == set(otc.PAGE_SIZES[:2])


def test_a_day_that_cannot_be_completed_is_refused():
    trades = trades_raw()

    def get(path, params):
        return paged(trades, params, drop={trades[5]["id"]})

    with pytest.raises(otc.IncompleteRead):
        otc.read_day_trades(get, date(2026, 12, 7))


def test_a_short_screener_read_is_refused():
    rows = screener_raw()

    def get(path, params):
        assert path == otc.SCREENER_PATH and params["mkt_id"] == "SMS"
        return paged(rows, params, drop={rows[3]["id"]})

    with pytest.raises(otc.IncompleteRead):
        otc.read_screener(get)


def test_screener_read_collects_every_page():
    rows = screener_raw()
    got = otc.read_screener(lambda path, params: paged(rows, params))
    assert len(got) == 102


# --- tickers ------------------------------------------------------------------------------

def test_tickers_come_from_the_exchange_card_and_are_asked_once_per_isin():
    asked = []

    def get(path, params):
        asked.append(params["isu_cd"])
        return {"name": "<X>", "ticker": "JMSK" if params["isu_cd"] == "UZ7044590006" else "", "results": []}

    rows = [{"isin": "UZ7044590006"}, {"isin": "UZ7044590006"}, {"isin": "UZ0000000009"}]
    otc.attach_tickers(get, rows)
    assert asked == ["UZ7044590006", "UZ0000000009"]
    assert [r.get("ticker") for r in rows] == ["JMSK", "JMSK", None]


def test_a_failing_ticker_lookup_leaves_the_row_without_a_ticker():
    def get(path, params):
        raise RuntimeError("boom")

    rows = [{"isin": "UZ7044590006"}]
    otc.attach_tickers(get, rows)
    assert rows[0].get("ticker") is None


# --- storage ------------------------------------------------------------------------------

def test_otc_sessions_never_reach_the_listed_quotes_or_history(store):
    store.upsert_sessions(otc.sessions_from_screener(screener_raw()))
    assert market_store.get_all_quotes() == {}
    assert market_store.get_quote_history(["UZ7044590006"], 30) in ({}, {"UZ7044590006": []})
    assert len(store.get_session()["rows"]) == 102


def test_the_screener_wins_over_a_trades_rebuild_of_the_same_day(store):
    screener = next(r for r in otc.sessions_from_screener(screener_raw()) if r["isin"] == "UZ7044590006")
    store.upsert_sessions([{**screener, "ticker": "JMSK"}])
    store.upsert_sessions([{**screener, "source": "trades", "close_price": 1.0, "change_value": None,
                            "ticker": None, "trade_count": 22}])
    (row,) = store.get_session()["rows"]
    assert row["close_price"] == 19000.0 and row["source"] == "screener"
    assert row["ticker"] == "JMSK"
    assert row["trade_count"] == 22  # what the screener does not state, the rebuild may add
    store.upsert_sessions([{**screener, "close_price": 19100.0, "ticker": None}])
    (row,) = store.get_session()["rows"]
    assert row["close_price"] == 19100.0 and row["ticker"] == "JMSK"


def test_a_rebuilt_day_is_measured_from_the_previous_stored_session(store):
    base = {"isin": "UZ0000000001", "market": "SMS", "source": "trades", "quantity": 1, "turnover": 10}
    store.upsert_sessions([
        {**base, "trade_date": "20261203", "close_price": 10.0},
        {**base, "trade_date": "20261204", "close_price": 12.5},
    ])
    session = store.get_session("20261204")
    (row,) = session["rows"]
    assert row["prev_close"] == 10.0 and row["prev_close_date"] == "20261203"
    assert row["change_value"] == pytest.approx(2.5) and row["change_percent"] == pytest.approx(25.0)
    assert session["trade_date"] == "20261204" and session["sessions"][:2] == ["20261204", "20261203"]
    (first,) = store.get_session("20261203")["rows"]
    assert first["change_value"] is None and first["prev_close"] is None
    assert [p["close_price"] for p in store.get_history("UZ0000000001", 3650)] == [10.0, 12.5]


def test_latest_session_is_the_default(store):
    base = {"isin": "UZ0000000001", "market": "SMS", "source": "trades", "close_price": 1.0}
    store.upsert_sessions([{**base, "trade_date": "20261203"}, {**base, "isin": "UZ0000000002", "trade_date": "20261207"}])
    session = store.get_session()
    assert session["trade_date"] == "20261207"
    assert [r["isin"] for r in session["rows"]] == ["UZ0000000002"]


def test_rows_without_isin_or_date_are_ignored(store):
    assert store.upsert_sessions([{"isin": "", "trade_date": "20261207"}, {"isin": "UZ1", "trade_date": ""}]) == 0


# --- collection run -----------------------------------------------------------------------

def test_collect_banks_the_screener_and_rebuilds_recent_days_skipping_incomplete_ones():
    screener, trades = screener_raw(), trades_raw()

    def get(path, params):
        if path == otc.SCREENER_PATH:
            return paged(screener, params)
        if path == otc.CARD_PATH:
            return {"ticker": "", "results": []}
        day = params["start_date"]
        if day == "2026-12-05":
            return paged(trades, params, drop={trades[0]["id"]})  # never completes
        if day == "2026-12-04":
            moved = [{**t, "trade_time": t["trade_time"].replace("2026-12-07", "2026-12-04")} for t in trades[:50]]
            return paged(moved, params)
        return paged([], params)

    asked_days = []
    inner = get

    def get(path, params):
        if path == otc.TRADES_PATH:
            asked_days.append(params["start_date"])
        return inner(path, params)

    result = otc.collect(get, today=date(2026, 12, 7), days_back=3)
    # Today is rebuilt too: the screener states no trade count.
    assert {"2026-12-07", "2026-12-04"} <= set(asked_days)
    days = {r["trade_date"] for r in result["rows"]}
    assert "20261207" in days and "20261204" in days
    assert result["skipped"] == ["2026-12-05"]
    assert all(r["market"] == "SMS" for r in result["rows"])
    screener_today = [r for r in result["rows"] if r["trade_date"] == "20261207"]
    assert len(screener_today) == 102 and {r["source"] for r in screener_today} == {"screener"}


# --- HTTP ---------------------------------------------------------------------------------

def test_otc_board_is_for_administrators_only(store, monkeypatch):
    store.upsert_sessions(otc.sessions_from_screener(screener_raw()))
    sign_in(monkeypatch, SimpleNamespace(id=1, email='reader@example.test', email_verified=True))
    monkeypatch.setattr(access, '_admin_role', lambda user: None)
    client = TestClient(api.app)
    assert client.get('/api/market/otc').status_code == 403
    monkeypatch.setattr(access, '_admin_role', lambda user: 'administrator')
    response = client.get('/api/market/otc')
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["trade_date"] == "20261207" and body["market"] == "SMS"
    assert len(body["rows"]) == 102
    history = client.get('/api/market/otc/UZ7044590006/history')
    assert history.status_code == 200 and history.json()["points"][0]["close_price"] == 19000.0
    assert client.get('/api/market/otc?date=2026-12-07').status_code == 400


def test_otc_push_needs_the_machine_secret(store, monkeypatch):
    monkeypatch.setenv("ADMIN_API_SECRET", "unit-secret")
    client = TestClient(api.app)
    rows = otc.sessions_from_screener(screener_raw())[:3]
    assert client.post('/api/admin/otc', json={"rows": rows}).status_code == 401
    response = client.post('/api/admin/otc', json={"rows": rows}, headers={"X-Admin-Secret": "unit-secret"})
    assert response.status_code == 200, response.text
    assert response.json()["upserted"] == 3
    assert len(store.get_session()["rows"]) == 3


# --- push step ----------------------------------------------------------------------------

def test_push_reports_a_failed_delivery_and_tolerates_refused_days(monkeypatch):
    import collectors.financials.otc_push as push
    sent = []
    monkeypatch.setattr(push, "_reader", lambda: None)
    monkeypatch.setattr(push.otc, "collect", lambda get, **kw: {
        "rows": otc.sessions_from_screener(screener_raw()), "skipped": ["2026-12-05"]})
    monkeypatch.setattr(push.collectors_financials_delivery, "_stamp_step", lambda *a: sent.append(("stamp", a)))
    monkeypatch.setattr(push.collectors_financials_delivery, "_post", lambda path, body: sent.append(path) or 0)
    assert push.push_otc() == 0
    assert sent[0] == "/api/admin/otc" and sent[1] == ("stamp", ("otc", "20261207"))
    monkeypatch.setattr(push.collectors_financials_delivery, "_post", lambda path, body: 1)
    assert push.push_otc() == 1


def test_trades_only_run_includes_the_otc_step_unless_switched_off(monkeypatch):
    import sys
    import collectors.financials.cli as cli
    calls = []
    monkeypatch.setattr(cli.collectors_financials_trading, "push_trade_stats", lambda: calls.append("trades") or 0)
    monkeypatch.setattr(cli.collectors_financials_otc, "push_otc", lambda: calls.append("otc") or 0)
    monkeypatch.setattr(cli.collectors_financials_delivery, "push_heartbeat", lambda status: None, raising=False)
    monkeypatch.setattr(cli.collectors_financials_trading, "fill_minute_history", lambda *run: 0)
    monkeypatch.setattr(cli.collectors_financials_trading, "borrow_recent_minutes", lambda *run: 0)
    monkeypatch.setattr(sys, "argv", ["collector_financials.py", "--trades-only"])
    cli.main()
    assert calls[:2] == ["trades", "otc"]
    calls.clear()
    monkeypatch.setattr(sys, "argv", ["collector_financials.py", "--trades-only", "--no-otc"])
    cli.main()
    assert "otc" not in calls
