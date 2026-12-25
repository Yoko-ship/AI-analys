"""«Список сплитов» of uzse.uz as the source of splits (catalogue/exchange_splits.py).

The exchange lists URTS (UZ7043200003) as 25.11.2024 with a coefficient of 5.0000. The
register in corporate_actions.py had the same event typed in by hand under its first session
on the new count, 26.11.2024, so the two must be read as one event and a split nobody typed
in must arrive by itself.
"""
from __future__ import annotations

import asyncio
import pickle
from datetime import datetime
from types import SimpleNamespace

import pytest
import requests
from fastapi.testclient import TestClient

import api
import catalogue.exchange_splits as exchange_splits
import catalogue.market_store as market_store
import catalogue.storage as storage
import collectors.financials.delivery as delivery
import collectors.financials.market as collector
import corporate_actions
import market_audit
import server.auth.access as auth_access
import uzse_quotes as uq

URTS, NEW, NEW_ISIN = "UZ7043200003", "NEWS", "UZ7000000099"


@pytest.fixture(autouse=True)
def catalogue(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "_catalog_db_path", lambda: str(tmp_path / "catalog.db"))


def price(day, close, change=None, isin=NEW_ISIN, quantity=10.0):
    return {"isin": isin, "trade_date": day, "close_price": close, "change_value": change,
            "quantity": quantity, "turnover": close * quantity}


def listed(*items, ticker=NEW, isin=NEW_ISIN):
    return {"isin": isin, "ticker": ticker, "items": [{"date": d, "ratio": r} for d, r in items]}


def load(splits, prices=()):
    market_store.bulk_upsert_quote_history(list(prices))
    exchange_splits.store(splits)
    exchange_splits.refresh()


def closes(ticker, *points):
    rows, _ = corporate_actions.adjust_history([{"date": d, "close": c} for d, c in points], ticker)
    return [r["close"] for r in rows]


class TestOneEventFromTwoSources:
    def test_urts_is_restated_once(self):
        load([listed(("2024-11-25", 5.0), ticker="URTS", isin=URTS)],
             [price("20241118", 15399.0, isin=URTS), price("20241126", 3175.0, isin=URTS)])
        assert closes("URTS", ("2024-11-18", 15399.0), ("2024-11-26", 3175.0)) == [pytest.approx(3079.8), 3175.0]
        assert [a.ex_date for a in corporate_actions.actions_for("URTS")] == ["2024-11-26"]

    @pytest.mark.parametrize("ticker,isin,items,total", [
        # Either redenomination and issue apart, the redenomination alone, or both as one line.
        ("ALSM", "UZ7045320007", [("2025-05-19", 2.0), ("2025-09-26", 1.5)], 3),
        ("ALSM", "UZ7045320007", [("2025-10-07", 3.0)], 3),
        ("ALKB", "UZ7044760005", [("2024-08-21", 121.0)], 205),
        ("ALKB", "UZ7044760005", [("2024-08-21", 121.0), ("2024-09-26", 1.6942)], 205),
        # Two equal events three months apart stay two.
        ("AGMKP", "UZ700055K015", [("2021-11-26", 2.0), ("2022-02-24", 2.0)], 4),
    ])
    def test_the_register_is_never_applied_twice(self, ticker, isin, items, total):
        before = corporate_actions.actions_for(ticker)
        load([listed(*items, ticker=ticker, isin=isin)])
        assert corporate_actions.actions_for(ticker) == before
        assert closes(ticker, ("2021-01-05", 1000.0)) == [pytest.approx(1000 / total)]
        assert not corporate_actions.unrestated_splits()

    def test_a_date_months_away_is_the_same_event_when_nothing_traded_between(self):
        """Alskom did not trade from 03.04.2025 to 07.10.2025: which day of those the
        exchange writes down changes no price."""
        isin = "UZ7045320007"
        load([listed(("2025-07-20", 2.0), ticker="ALSM", isin=isin)],
             [price("20250403", 1495.0, isin=isin), price("20251007", 897.0, isin=isin)])
        assert closes("ALSM", ("2025-04-03", 1495.0)) == [pytest.approx(1495 / 3)]
        assert not corporate_actions.unrestated_splits()


