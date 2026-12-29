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
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
import requests

import uzse_access
import uzse_deals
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
    return {p["isin"]: p for p in uzse_live.parse_ticker_strip(html, seen_at=seen_at)[0]}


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


class _Offline:
    def get(self, url, **kwargs):
        raise requests.ConnectionError("not part of this test")


@pytest.fixture(autouse=True)
def _no_network(monkeypatch, tmp_path):
    """No test reaches openinfo or uzse.uz's trade feed; one that wants the
    session's totals or its deals states them. The day's deals are kept in a
    directory of the test's own."""
    monkeypatch.setattr(trading.archive_market, "_json_get", lambda *a, **k: _Offline().get(""))
    monkeypatch.setattr(uzse_deals, "_session", _Offline)
    monkeypatch.setattr(uzse_deals, "_state_path", lambda: tmp_path / "uzse-session-deals.json")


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


UZTL, UZNF, HMKB = "UZ7041160007", "UZ7047110000", "UZ7001100005"
# ticker, 22.12's previous close, 22.12's close, 23.12's last price: a riser, a faller and a share that did not move.
DAY = {UZTL: ("UZTL", 20100, 20350, 20800), UZNF: ("UZNF", 6.5, 6.43, 6.3), HMKB: ("HMKB", 95, 95.5, 95.5)}


@pytest.mark.parametrize("feed", ["mirror", "registry"])
@pytest.mark.parametrize("closes_stored", [True, False])
def test_the_move_of_the_day_survives_every_stage_of_the_day(monkeypatch, tmp_path, feed, closes_stored):
    # 23.12.2026, evening: every thread of the market fabric was violet and
    # «Рост / падение» read 0 / 0 of 69. The feed had moved on to the finished day
    # and stated its own close as the previous one, while the stored quote was still
    # 22.12's. Each stage was right alone; the move was lost between two of them.
    from catalogue import market_store
    from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
    from server.landing.routes import pick_session
    from server.market import board
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "market.db"))
    feed_rows, stats = [], {}

    class Mirror:
        def raise_for_status(self):
            pass

        def json(self):
            return {"stocks": [dict(r) for r in feed_rows] if feed == "mirror" else []}

    monkeypatch.setattr(board.settings, "UZSE_STOCK_API_BASE", "http://mirror.test")
    monkeypatch.setattr(board.requests, "get", lambda *args, **kwargs: Mirror())
    monkeypatch.setattr(board.catalogue_market_store, "get_all_listings",
                        lambda: {r["ticker"]: dict(r) for r in feed_rows} if feed == "registry" else {})

    def stage(day, base_day, last, base):
        """Every share's price, base and base date, and the move a reader sees."""
        rows = {r["isin"]: r for r in asyncio.run(board._build_board("stock"))["stocks"]}
        for isin, prices in DAY.items():
            row = rows[isin]
            assert (row["last_price"], row["last_trade_date"]) == (prices[last], day), row["ticker"]
            assert (row["close_price"], row["close_date"]) == (prices[base], base_day), row["ticker"]
        return rows

    def quotes(day, base_day, close, prev):
        market_store.bulk_upsert_quotes([{
            "isin": isin, "ticker": p[0], "market": "STK", "trade_date": day, "close_price": p[close],
            "prev_close": p[prev], "prev_close_date": base_day, "quantity": 10, "turnover": 1000} for isin, p in DAY.items()])

    def prints(at, price, reference):
        asyncio.run(api_admin_quotes(AdminQuotesRequest(last_trades=[{
            "isin": isin, "ticker": p[0], "market": "STK", "price": p[price], "reference_price": p[reference],
            "traded_at": at, "quantity": 10, "turnover": 1000} for isin, p in DAY.items()])))

    # The evening before, and the session itself.
    quotes("20261222", "20261221", 2, 1)
    if closes_stored:
        market_store.bulk_upsert_quote_history([{"isin": isin, "trade_date": "20261222", "close_price": p[2],
                                                 "quantity": 10, "turnover": 1000} for isin, p in DAY.items()])
    stage("2026-12-22", "2026-12-21", 2, 1)
    prints("2026-12-23T16:04:00+05:00", 3, 2)
    stage("2026-12-23", "2026-12-22", 3, 2)
    # The day statistics are stored: the day's own close joins the history, rebuilt from executions.
    market_store.bulk_upsert_quote_history([{"isin": isin, "trade_date": "20261223", "close_price": p[3], "total_qty": 10,
                                             "total_value": 1000, "source": "executions"} for isin, p in DAY.items()])
    stage("2026-12-23", "2026-12-22", 3, 2)
    # The feed rolls to the finished day before the official quote does.
    feed_rows[:] = [{"isin": isin, "ticker": p[0], "type": "stock", "share_type": "ordinary", "last_price": p[3],
                     "last_trade_date": "2026-12-23", "close_price": p[3], "close_date": "2026-12-23", "volume": 1000}
                    for isin, p in DAY.items()]
    stage("2026-12-23", "2026-12-22", 3, 2)
    # The next morning's print covers that row; the home page still tells the closed session.
    if closes_stored:
        prints("2026-12-24T10:05:00+05:00", 1, 3)
        rows = stage("2026-12-24", "2026-12-23", 1, 3)
        closed = {r["isin"]: r for r in pick_session({"stocks": list(rows.values())}, stats, "20261223")["stocks"]}
        assert {isin: (r["last_price"], r["close_price"], r["close_date"]) for isin, r in closed.items()} == {
            isin: (p[3], p[2], "2026-12-22") for isin, p in DAY.items()}
        quotes("20261223", "20261222", 3, 2)
        stage("2026-12-24", "2026-12-23", 1, 3)
    else:
        quotes("20261223", "20261222", 3, 2)
        stage("2026-12-23", "2026-12-22", 3, 2)


