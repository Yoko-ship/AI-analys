"""The board moves during the session from uzse.uz's own ticker strip.

Every uzse.uz page carries a strip with each listed share's previous close, the
date of its last trade and that trade's price. One read of it is the whole
board's live state; openinfo posts the session's conclusions only hours after
the close. The fixture is the strip captured verbatim on 21.12.2026 at 16:10
Tashkent: 74 shares, every one of them twice, because the strip is a carousel
that repeats itself.

A live price is a last print, not a session: it goes to the one last-trade row
each security has, and the day's official quote replaces it on the board, so a
share never shows two prices from two parsers.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import requests

import uzse_access
import uzse_live
from collectors.financials import delivery, trading

FIXTURE = Path(__file__).parent / "fixtures" / "uzse_ticker_strip.html"
TASHKENT = timezone(timedelta(hours=5))
SEEN_AT = datetime(2026, 12, 21, 16, 10, 56, tzinfo=TASHKENT)
ALKB, AGMKP, TRSBP, UQEQ, INFB = ("UZ7044760005", "UZ700055K015", "UZ703348K011",
                                  "UZ7042540003", "UZ7055560005")


@pytest.fixture
def page():
    return FIXTURE.read_text(encoding="utf-8")


def _prints(html, seen_at=SEEN_AT):
    return {p["isin"]: p for p in uzse_live.parse_ticker_strip(html, seen_at=seen_at)}


def test_each_share_is_read_once_although_the_strip_lists_it_twice(page):
    assert page.count('class="ticker-item"') == 148
    rows = uzse_live.read_ticker_strip(page)
    assert len(rows) == 74 == len({r["isin"] for r in rows})


def test_a_share_that_traded_today_gives_its_last_price_against_the_previous_close(page):
    prints = _prints(page)
    assert prints[ALKB] == {"isin": ALKB, "ticker": "ALKB", "market": "STK", "price": 2.41,
                            "reference_price": 2.49, "traded_at": SEEN_AT.isoformat()}
    assert (prints[AGMKP]["price"], prints[AGMKP]["reference_price"]) == (29995.73, 29899)
    assert len(prints) == 68


def test_a_share_whose_last_trade_is_older_than_today_is_left_to_the_official_quote(page):
    prints = _prints(page)
    for isin in (TRSBP, UQEQ, INFB):  # 18.12, 17.12, 24.12.2020
        assert isin not in prints
    # The next morning the same page is yesterday's news: nothing to push.
    assert _prints(page, SEEN_AT + timedelta(days=1)) == {}


def test_copies_that_disagree_are_not_published(page):
    first = page.index("2.41", page.index("isu_cd=" + ALKB))
    altered = page[:first] + "2.47" + page[first + 4:]
    assert ALKB in {r["isin"] for r in uzse_live.read_ticker_strip(altered)} - set(_prints(altered))
    assert len(_prints(altered)) == 67


def test_a_change_that_does_not_add_up_is_not_published(page):
    # ALKB: last 2.41, previous close 2.49, shown change ▼ 0.08 — twice.
    altered = page.replace("0.08", "0.09")
    assert ALKB not in _prints(altered)


def test_a_page_without_the_strip_is_an_error_not_a_quiet_day():
    with pytest.raises(uzse_live.StripMissing):
        uzse_live.parse_ticker_strip("<html><body>Технические работы</body></html>", seen_at=SEEN_AT)


class _Response:
    def __init__(self, text):
        self.text, self.status_code = text, 200

    def raise_for_status(self):
        pass


@pytest.fixture(autouse=True)
def _no_openinfo(monkeypatch):
    """No test reaches openinfo; one that wants session totals states them."""
    def offline(*args, **kwargs):
        raise requests.ConnectionError("openinfo is not part of this test")
    monkeypatch.setattr(trading.archive_market, "_json_get", offline)


def test_live_board_reads_one_page_and_pushes_last_prints_only(page, monkeypatch):
    asked, posted = [], []

    class Session:
        def get(self, url, **kwargs):
            asked.append(url)
            return _Response(page)

    monkeypatch.setenv("UZSE_ENABLED", "1")
    monkeypatch.setattr(uzse_live, "_session", Session)
    monkeypatch.setattr(uzse_live, "_now", lambda: SEEN_AT)
    monkeypatch.setattr(delivery, "_post", lambda path, body: posted.append((path, body)) or 0)
    assert trading.push_uzse_live_prints() == 0
    assert asked == ["https://uzse.uz/?locale=ru"]
    (path, body), (stamp_path, stamp) = posted
    # Only the last-print slot: a live price never writes a session quote, its
    # history or hourly bars, which the evening pass owns.
    assert path == "/api/admin/quotes" and set(body) == {"last_trades"}
    assert len(body["last_trades"]) == 68
    # Then the step's own stamp: the header's quote time, and /api/coverage.
    assert stamp_path == "/api/admin/facts"
    assert {r["field"]: r["value"] for r in stamp["rows"]}["live_prints_last_day"] == "20261221"


def test_a_failed_push_is_not_stamped_as_a_price_read(page, monkeypatch):
    class Session:
        def get(self, url, **kwargs):
            return _Response(page)

    posted = []
    monkeypatch.setenv("UZSE_ENABLED", "1")
    monkeypatch.setattr(uzse_live, "_session", Session)
    monkeypatch.setattr(uzse_live, "_now", lambda: SEEN_AT)
    monkeypatch.setattr(delivery, "_post", lambda path, body: posted.append(path) or 2)
    assert trading.push_uzse_live_prints() == 2
    assert posted == ["/api/admin/quotes"]


def test_live_board_does_nothing_while_uzse_is_switched_off(monkeypatch):
    monkeypatch.setenv("UZSE_ENABLED", "0")
    monkeypatch.setattr(delivery, "_post", lambda *a: pytest.fail("nothing to push"))
    assert trading.push_uzse_live_prints() == 0


def test_an_unreachable_or_changed_page_fails_the_run(monkeypatch):
    class Down:
        def get(self, url, **kwargs):
            raise requests.ConnectionError("502")

    monkeypatch.setenv("UZSE_ENABLED", "1")
    monkeypatch.setattr(uzse_live, "_session", Down)
    monkeypatch.setattr(delivery, "_post", lambda *a: pytest.fail("nothing to push"))
    assert trading.push_uzse_live_prints() == 1

    class Changed:
        def get(self, url, **kwargs):
            return _Response("<html></html>")

    monkeypatch.setattr(uzse_live, "_session", Changed)
    assert trading.push_uzse_live_prints() == 1


def test_one_price_per_share_on_the_board_whichever_source_spoke(page, monkeypatch, tmp_path):
    from catalogue import market_store
    from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
    from server.market import board
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "market.db"))
    monkeypatch.setattr(board.settings, "UZSE_STOCK_API_BASE", "")
    # Friday's official close for ALKB: the reference the strip measures against.
    friday = {"isin": ALKB, "ticker": "ALKB", "market": "STK", "trade_date": "20261218",
              "close_price": 2.49, "prev_close": 2.5, "quantity": 10, "turnover": 24.9}
    market_store.bulk_upsert_quotes([friday])

    def post(prints):
        asyncio.run(api_admin_quotes(AdminQuotesRequest(last_trades=prints)))

    def rows():
        return [r for r in asyncio.run(board._build_board("stock"))["stocks"] if r["isin"] == ALKB]

    live = _prints(page)[ALKB]
    post([live])
    [row] = rows()
    assert (row["last_trade_date"], row["last_price"], row["close_price"]) == ("2026-12-21", 2.41, 2.49)
    # The official quote the print overlaid stays with the row: the home page
    # summarises the last closed session from it until today has statistics.
    friday_row = row["session_quote"]
    assert (friday_row["last_trade_date"], friday_row["quantity"]) == ("2026-12-18", 10)
    assert friday_row["last_price"] != 2.41
    # openinfo's confirmed print of an earlier trade arrives after the live read:
    # the share keeps one row and the newer price.
    post([{**live, "price": 2.45, "traded_at": "2026-12-21T15:59:58+05:00"}])
    [row] = rows()
    assert row["last_price"] == 2.41
    # A later live read moves it on; the day's official quote then takes over.
    post([{**live, "price": 2.40, "traded_at": "2026-12-21T16:15:00+05:00"}])
    assert [r["last_price"] for r in rows()] == [2.40]
    market_store.bulk_upsert_quotes([{**friday, "trade_date": "20261221", "close_price": 2.42,
                                      "prev_close": 2.49, "quantity": 900, "turnover": 2178}])
    [row] = rows()
    assert (row["last_trade_date"], row["last_price"], row["quantity"]) == ("2026-12-21", 2.42, 900)
    assert not row.get("last_trade_only") and "session_quote" not in row
    assert len(market_store.get_last_trades()) == 1


def test_a_print_never_adds_a_second_row_for_a_ticker_already_on_the_board(page, monkeypatch, tmp_path, caplog):
    # Aloqabank's issuer card files the bond UZ60447611B9 under ALKB, while the
    # exchange trades the share as UZ7044760005. Quotes already refuse to add a
    # row for a ticker the board shows; a last print must follow the same rule.
    from catalogue import market_store
    from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
    from server.market import board
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "market.db"))
    monkeypatch.setattr(board.settings, "UZSE_STOCK_API_BASE", "")
    market_store.bulk_upsert_quotes([{"isin": "UZ60447611B9", "ticker": "ALKB", "market": "STK",
                                      "trade_date": "20261218", "close_price": 2.49}])
    asyncio.run(api_admin_quotes(AdminQuotesRequest(last_trades=[_prints(page)[ALKB]])))
    stocks = asyncio.run(board._build_board("stock"))["stocks"]
    assert [r["isin"] for r in stocks if r.get("ticker") == "ALKB"] == ["UZ60447611B9"]
    # Left off, but said: the stale listing behind it is something to fix.
    assert "ALKB UZ7044760005" in caplog.text


@pytest.mark.parametrize("reference, close", [(20350.0, (20350.0, "2026-12-21")), (19999.0, (None, None))])
def test_the_previous_close_is_the_session_the_board_shows(monkeypatch, tmp_path, reference, close):
    # 22.12.2026, 10:20: 44 of 47 live prints showed no change. UZTL's row came
    # from the uzse mirror at its 21.12 close of 20 350 — the strip's reference —
    # while the stored quote still held 18.12's 20 696, and only the stored quote
    # was asked. The base of the day's move is whichever session the board shows
    # that closed at the reference; a reference matching none is still refused.
    from catalogue import market_store
    from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
    from server.market import board
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "market.db"))
    uztl = "UZ7041160007"
    market_store.bulk_upsert_quotes([{"isin": uztl, "ticker": "UZTL", "market": "STK", "trade_date": "20261218",
                                      "close_price": 20696, "prev_close": 21090, "quantity": 10, "turnover": 206960}])
    mirror = {"stocks": [{"isin": uztl, "ticker": "UZTL", "type": "stock", "share_type": "ordinary",
                          "last_price": 20350.0, "last_trade_date": "2026-12-21",
                          "close_price": 20350.0, "close_date": "2026-12-21", "volume": 88792728.01}]}

    class Mirror:
        def raise_for_status(self):
            pass

        def json(self):
            return mirror

    monkeypatch.setattr(board.settings, "UZSE_STOCK_API_BASE", "http://mirror.test")
    monkeypatch.setattr(board.requests, "get", lambda *args, **kwargs: Mirror())
    asyncio.run(api_admin_quotes(AdminQuotesRequest(last_trades=[{
        "isin": uztl, "ticker": "UZTL", "market": "STK", "price": 20400.0, "reference_price": reference,
        "traded_at": "2026-12-22T10:20:07+05:00"}])))
    [row] = [r for r in asyncio.run(board._build_board("stock"))["stocks"] if r["isin"] == uztl]
    assert (row["last_price"], row["last_trade_date"], row["last_trade_only"]) == (20400.0, "2026-12-22", True)
    assert (row["close_price"], row["close_date"]) == close


AGMKP_BOARDS = [
    # 21.12: the screener's running totals per board. T1 is a negotiated deal,
    # which the exchange's bulletin and the evening statistics leave out.
    {"isin_code": AGMKP, "market_id": "STK", "board_id": "G1", "trade_datetime": "2026-12-21T15:29:40.1",
     "trade_price": 29995.73, "trade_quantity": 120, "trade_volume": 3598000.5},
    {"isin_code": AGMKP, "market_id": "STK", "board_id": "T1", "trade_datetime": "2026-12-21T11:02:00",
     "trade_price": 25000, "trade_quantity": 100000, "trade_volume": 2500000000},
    # Friday's totals of a share that has not traded today belong to no print.
    {"isin_code": ALKB, "market_id": "STK", "board_id": "G1", "trade_datetime": "2026-12-18T15:20:00",
     "trade_price": 2.49, "trade_quantity": 10, "trade_volume": 24.9},
]


def _screener(rows, asked):
    def get(client, path, params):
        asked.append((path, params["mkt_id"]))
        return {"results": [r for r in rows if r["market_id"] == params["mkt_id"]], "has_next": False}
    return get


def _run_live_board(page, monkeypatch):
    posted = []

    class Session:
        def get(self, url, **kwargs):
            return _Response(page)

    monkeypatch.setenv("UZSE_ENABLED", "1")
    monkeypatch.setattr(uzse_live, "_session", Session)
    monkeypatch.setattr(uzse_live, "_now", lambda: SEEN_AT)
    monkeypatch.setattr(delivery, "_post", lambda path, body: posted.append((path, body)) or 0)
    status = trading.push_uzse_live_prints()
    return status, {p["isin"]: p for p in posted[0][1]["last_trades"]}


def test_a_live_print_carries_the_session_so_far_from_openinfo(page, monkeypatch):
    asked = []
    monkeypatch.setattr(trading.archive_market, "_json_get", _screener(AGMKP_BOARDS, asked))
    status, prints = _run_live_board(page, monkeypatch)
    assert status == 0
    # The auction's own totals, without the negotiated deal.
    assert (prints[AGMKP]["quantity"], prints[AGMKP]["turnover"]) == (120, 3598000.5)
    # Another day's totals, or none at all, are not this session's.
    assert "quantity" not in prints[ALKB] and "turnover" not in prints[ALKB]
    # The strip lists shares only: one screener page, and not uzse.uz's.
    assert asked == [("/iuzse/stock-screener/", "STK")]


def test_prices_go_out_when_openinfo_cannot_be_read(page, monkeypatch, caplog):
    status, prints = _run_live_board(page, monkeypatch)
    assert status == 0 and len(prints) == 68
    assert all("turnover" not in p for p in prints.values())
    assert "session totals unreadable" in caplog.text


def test_the_board_shows_the_session_so_far_and_keeps_it_through_a_read_without_it(page, monkeypatch, tmp_path):
    from catalogue import market_store
    from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
    from server.market import board
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "market.db"))
    monkeypatch.setattr(board.settings, "UZSE_STOCK_API_BASE", "")
    market_store.bulk_upsert_quotes([{"isin": ALKB, "ticker": "ALKB", "market": "STK", "trade_date": "20261218",
                                      "close_price": 2.49, "prev_close": 2.5, "quantity": 10, "turnover": 24.9}])

    def post(prints):
        asyncio.run(api_admin_quotes(AdminQuotesRequest(last_trades=prints)))

    def row():
        [found] = [r for r in asyncio.run(board._build_board("stock"))["stocks"] if r["isin"] == ALKB]
        return found

    live = _prints(page)[ALKB]
    post([{**live, "quantity": 5000, "turnover": 12050}])
    shown = row()
    assert (shown["last_price"], shown["volume"], shown["quantity"]) == (2.41, 12050, 5000)
    # No count of trades and no range until the evening statistics.
    assert (shown["trade_count"], shown["high"], shown["low"]) == (None, None, None)
    # A later read whose openinfo request failed keeps the day's last totals …
    post([{**live, "price": 2.40, "traded_at": "2026-12-21T16:12:00+05:00"}])
    assert (row()["last_price"], row()["volume"]) == (2.40, 12050)
    # … and a newer read brings newer ones.
    post([{**live, "price": 2.39, "traded_at": "2026-12-21T16:14:00+05:00", "quantity": 6000, "turnover": 14390}])
    assert (row()["volume"], row()["quantity"]) == (14390, 6000)
    # The next day never inherits them.
    post([{**live, "traded_at": "2026-12-22T10:02:00+05:00"}])
    assert (row()["last_trade_date"], row()["volume"], row()["quantity"]) == ("2026-12-22", None, None)


def test_the_board_shows_the_deals_counted_so_far_until_the_evening_statistics(page, monkeypatch, tmp_path):
    # 23.12.2026, 11:55: «Ср. сумма сделки» and «Крупнейшая сделка» were empty in
    # every row of the session. The screener behind the two-minute print gives no
    # deals; the hourly read of the executions does.
    from catalogue import market_store
    from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
    from server.market import board
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "market.db"))
    monkeypatch.setattr(board.settings, "UZSE_STOCK_API_BASE", "")
    friday = {"isin": ALKB, "ticker": "ALKB", "market": "STK", "trade_date": "20261218",
              "close_price": 2.49, "prev_close": 2.5, "quantity": 10, "turnover": 24.9}
    market_store.bulk_upsert_quotes([friday])

    def post(prints=(), deals=()):
        answer = asyncio.run(api_admin_quotes(AdminQuotesRequest(last_trades=prints, session_deals=deals)))
        assert "errors" not in answer

    def row():
        [found] = [r for r in asyncio.run(board._build_board("stock"))["stocks"] if r["isin"] == ALKB]
        return found

    def deal(at, count, turnover, largest, isin=ALKB):
        return {"isin": isin, "as_of": at, "trade_count": count, "turnover": turnover,
                "largest_value": largest, "largest_qty": 1000}

    live = {**_prints(page)[ALKB], "traded_at": "2026-12-21T11:04:00+05:00", "quantity": 5000, "turnover": 12050}
    # Deals of a day the stored print is not from belong to no row on the board.
    post([live], [deal("2026-12-18T15:05:00+05:00", 9, 24.9, 5)])
    assert row()["session_deals"] is None
    # The archive's time may arrive in UTC; the board states Tashkent's.
    post(deals=[deal("2026-12-21T06:05:00Z", 4, 12000, 6000), deal("2026-12-21T06:05:00Z", 1, 5, 5, "UZ7000000000")])
    at_11 = {"as_of": "2026-12-21T11:05:00.000000+05:00", "trade_count": 4, "turnover": 12000,
             "largest_value": 6000, "largest_qty": 1000}
    shown = row()
    assert shown["session_deals"] == at_11
    # An hourly count is not the count behind the two-minute turnover.
    assert (shown["trade_count"], shown["volume"], shown["last_price"]) == (None, 12050, 2.41)
    assert list(market_store.get_last_trades()) == [ALKB]  # deals alone make no row
    # The next prints of the day keep them, and an older read never replaces them.
    post([{**live, "traded_at": "2026-12-21T11:06:00+05:00", "turnover": 13000}],
         [deal("2026-12-21T10:05:00+05:00", 1, 100, 100)])
    assert (row()["session_deals"], row()["volume"]) == (at_11, 13000)
    post(deals=[deal("2026-12-21T12:05:00+05:00", 7, 20000, 6500)])
    assert row()["session_deals"]["trade_count"] == 7
    # The official quote takes the day over; the next day's print starts empty.
    market_store.bulk_upsert_quotes([{**friday, "trade_date": "20261221", "close_price": 2.42, "prev_close": 2.49}])
    assert not row().get("session_deals")
    post([{**live, "traded_at": "2026-12-22T10:02:00+05:00"}])
    assert (row()["last_trade_date"], row()["session_deals"]) == ("2026-12-22", None)


@pytest.mark.parametrize("wrong", [{"trade_count": 0}, {"turnover": float("nan")}, {"largest_value": 0},
                                   {"as_of": "2026-12-21T11:05:00"}])
def test_deals_that_state_nothing_are_refused(wrong):
    from pydantic import ValidationError
    from server.ingestion.routes import AdminQuotesRequest
    good = {"isin": ALKB, "as_of": "2026-12-21T11:05:00+05:00", "trade_count": 1, "turnover": 5,
            "largest_value": 5, "largest_qty": 2}
    assert AdminQuotesRequest(session_deals=[good]).session_deals[0].trade_count == 1
    with pytest.raises(ValidationError):
        AdminQuotesRequest(session_deals=[{**good, **wrong}])