class TestASplitNobodyTypedIn:
    PRICES = [price("20261110", 16500.0, 0.0), price("20261111", 9789.0, 1539.0), price("20261112", 9900.0, 111.0)]

    def test_the_reference_reset_names_the_first_session(self):
        load([listed(("2026-11-09", 2.0))], self.PRICES)
        (action,) = corporate_actions.actions_for(NEW)
        assert (action.ex_date, action.ratio, action.kind) == ("2026-11-11", 2.0, "split")
        assert action.source == f"https://uzse.uz/isu_infos/STK?isu_cd={NEW_ISIN}"
        assert closes(NEW, ("2026-11-10", 16500.0), ("2026-11-11", 9789.0)) == [8250.0, 9789.0]
        # The archive does not always name the ticker.
        assert corporate_actions.resolve_ticker(None, NEW_ISIN) == NEW

    def test_the_price_alone_confirms_when_the_session_states_no_reference(self):
        load([listed(("2026-11-10", 5.0))], [price("20261103", 15399.0), price("20261111", 3175.0)])
        assert [a.ex_date for a in corporate_actions.actions_for(NEW)] == ["2026-11-11"]

    def test_a_consolidation_raises_the_earlier_prices(self):
        load([listed(("2026-11-10", 0.1))], [price("20261103", 10.0), price("20261111", 98.0)])
        assert closes(NEW, ("2026-11-03", 10.0)) == [100.0]

    def test_two_events_inside_one_suspension_are_judged_together(self):
        load([listed(("2026-05-19", 2.0), ("2026-09-26", 1.5))],
             [price("20260403", 900.0), price("20261007", 330.0, 30.0)])
        assert [a.ex_date for a in corporate_actions.actions_for(NEW)] == ["2026-10-07"] * 2
        assert closes(NEW, ("2026-04-03", 900.0)) == [300.0]

    @pytest.mark.parametrize("prices", [
        # The price ran through it: shares sold for money, or a coefficient we cannot place.
        [price("20261110", 1000.0, 0.0), price("20261111", 990.0, -10.0)],
        # A limit-down day is a fall, not a split.
        [price("20261110", 1000.0, 0.0), price("20261111", 800.0, -200.0)],
        # The step belongs to another time.
        [price("20260110", 1000.0), price("20260112", 500.0), price("20261110", 500.0), price("20261111", 501.0)],
        [],
    ])
    def test_unconfirmed_is_listed_and_changes_no_price(self, prices):
        load([listed(("2026-11-10", 2.0))], prices)
        assert corporate_actions.actions_for(NEW) == ()
        assert closes(NEW, ("2026-11-10", 1000.0)) == [1000.0]
        (split,) = corporate_actions.unrestated_splits()
        assert (split.ticker, split.date, split.ratio) == (NEW, "2026-11-10", 2.0)

    def test_half_a_suspension_is_not_restated(self):
        """1 495 → 897 fits 2 on its own, but the exchange lists 2 and 1.5 for that gap."""
        load([listed(("2026-05-19", 2.0), ("2026-09-26", 1.5))],
             [price("20260403", 1495.0), price("20261007", 897.0)])
        assert corporate_actions.actions_for(NEW) == ()
        assert len(corporate_actions.unrestated_splits()) == 2


class TestAgainstRealEvents:
    """The prices around the register's own events, as printed (tests/test_corporate_actions.py):
    would the rule have found each one had nobody typed it in?"""

    @pytest.mark.parametrize("ratio,before,after", [
        (3, ("20230811", 162.0), ("20230822", 58.0)), (2, ("20240207", 61.0), ("20240215", 32.23)),      # HMKB
        (2, ("20240207", 58.79), ("20240215", 30.71)), (5, ("20241118", 15399.0), ("20241126", 3175.0)),  # HMKBP, URTS
        (3, ("20260420", 5760.0), ("20260421", 2880.0)), (3, ("20260420", 5000.0), ("20260421", 2439.99)),  # UZTL, UZTLP
        (2, ("20250521", 3.57), ("20250528", 2.14)), (2, ("20260824", 16500.0), ("20260825", 9789.0)),    # CBSK, TRSB
        (2, ("20211126", 15000.0), ("20211129", 9701.0)), (2, ("20220217", 19000.0), ("20220225", 11510.0)),  # AGMKP
        (11, ("20220421", 76544.0), ("20220422", 15002.0)), (11, ("20220420", 36039.62), ("20220422", 4800.0)),  # UZMK, UZMKP
    ])
    def test_found_by_the_price_alone(self, ratio, before, after):
        load([listed((f"{after[0][:4]}-{after[0][4:6]}-{after[0][6:]}", ratio))], [price(*before), price(*after)])
        assert [a.ex_date.replace("-", "") for a in corporate_actions.actions_for(NEW)] == [after[0]]

    def test_kafolat_fell_less_than_a_session_allows_so_only_the_register_knows_it(self):
        prices = [("20230915", 209.0), ("20230918", 169.5)]
        load([listed(("2023-09-18", 2.0))], [price(*p) for p in prices])
        assert corporate_actions.actions_for(NEW) == ()
        load([listed(("2023-09-18", 2.0), ticker="KFSK", isin="UZ7001100005")],
             [price(*p, isin="UZ7001100005") for p in prices])
        assert [a.ex_date for a in corporate_actions.actions_for("KFSK")] == ["2023-09-18"]