@pytest.mark.parametrize("broken", ["get_quote_history", "get_last_trades"])
def test_an_unreadable_store_never_turns_a_days_move_into_zero(monkeypatch, tmp_path, broken):
    from catalogue import market_store
    from server.market import board
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "market.db"))
    monkeypatch.setattr(board.settings, "UZSE_STOCK_API_BASE", "")
    monkeypatch.setattr(market_store, "get_all_listings", lambda: {"UZTL": {
        "isin": UZTL, "ticker": "UZTL", "last_price": 20800, "last_trade_date": "2026-12-23"}})

    def unreadable(*args, **kwargs):
        raise RuntimeError("database is locked")

    monkeypatch.setattr(market_store, broken, unreadable)
    [row] = asyncio.run(board._build_board("stock"))["stocks"]
    assert (row["last_price"], row["close_price"], row["close_date"]) == (20800, None, None)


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


# ── What the strip leaves out comes from openinfo's screener ──────────────────

HMKB_BANK = "UZ7011340005"


def _share(isin, price, *, at="2026-12-21T10:39:29.5", board="G1", quantity=10, turnover=None, **extra):
    return {"isin_code": isin, "market_id": "STK", "board_id": board, "ticker": extra.pop("ticker", isin[-6:]),
            "trade_datetime": at, "trade_price": price, "trade_quantity": quantity,
            "trade_volume": price * quantity if turnover is None else turnover, **extra}