class TestTheStoredList:
    def rows(self):
        return [(r["isin"], r["split_date"], r["ratio"]) for r in exchange_splits.read()]

    def test_a_reading_replaces_the_security_and_repeats_without_change(self):
        exchange_splits.store([listed(("2026-11-10", 2.0)), listed(("2024-11-25", 5.0), ticker="URTS", isin=URTS)])
        for _ in range(2):
            exchange_splits.store([listed(("2026-11-09", 2.0), ("2020-01-10", 3.0))])
        assert self.rows() == [(NEW_ISIN, "2020-01-10", 3.0), (NEW_ISIN, "2026-11-09", 2.0), (URTS, "2024-11-25", 5.0)]

    def test_an_empty_reading_erases_nothing(self):
        exchange_splits.store([listed(("2026-11-10", 2.0))])
        exchange_splits.store([listed()])
        assert self.rows() == [(NEW_ISIN, "2026-11-10", 2.0)]

    def test_an_unreadable_store_keeps_what_is_known(self, monkeypatch):
        load([listed(("2026-11-09", 2.0))], TestASplitNobodyTypedIn.PRICES)
        monkeypatch.setattr(exchange_splits, "read", lambda: (_ for _ in ()).throw(RuntimeError("locked")))
        assert exchange_splits.refresh_quietly() is False
        assert len(corporate_actions.actions_for(NEW)) == 1
        assert len(corporate_actions.actions_for("URTS")) == 1


class TestIngestion:
    @pytest.fixture
    def client(self, monkeypatch):
        monkeypatch.setitem(api.app.dependency_overrides, auth_access._require_admin, lambda: None)
        monkeypatch.setattr("server.audit.jobs._schedule_audit", lambda *a: None)
        return TestClient(api.app)

    def test_a_new_split_restates_the_site_at_once(self, client):
        import server.market.history as history
        market_store.bulk_upsert_quote_history(TestASplitNobodyTypedIn.PRICES)
        history._HISTORY_CACHE["x"] = (0.0, {})
        answer = client.post("/api/admin/quotes", json={"splits": [listed(("2026-11-09", 2.0))]}).json()
        assert (answer["ok"], answer["written"], answer.get("errors")) == (True, 1, None)
        assert len(corporate_actions.actions_for(NEW)) == 1
        assert history._HISTORY_CACHE == {}

    def test_the_session_after_the_split_confirms_it(self, client):
        """The list can name a split before the first session on the new count is stored."""
        market_store.bulk_upsert_quote_history(TestASplitNobodyTypedIn.PRICES[:1])
        client.post("/api/admin/quotes", json={"splits": [listed(("2026-11-09", 2.0))]})
        assert corporate_actions.actions_for(NEW) == ()
        client.post("/api/admin/quotes", json={"history": TestASplitNobodyTypedIn.PRICES[1:]})
        assert len(corporate_actions.actions_for(NEW)) == 1

    @pytest.mark.parametrize("bad", [{"date": "2026-11-09", "ratio": 0}, {"date": "2026-11-09", "ratio": -2},
                                     {"date": "09.11.2026", "ratio": 2}])
    def test_a_malformed_row_is_refused(self, client, bad):
        body = {"splits": [{"isin": NEW_ISIN, "ticker": NEW, "items": [bad]}]}
        assert client.post("/api/admin/quotes", json=body).status_code == 422

    def test_a_failed_write_is_reported(self, client, monkeypatch):
        monkeypatch.setattr(exchange_splits, "store", lambda rows: (_ for _ in ()).throw(RuntimeError("disk full")))
        answer = client.post("/api/admin/quotes", json={"splits": [listed(("2026-11-09", 2.0))]}).json()
        assert [e["stage"] for e in answer["errors"]] == ["exchange_splits"]