def _strip_that_adds_up_only_for_unmoved_shares(page):
    """The strip as production behaved on 29.12.2026: the previous close reads as
    the last price, so only a share that did not move still adds up."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(page, "html.parser")
    for item in soup.select(".ticker-item .main-ticker-item"):
        last = item.select_one(".price-current .price-value").find(string=True, recursive=False)
        item.select_one(".price-wrapper .price-value").string = str(last)
    return str(soup)


def _receipts(capsys):
    from collection_ops.model import parse_receipts
    return [r for r in parse_receipts(capsys.readouterr().out.splitlines()) if r["stage"] == "uzse/ticker-strip"]


def _traded_today(page):
    return [r for r in uzse_live.read_ticker_strip(page) if r["last_trade_date"] == "20261221"]


def _live_run(page, monkeypatch, rows, *, strip=None):
    """One run with openinfo answering ``rows``: status, prints, all posts, requests to openinfo."""
    asked, posted = [], []

    class Session:
        def get(self, url, **kwargs):
            if strip is not None:
                raise strip
            return _Response(page)

    if rows is not None:
        monkeypatch.setattr(trading.archive_market, "_json_get", _screener(rows, asked))
    monkeypatch.setenv("UZSE_ENABLED", "1")
    monkeypatch.setattr(uzse_live, "_session", Session)
    monkeypatch.setattr(uzse_live, "_now", lambda: SEEN_AT)
    monkeypatch.setattr(delivery, "_post", lambda path, body: posted.append((path, body)) or 0)
    status = trading.push_uzse_live_prints()
    sent = [p for _, body in posted for p in body.get("last_trades", [])]
    assert len(sent) == len({p["isin"] for p in sent})      # one row per share
    return status, {p["isin"]: p for p in sent}, posted, asked


def test_shares_whose_strip_entries_stop_adding_up_still_get_todays_price(page, monkeypatch, capsys, caplog):
    # 29.12.2026, 10:38: HMKB had 96 trades and stood at 112.89 on openinfo, while
    # the site kept 28.12's 108. Three shares of 93 had moved on, all at 0 %.
    broken = _strip_that_adds_up_only_for_unmoved_shares(page)
    traded = _traded_today(page)
    rows = [_share(r["isin"], r["price"], ticker=r["ticker"]) for r in traded if r["isin"] != HMKB_BANK]
    rows.append(_share(HMKB_BANK, 112.89, ticker="HMKB", at="2026-12-21T10:39:29", quantity=140821,
                       turnover=15915341.73, change=4.89))
    broken = broken.replace("isu_cd=" + HMKB_BANK, "isu_cd=UZ0000000000")   # the strip has no usable HMKB
    status, prints, posted, asked = _live_run(broken, monkeypatch, rows)
    assert status == 0
    assert {r["isin"] for r in traded} <= set(prints)
    hmkb = prints[HMKB_BANK]
    assert (hmkb["ticker"], hmkb["market"], hmkb["price"]) == ("HMKB", "STK", 112.89)
    assert (hmkb["quantity"], hmkb["turnover"]) == (140821, 15915341.73)
    assert hmkb["reference_price"] == pytest.approx(108)
    # Its trade's own time, not the time of the read: a later print must win.
    assert datetime.fromisoformat(hmkb["traded_at"]) == datetime(2026, 12, 21, 10, 39, 29, tzinfo=TASHKENT)
    assert prints[ALKB]["price"] == 2.41
    assert asked == [("/iuzse/stock-screener/", "STK")]
    assert [set(body) for _, body in posted] == [{"last_trades"}, {"rows"}]
    # The monitor shows it, and the log says what the strip stated.
    [event] = _receipts(capsys)
    assert event["ok"] is False and event["counts"]["refused"] > 50
    assert "ALKB" in caplog.text and "2.41" in caplog.text


def test_a_share_the_strip_dates_late_or_does_not_list_is_priced_from_openinfo(page, monkeypatch, capsys):
    # The strip dates TRSBP 18.12; openinfo has a trade of today. The other is not on the strip at all.
    absent = "UZ7000000001"
    status, prints, _, _ = _live_run(page, monkeypatch, [
        _share(TRSBP, 1500, change=20), _share(absent, 7.5, ticker="NEWS")])
    assert status == 0 and len(prints) == 70
    assert (prints[TRSBP]["price"], prints[TRSBP]["reference_price"]) == (1500, 1480)
    assert prints[absent]["price"] == 7.5 and prints[absent].get("reference_price") is None
    assert _receipts(capsys) == []                          # two shares are not a broken strip


def test_a_print_the_strip_agrees_on_keeps_its_own_price(page, monkeypatch, capsys):
    _, prints, _, asked = _live_run(page, monkeypatch, [_share(ALKB, 2.55, quantity=7, change=.06)])
    assert (prints[ALKB]["price"], prints[ALKB]["reference_price"], prints[ALKB]["traded_at"]) == (
        2.41, 2.49, SEEN_AT.isoformat())
    assert prints[ALKB]["quantity"] == 7 and len(asked) == 1
    assert _receipts(capsys) == []


@pytest.mark.parametrize("strip", [requests.ConnectionError("502"), "<html></html>"])
def test_an_unreadable_strip_does_not_hold_the_prices_and_still_fails_the_run(page, monkeypatch, capsys, strip):
    text, error = (strip, None) if isinstance(strip, str) else (page, strip)
    status, prints, posted, _ = _live_run(text, monkeypatch, [_share(HMKB_BANK, 112.89)], strip=error)
    assert status == 1 and prints[HMKB_BANK]["price"] == 112.89
    stamp = {r["field"]: r["value"] for r in posted[1][1]["rows"]}
    assert stamp["live_prints_last_day"] == "20261221"
    assert [r["ok"] for r in _receipts(capsys)] == [False]
    # Nothing traded on openinfo does not make the strip readable.
    status, prints, posted, _ = _live_run(text, monkeypatch, [], strip=error)
    assert status == 1 and posted == []


def test_a_strip_refused_whole_is_never_a_quiet_day(page, monkeypatch, capsys):
    monkeypatch.setattr(uzse_live, "_adds_up", lambda entry: False)
    status, prints, _, _ = _live_run(page, monkeypatch, [_share(HMKB_BANK, 112.89)])
    assert status == 0 and set(prints) == {HMKB_BANK}
    assert [r["ok"] for r in _receipts(capsys)] == [False]
    # With openinfo down as well nothing can go out, and the run says so.
    monkeypatch.setattr(trading.archive_market, "_json_get", lambda *a, **k: _Offline().get(""))
    status, prints, posted, _ = _live_run(page, monkeypatch, None)
    assert status == 1 and posted == []


@pytest.mark.parametrize("rows", [
    [_share(TRSBP, 1500, board="T1"), _share(TRSBP, 1500, board="NC")],            # negotiated only
    [_share(TRSBP, 1500, at="2026-12-18T15:20:00")],                               # another session
    [_share(TRSBP, 0)], [_share(TRSBP, -5)], [_share(TRSBP, "nan", turnover=1)],   # no price
    [_share(TRSBP, 1500), _share(TRSBP, 1600, board="G2")],                        # two prices at one moment
])
def test_what_is_not_one_regular_price_of_today_is_not_published(page, monkeypatch, rows):
    status, prints, _, _ = _live_run(page, monkeypatch, [*rows, _share(HMKB_BANK, 112.89)])
    assert status == 0 and TRSBP not in prints and len(prints) == 68


def test_one_unreadable_screener_row_costs_only_its_own_share(page, monkeypatch):
    _, prints, _, _ = _live_run(page, monkeypatch, [
        _share(ALKB, 2.41, quantity=None, turnover=1), _share(TRSBP, 1500), *AGMKP_BOARDS[:1]])
    assert prints[TRSBP]["price"] == 1500 and prints[AGMKP]["quantity"] == 120
    assert "quantity" not in prints[ALKB]


def test_a_trade_dated_ahead_of_the_clock_does_not_outrank_later_reads(page, monkeypatch):
    _, prints, _, _ = _live_run(page, monkeypatch, [_share(TRSBP, 1500, at="2026-12-21T23:59:00")])
    assert datetime.fromisoformat(prints[TRSBP]["traded_at"]) == SEEN_AT


def test_one_or_two_refused_shares_are_only_logged(page, monkeypatch, capsys, caplog):
    _, prints, _, _ = _live_run(page.replace("0.08", "0.09"), monkeypatch, [])
    assert ALKB not in prints and "ALKB" in caplog.text
    assert _receipts(capsys) == []


def test_a_quiet_day_pushes_nothing_and_is_not_an_error(page, monkeypatch, capsys):
    quiet = page.replace("21.12.2026", "18.12.2026")
    status, _, posted, _ = _live_run(quiet, monkeypatch, [_share(ALKB, 2.49, at="2026-12-18T15:20:00")])
    assert status == 0 and posted == [] and _receipts(capsys) == []


@pytest.mark.parametrize("extra, base", [({"change": 4.89}, (108, "2026-12-28")), ({}, (None, None)),
                                         ({"change": 3.5}, (None, None))])
def test_the_board_moves_on_openinfos_price_and_never_invents_a_zero_change(monkeypatch, tmp_path, extra, base):
    from catalogue import market_store
    from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
    from server.market import board
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "market.db"))
    monkeypatch.setattr(board.settings, "UZSE_STOCK_API_BASE", "")
    market_store.bulk_upsert_quotes([{"isin": HMKB_BANK, "ticker": "HMKB", "market": "STK", "trade_date": "20261228",
                                      "close_price": 108, "prev_close": 109.3, "quantity": 10, "turnover": 1080}])
    monkeypatch.setattr(trading.archive_market, "_json_get", _screener([
        _share(HMKB_BANK, 112.89, ticker="HMKB", at="2026-12-29T10:39:29", quantity=140821,
               turnover=15915341.73, **extra)], []))
    found = trading.archive_market.session_so_far("2026-12-29", ("STK",), session=object())[HMKB_BANK]
    asyncio.run(api_admin_quotes(AdminQuotesRequest(last_trades=[{**found["last_trade"], **found["totals"]}])))
    [row] = asyncio.run(board._build_board("stock"))["stocks"]
    assert (row["last_price"], row["last_trade_date"], row["volume"]) == (112.89, "2026-12-29", 15915341.73)
    assert (row["close_price"], row["close_date"]) == base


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
    # The print itself brings no count of trades and no range.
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
    # deals; the executions do.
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

    def deal(at, count, turnover, largest, isin=ALKB, **prices):
        return {"isin": isin, "as_of": at, "trade_count": count, "turnover": turnover,
                "largest_value": largest, "largest_qty": 1000, **prices}

    live = {**_prints(page)[ALKB], "traded_at": "2026-12-21T11:04:00+05:00", "quantity": 5000, "turnover": 12050}
    # Deals of a day the stored print is not from belong to no row on the board.
    post([live], [deal("2026-12-18T15:05:00+05:00", 9, 24.9, 5)])
    assert row()["session_deals"] is None
    # The archive's time may arrive in UTC; the board states Tashkent's.
    post(deals=[deal("2026-12-21T06:05:00Z", 4, 12000, 6000, open_price=2.45, high_price=2.5, low_price=2.4), deal("2026-12-21T06:05:00Z", 1, 5, 5, "UZ7000000000")])
    at_11 = {"as_of": "2026-12-21T11:05:00.000000+05:00", "trade_count": 4, "turnover": 12000,
             "largest_value": 6000, "largest_qty": 1000, "open": 2.45, "high": 2.5, "low": 2.4, "source": "openinfo.uz"}
    shown = row()
    assert shown["session_deals"] == at_11
    # 23.12.2026: «Мин.» was blank all session. The range of the deals stands with
    # them: the row's own waits for the official quote.
    assert (shown["open"], shown["high"], shown["low"]) == (None, None, None)
    # An hourly count is not the count behind the two-minute turnover.
    assert (shown["trade_count"], shown["volume"], shown["last_price"]) == (None, 12050, 2.41)
    assert list(market_store.get_last_trades()) == [ALKB]  # deals alone make no row
    # The next prints of the day keep them, and an older read never replaces them.
    post([{**live, "traded_at": "2026-12-21T11:06:00+05:00", "turnover": 13000}],
         [deal("2026-12-21T10:05:00+05:00", 1, 100, 100)])
    assert (row()["session_deals"], row()["volume"]) == (at_11, 13000)
    post(deals=[deal("2026-12-21T12:05:00+05:00", 7, 20000, 6500, high_price=2.6, low_price=2.3)])
    # A later read replaces the whole of it: an open it cannot state is not kept.
    assert [row()["session_deals"][key] for key in ("trade_count", "open", "high", "low")] == [7, None, 2.6, 2.3]
    # Two sources, one row: the read that knows the later trades wins, and the row
    # says whose it is. uzse.uz has been hours late (07.08.2026), so a deal count
    # of its own that ends earlier never replaces openinfo's …
    post(deals=[{**deal("2026-12-21T12:04:59+05:00", 6, 19000, 6500), "source": "uzse.uz"}])
    assert (row()["session_deals"]["trade_count"], row()["session_deals"]["source"]) == (7, "openinfo.uz")
    # … and one that ends later does, until openinfo's next read.
    post(deals=[{**deal("2026-12-21T12:07:10+05:00", 8, 21000, 6500), "source": "uzse.uz"}])
    assert (row()["session_deals"]["trade_count"], row()["session_deals"]["source"]) == (8, "uzse.uz")
    post(deals=[deal("2026-12-21T13:05:00+05:00", 9, 22000, 6500)])
    assert (row()["session_deals"]["trade_count"], row()["session_deals"]["source"]) == (9, "openinfo.uz")
    # The official quote takes the day over; the next day's print starts empty.
    market_store.bulk_upsert_quotes([{**friday, "trade_date": "20261221", "close_price": 2.42, "prev_close": 2.49}])
    assert not row().get("session_deals")
    post([{**live, "traded_at": "2026-12-22T10:02:00+05:00"}])
    assert (row()["last_trade_date"], row()["session_deals"]) == ("2026-12-22", None)


@pytest.mark.parametrize("wrong", [{"trade_count": 0}, {"turnover": float("nan")}, {"largest_value": 0},
                                   {"as_of": "2026-12-21T11:05:00"}, {"source": "example.com"},
                                   {"low_price": 0}, {"high_price": float("nan")}, {"open_price": -1},
                                   {"low_price": 3, "high_price": 2}])
def test_deals_that_state_nothing_are_refused(wrong):
    from pydantic import ValidationError
    from server.ingestion.routes import AdminQuotesRequest
    good = {"isin": ALKB, "as_of": "2026-12-21T11:05:00+05:00", "trade_count": 1, "turnover": 5,
            "largest_value": 5, "largest_qty": 2}
    # A collector of the previous release sends no range.
    assert AdminQuotesRequest(session_deals=[good]).session_deals[0].low_price is None
    assert AdminQuotesRequest(session_deals=[{**good, "low_price": 2, "high_price": 2}]).session_deals[0].low_price == 2
    with pytest.raises(ValidationError):
        AdminQuotesRequest(session_deals=[{**good, **wrong}])


# ── The session's deals from uzse.uz's own trade feed ─────────────────────────

FEED = json.loads((Path(__file__).parent / "fixtures" / "uzse_executions_20260925.json").read_text(encoding="utf-8"))
UZNF = "UZ7058980010"
FEED_NOW = datetime(2026, 9, 25, 16, 4, tzinfo=TASHKENT)


def _trade(number, isin=ALKB, *, at="110000", day="20261221", **fields):
    """An execution in the feed's own form; ``number`` orders the whole market."""
    return {"id": 9_000_000 + number, "header": f"0910DATS{number:010d}0901009010120{day}{at}000G 0000",
            "trade_date": day, "trade_number": number, "issue_code": isin, "market_id": "STK", "board_id": "G1",
            "trade_price": "2.00", "trade_quantity": 10, "trading_value": "20.0", **fields}