class TestCollection:
    """The table is read from the quote page the evening run already downloads; the
    exchange's separate page is asked only for what that page does not say."""

    @pytest.fixture
    def run(self, monkeypatch):
        posted, asked, receipts = [], [], []
        monkeypatch.setattr(delivery, "_post", lambda path, body: posted.append(body) or 0)
        monkeypatch.setattr(collector, "receipt", lambda stage, **kw: receipts.append((stage, kw["ok"])))

        def go(inline, pages=lambda isin: None, hour=21):
            monkeypatch.setattr(collector, "_now", lambda: datetime(2026, 12, 25, hour, 40))
            monkeypatch.setattr(uq, "fetch_splits", lambda isin, session=None: asked.append(isin) or pages(isin))
            collector.push_splits(inline)
            return [entry for body in posted for entry in body["splits"]], asked, receipts
        return go

    @staticmethod
    def found(items=None, ticker=NEW):
        return {"ticker": ticker, "items": items}

    def test_what_the_quote_page_lists_costs_no_request(self, run):
        sent, asked, receipts = run({URTS: self.found([{"date": "2024-11-25", "ratio": 5.0}], "URTS"),
                                     NEW_ISIN: self.found([])})
        assert sent == [listed(("2024-11-25", 5.0), ticker="URTS", isin=URTS)]
        assert asked == [] and receipts == []

    def test_the_rest_is_read_over_a_working_week(self, run, monkeypatch):
        inline = {f"UZ70000000{n:02d}": self.found(ticker=f"T{n}") for n in range(20)}
        seen = []
        for day in range(21, 26):
            monkeypatch.setattr(collector, "_now", lambda day=day: datetime(2026, 12, day, 21, 40))
            seen.append(set(collector._splits_due(inline)))
        assert [len(s) for s in seen] == [4] * 5
        assert set().union(*seen) == set(inline)

    def test_the_separate_page_is_read_only_in_the_evening(self, run):
        inline = {f"UZ70000000{n:02d}": self.found(ticker=f"T{n}") for n in range(20)}
        assert run(inline, hour=16) == ([], [], [])
        sent, asked, _ = run(inline, pages=lambda isin: [{"date": "2026-11-10", "ratio": 2.0}])
        assert [s["isin"] for s in sent] == asked and len(asked) == 4

    def test_a_silent_exchange_is_left_alone_and_said_so(self, run):
        inline = {f"UZ7000000{n:03d}": self.found(ticker=f"T{n}") for n in range(100)}
        sent, asked, receipts = run(inline)
        assert sent == [] and len(asked) == 5
        assert receipts == [("uzse.uz/splits", False)]

    def test_the_quote_run_sends_its_splits_after_the_prices(self, monkeypatch):
        posted = []

        def quotes(targets, *, splits, **kw):
            splits[URTS] = self.found([{"date": "2024-11-25", "ratio": 5.0}], "URTS")
            return [{"isin": URTS, "trade_date": "20261225", "close_price": 13399.0}]

        monkeypatch.setattr(uq, "fetch_session_quotes", quotes)
        monkeypatch.setattr(collector, "board_securities", lambda: [])
        monkeypatch.setattr(collector, "audit_board", lambda: 0)
        monkeypatch.setattr(delivery, "_post", lambda path, body: posted.append((path, sorted(body))) or 0)
        assert collector.push_quotes({URTS: {"market": "STK"}}) == 0
        assert [keys for path, keys in posted if path == "/api/admin/quotes"] == [["history", "rows"], ["rows", "splits"]]

    def test_a_failure_never_reaches_the_quotes(self, run, monkeypatch):
        monkeypatch.setattr(delivery, "_post", lambda *a: (_ for _ in ()).throw(requests.ConnectionError("down")))
        collector.push_splits({URTS: self.found([{"date": "2024-11-25", "ratio": 5.0}], "URTS")})


def test_the_audit_names_a_split_whose_prices_are_not_restated():
    history = {NEW_ISIN: [price("20261110", 1000.0, 0.0), price("20261111", 990.0, -10.0)]}
    load([listed(("2026-11-11", 2.0), ("2019-02-01", 3.0))], history[NEW_ISIN])
    check = market_audit.splits_check(history)
    assert (check["ok"], check["blocking"], check["offenders"]) == (False, False, ["NEWS 2026-11-11 ×2"])
    corporate_actions.use_exchange_splits({})
    assert market_audit.splits_check(history)["ok"] is True


def test_the_app_starts_with_the_stored_splits(monkeypatch):
    from server import lifecycle
    calls = []
    monkeypatch.setattr(exchange_splits, "refresh_quietly", lambda: calls.append(1) or True)
    monkeypatch.setattr(lifecycle, "_start_task", lambda app, coroutine, name: coroutine.close())
    asyncio.run(lifecycle._on_startup(SimpleNamespace(state=SimpleNamespace())))
    assert calls == [1]


def test_another_process_restates_by_the_same_list(monkeypatch):
    """Issuers' reports are read in processes of their own (server/parallel.py), which
    start with the register alone."""
    from server import parallel
    split = corporate_actions.ExchangeSplit(NEW, NEW_ISIN, "2026-11-10", 2.0, ex_date="2026-11-11")
    corporate_actions.use_exchange_splits({NEW: (split,)})

    class Pool:
        def __init__(self, count, mp_context, initializer, initargs):
            arguments = pickle.loads(pickle.dumps(initargs))
            corporate_actions.use_exchange_splits({})
            initializer(*arguments)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def submit(self, *call):
            return SimpleNamespace(result=lambda: call[0](*call[1:]))

    monkeypatch.setattr(parallel, "ProcessPoolExecutor", Pool)
    monkeypatch.setattr(parallel, "workers", lambda jobs: 2)
    monkeypatch.setattr(parallel.os, "nice", lambda by: by)
    assert [len(actions) for actions, _ in parallel.each(corporate_actions.actions_for, [NEW, "URTS"])] == [1, 1]