class _Feed:
    """uzse.uz/trade_results for one day: newest first, fifty to a page.

    ``arrive`` maps a request's number to the trades published just before it is
    answered; ``broken`` names the requests that get the HTML throttle page.
    """

    def __init__(self, trades, *, arrive=None, broken=()):
        self.trades, self.arrive, self.broken = list(trades), dict(arrive or {}), set(broken)
        self.pages, self.asked = [], []

    def get(self, url, *, params, **kwargs):
        self.pages.append(params["page"])
        self.asked.append((url, params["mkt_id"], params["begin"], params["end"]))
        self.trades += self.arrive.pop(len(self.pages), [])
        if len(self.pages) in self.broken:
            raise ValueError("Expecting value: line 1 column 1")
        rows = sorted(self.trades, key=lambda t: -t["id"])
        start = (params["page"] - 1) * 50
        body = {"results": rows[start:start + 50], "meta": {"total_pages": max(1, -(-len(rows) // 50))}}

        class Answer:
            status_code = 200

            def raise_for_status(self):
                pass

            def json(self):
                return json.loads(json.dumps(body))
        return Answer()


def _deals(feed, now=SEEN_AT):
    return {d["isin"]: d for d in uzse_deals.read_session(now, session=feed)["deals"]}


def test_the_deals_of_a_real_feed_page():
    # 25.09.2026, 16:02: fifty records exactly as the feed served them.
    feed = _Feed(FEED)
    deals = _deals(feed, FEED_NOW)
    assert feed.asked == [("https://uzse.uz/trade_results/", "ALL", "25.09.2026", "25.09.2026")]
    rows = [t for t in FEED if t["issue_code"] == UZNF]
    largest = max(rows, key=lambda t: float(t["trading_value"]))
    assert len(deals) == 3 and len(rows) == 40
    # The moment is the feed's newest trade, not the clock that read it.
    assert deals[UZNF] == {"isin": UZNF, "as_of": "2026-09-25T16:02:13+05:00", "trade_count": 40,
                           "turnover": pytest.approx(sum(float(t["trading_value"]) for t in rows)),
                           "largest_value": float(largest["trading_value"]),
                           "largest_qty": largest["trade_quantity"],
                           "open_price": 6.55, "high_price": 6.55, "low_price": 6.55, "source": "uzse.uz"}


def test_the_next_read_asks_only_for_the_new_trades():
    feed = _Feed([_trade(n) for n in range(1, 231)])
    assert _deals(feed)[ALKB]["trade_count"] == 230
    assert feed.pages == [1, 2, 3, 4, 5]
    feed.pages.clear()
    feed.trades += [_trade(n, at="110130") for n in range(231, 241)]
    deal = _deals(feed)[ALKB]
    assert (deal["trade_count"], deal["as_of"]) == (240, "2026-12-21T11:01:30+05:00")
    assert feed.pages == [1]
    # Nothing new is still one page and the same answer.
    assert _deals(feed)[ALKB] == deal and feed.pages == [1, 1]


def test_trades_published_between_two_pages_are_neither_lost_nor_counted_twice():
    feed = _Feed([_trade(n) for n in range(1, 171)], arrive={3: [_trade(n) for n in range(171, 178)]})
    # The seven are above the page being read: this read ends without them …
    assert _deals(feed)[ALKB]["trade_count"] == 170
    # … and the next one brings them.
    assert _deals(feed)[ALKB]["trade_count"] == 177


def test_a_long_session_is_picked_up_where_the_last_run_stopped(monkeypatch):
    # First run mid-session: ~172 pages on a busy day do not fit in one run.
    monkeypatch.setattr(uzse_deals, "MAX_PAGES", 3)
    feed = _Feed([_trade(n) for n in range(1, 321)])
    assert _deals(feed) == {}            # the start is not reached: a part is no answer
    assert feed.pages == [1, 2, 3]
    feed.trades += [_trade(n) for n in range(321, 331)]
    assert _deals(feed) == {}
    assert feed.pages[3:] == [1, 4, 5]   # the new ones, then on from the depth held
    assert _deals(feed)[ALKB]["trade_count"] == 330
    assert len(feed.pages) <= 9


def test_a_slow_feed_stops_at_the_time_limit_and_goes_on_next_run(monkeypatch):
    ticks = iter(range(0, 10_000, 40))
    monkeypatch.setattr(uzse_deals, "_clock", lambda: next(ticks))
    feed = _Feed([_trade(n) for n in range(1, 171)])
    assert _deals(feed) == {}
    assert 1 <= len(feed.pages) < 4      # a five-minute worker must not be killed mid-read
    assert _deals(feed) or _deals(feed) or _deals(feed)


def test_a_backlog_longer_than_one_run_leaves_no_hidden_hole(monkeypatch):
    # 07.08.2026: 1 839 trades appeared in one batch. If the run ends before it
    # meets a trade it holds, what lies between is unknown.
    monkeypatch.setattr(uzse_deals, "MAX_PAGES", 2)
    feed = _Feed([_trade(n) for n in range(1, 41)])
    assert _deals(feed)[ALKB]["trade_count"] == 40
    feed.trades += [_trade(n) for n in range(41, 241)]
    reads = [_deals(feed) for _ in range(5)]
    assert reads[0] == {}
    shown = [r[ALKB]["trade_count"] for r in reads if r]
    assert shown and set(shown) == {240}


@pytest.mark.parametrize("numbers, opened", [((1, 2, 3), 2.0), ((3, 1, 2), 2.2)])
def test_the_range_of_the_session_so_far(numbers, opened):
    # Two trades in the first second: the exchange's own number says which was first.
    first, second, later = numbers
    deals = _deals(_Feed([_trade(first, at="100001"), _trade(second, at="100001", trade_price="2.20"),
                          _trade(later, at="110000", trade_price="1.90") if later == 3 else
                          _trade(later, at="100001", trade_price="1.90"),
                          _trade(4, board_id="T1", trade_price="0.50")]))
    assert [deals[ALKB][key] for key in ("open_price", "high_price", "low_price")] == [opened, 2.2, 1.9]


def test_a_hole_in_a_securitys_trade_numbers_withholds_that_security_only(caplog):
    other = [_trade(n, AGMKP, trade_number=n - 100) for n in range(101, 104)]
    feed = _Feed([_trade(1), _trade(2), _trade(4), *other])
    assert set(_deals(feed)) == {AGMKP}
    assert ALKB in caplog.text
    # The late record arrives: the security is whole again. It is listed by its
    # id, so it may be a new one or an old one published late.
    feed.trades.append({**_trade(3), "id": 9_000_200})
    assert _deals(feed)[ALKB]["trade_count"] == 4


@pytest.mark.parametrize("shared", [True, False])
def test_negotiated_deals_placements_and_repo_are_not_counted(shared):
    # Whether one security's boards share a numbering is not documented, so both
    # readings are whole.
    number = (lambda n, own: n) if shared else (lambda n, own: own)
    feed = _Feed([_trade(1), _trade(2, trade_quantity=30, trading_value="60.0"),
                  _trade(3, board_id="T1", trading_value="9e9", trade_number=number(3, 1)),
                  _trade(4, board_id="NC", trading_value="9e9", trade_number=number(4, 1)),
                  _trade(5, market_id="RPO", trading_value="9e9", trade_number=number(5, 1)),
                  _trade(6, AGMKP, board_id="T1", trading_value="9e9")])
    deals = _deals(feed)
    assert set(deals) == {ALKB}
    assert (deals[ALKB]["trade_count"], deals[ALKB]["turnover"], deals[ALKB]["largest_value"],
            deals[ALKB]["largest_qty"]) == (2, 80, 60, 30)


@pytest.mark.parametrize("wrong", [{"trading_value": "0"}, {"trade_quantity": None}, {"trade_price": "nan"},
                                   {"board_id": None}, {"trade_number": None}])
def test_one_unusable_record_costs_its_own_security_not_the_board(wrong):
    # The server refuses a whole push for one bad figure.
    deals = _deals(_Feed([_trade(1), _trade(2, **wrong), _trade(3, AGMKP, trade_number=1)]))
    assert set(deals) == {AGMKP}


def test_an_unreadable_page_publishes_nothing_and_the_next_run_recovers():
    feed = _Feed([_trade(n) for n in range(1, 171)], broken={3})
    assert _deals(feed) == {}
    assert feed.pages == [1, 2, 3]       # no retry loop of its own
    assert _deals(feed)[ALKB]["trade_count"] == 170
    # A page that fails above what is held keeps what is held, without a hole.
    feed.trades += [_trade(n) for n in range(171, 271)]
    feed.broken = {len(feed.pages) + 2}
    assert _deals(feed) == {}
    assert _deals(feed)[ALKB]["trade_count"] == 270


@pytest.mark.parametrize("body", [[], {"results": None}, {"error": "busy"},
                                  # A full page that does not say how many there are is not the last one.
                                  {"results": [_trade(n) for n in range(50, 0, -1)]}])
def test_an_answer_that_is_not_the_feed_is_not_an_empty_session(body):
    class Answer(_Response):
        def json(self):
            return body

    class Feed:
        def get(self, url, **kwargs):
            return Answer("")
    assert _deals(Feed()) == {}
    # And it did not pass for the start of the session.
    assert _deals(_Feed([_trade(1)], broken={1})) == {}


def test_an_empty_answer_does_not_make_a_part_of_the_day_whole(monkeypatch):
    # Trades are held but the start is not reached: an empty first page is the
    # feed failing, not the session starting with the newest trades.
    monkeypatch.setattr(uzse_deals, "MAX_PAGES", 2)
    feed = _Feed([_trade(n) for n in range(1, 171)])
    assert _deals(feed) == {}
    assert _deals(_Feed([])) == {}
    monkeypatch.setattr(uzse_deals, "MAX_PAGES", 40)
    assert _deals(feed)[ALKB]["trade_count"] == 170
    # Before the first trade of the day it is a true answer, and costs one page.
    quiet = _Feed([])
    assert _deals(quiet, SEEN_AT + timedelta(days=1)) == {} and quiet.pages == [1]


def test_a_new_day_and_a_damaged_file_start_empty():
    assert _deals(_Feed([_trade(1), _trade(2)]))[ALKB]["trade_count"] == 2
    tomorrow = _Feed([_trade(3, day="20261222", at="100100", trade_number=1)])
    deal = _deals(tomorrow, SEEN_AT + timedelta(days=1))[ALKB]
    assert (deal["trade_count"], deal["as_of"]) == (1, "2026-12-22T10:01:00+05:00")
    for damaged in ("{", "[]", '{"day": "20261222", "complete": true, "trades": [1]}'):
        uzse_deals._state_path().write_text(damaged, encoding="utf-8")
        assert _deals(tomorrow, SEEN_AT + timedelta(days=1))[ALKB]["trade_count"] == 1


def test_a_late_feed_states_the_time_it_has_reached(caplog):
    # 07.08.2026: UZTL's 16:02 trade reached the feed at 20:57.
    caplog.set_level("INFO")
    deal = _deals(_Feed([_trade(1, at="102500"), _trade(2, at="113000"), _trade(3, at="112000")]))[ALKB]
    assert deal["as_of"] == "2026-12-21T11:30:00+05:00"
    assert "281 min" in caplog.text      # read at 16:10:56
    # A feed whose clock runs ahead must not outrank every later read.
    ahead = _deals(_Feed([_trade(4, at="235900", trade_number=4)]))[ALKB]
    assert ahead["as_of"] == SEEN_AT.isoformat(timespec="seconds")


def _run_with_feed(page, monkeypatch, feed, answer=lambda body: 0):
    posted = []

    class Session:
        def get(self, url, **kwargs):
            return _Response(page)

    def post(path, body):
        posted.append((path, body))
        return answer(body)

    monkeypatch.setenv("UZSE_ENABLED", "1")
    monkeypatch.setattr(uzse_live, "_session", Session)
    monkeypatch.setattr(uzse_live, "_now", lambda: SEEN_AT)
    monkeypatch.setattr(uzse_deals, "_session", lambda: feed)
    monkeypatch.setattr(delivery, "_post", post)
    return trading.push_uzse_live_prints(), posted


def test_the_live_board_sends_prices_first_and_then_uzses_deals(page, monkeypatch):
    status, posted = _run_with_feed(page, monkeypatch, _Feed([_trade(1), _trade(2)]))
    assert status == 0
    assert [set(body) for _, body in posted] == [{"last_trades"}, {"rows"}, {"session_deals"}, {"minute_bars"}]
    [deal] = posted[2][1]["session_deals"]
    assert (posted[2][0], deal["isin"], deal["trade_count"], deal["source"]) == (
        "/api/admin/quotes", ALKB, 2, "uzse.uz")


def test_prices_do_not_depend_on_the_deals(page, monkeypatch):
    status, posted = _run_with_feed(page, monkeypatch, _Feed([_trade(1)], broken={1}))
    assert status == 0 and [set(body) for _, body in posted] == [{"last_trades"}, {"rows"}]

    def refuse(body):
        if "session_deals" in body:
            raise requests.ConnectionError("the web app restarted")
        return 0
    status, posted = _run_with_feed(page, monkeypatch, _Feed([_trade(1)]), refuse)
    # Nor do the minute bars depend on the deals, or anything on the minute bars.
    assert status == 0 and [set(body) for _, body in posted[2:]] == [{"session_deals"}, {"minute_bars"}]


# ── The same trades as minute bars ────────────────────────────────────────────

def _minutes(posted):
    return [(b["isin"], b["minute"], b["quantity"]) for _, body in posted for b in body.get("minute_bars", [])]


def test_minute_bars_come_from_the_trades_already_read(page, monkeypatch):
    feed = _Feed([_trade(1, at="100005"), _trade(2, at="100055"), _trade(3, at="100100"),
                  _trade(4, at="100200", board_id="T1", trading_value="9e9"),
                  _trade(5, AGMKP, at="100130")])
    _, posted = _run_with_feed(page, monkeypatch, feed)
    assert feed.pages == [1]             # what the deals cost, and not a request more
    assert _minutes(posted) == [(AGMKP, 601, 10), (ALKB, 600, 20), (ALKB, 601, 10)]
    assert {b["source"] for b in posted[-1][1]["minute_bars"]} == {"uzse.uz"}
    # The next run sends from the last acknowledged minute on, which may have grown.
    feed.trades += [_trade(6, at="100159", trade_number=5), _trade(7, at="100300", trade_number=6)]
    _, posted = _run_with_feed(page, monkeypatch, feed)
    assert _minutes(posted) == [(AGMKP, 601, 10), (ALKB, 601, 20), (ALKB, 603, 10)]
    assert feed.pages == [1, 1]


def test_no_minute_bars_until_the_start_of_the_session_is_reached(page, monkeypatch):
    monkeypatch.setattr(uzse_deals, "MAX_PAGES", 2)
    feed = _Feed([_trade(n, at="100000") for n in range(1, 131)])
    assert _minutes(_run_with_feed(page, monkeypatch, feed)[1]) == []
    assert _minutes(_run_with_feed(page, monkeypatch, feed)[1]) == [(ALKB, 600, 1300)]


def test_a_withheld_security_sends_its_older_minutes_once_it_is_whole(page, monkeypatch):
    other = [_trade(n, AGMKP, at=f"10{n - 100}000", trade_number=n - 100) for n in range(101, 104)]
    feed = _Feed([_trade(1, at="100000"), _trade(3, at="103000"), *other])
    assert {isin for isin, *_ in _minutes(_run_with_feed(page, monkeypatch, feed)[1])} == {AGMKP}
    feed.trades.append({**_trade(2, at="101500"), "id": 9_000_200})
    sent = _minutes(_run_with_feed(page, monkeypatch, feed)[1])
    assert [row for row in sent if row[0] == ALKB] == [(ALKB, 600, 10), (ALKB, 615, 10), (ALKB, 630, 10)]
    assert [row for row in sent if row[0] == AGMKP] == [(AGMKP, 630, 10)]


@pytest.mark.parametrize("fails", ["status", "exception"])
def test_minutes_that_did_not_arrive_are_sent_again(page, monkeypatch, fails):
    monkeypatch.setattr(trading, "MINUTE_BATCH", 2)
    feed = _Feed([_trade(n, at=f"10{n:02d}00") for n in range(1, 6)])
    seen = []

    def second_batch_fails(body):
        if "minute_bars" not in body:
            return 0
        seen.append(body)
        if len(seen) < 2:
            return 0
        if fails == "exception":
            raise requests.ConnectionError("the web app restarted")
        return 1
    status, posted = _run_with_feed(page, monkeypatch, feed, second_batch_fails)
    assert status == 0 and _minutes(posted) == [(ALKB, m, 10) for m in (601, 602, 603, 604)]
    assert [set(body) for _, body in posted[:3]] == [{"last_trades"}, {"rows"}, {"session_deals"}]
    # The first two landed; the last of them is repeated because it may have grown.
    assert _minutes(_run_with_feed(page, monkeypatch, feed)[1]) == [(ALKB, m, 10) for m in (602, 603, 604, 605)]


def test_a_new_day_starts_its_minutes_from_the_open(page, monkeypatch):
    _run_with_feed(page, monkeypatch, _Feed([_trade(1, at="153000")]))
    monkeypatch.setattr(uzse_live, "_now", lambda: SEEN_AT)
    bars = uzse_deals.read_session(SEEN_AT + timedelta(days=1), session=_Feed(
        [_trade(2, day="20261222", at="100100", trade_number=1)]))["minutes"]
    assert [b["minute"] for b in uzse_deals.unsent_minutes(bars)] == [601]


def test_the_trade_feed_goes_through_the_shared_queue_and_switch(monkeypatch):
    monkeypatch.undo()                   # the real session, with uzse.uz switched off
    monkeypatch.setenv("UZSE_ENABLED", "0")
    with pytest.raises(uzse_access.UzseDisabled):
        uzse_deals._session().get("https://uzse.uz/trade_results/", timeout=1)
