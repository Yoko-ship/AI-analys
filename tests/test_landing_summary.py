"""The home page's public summary: what a reader without an account may see.

Everything else about the market needs a session (tests/test_member_access.py).
The owner approved this exception on 2026-12-17: the session's date, the number
of issuers, the leading shares and three headlines, and nothing besides. The
acceptance document of 25.12.2026 made them eight, with a small chart each.
"""
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import api
import server.landing.routes as landing

CASE = json.loads((Path(__file__).parent / "fixtures" / "landing-session.json").read_text(encoding="utf-8"))
TICKERS = [row["ticker"] for row in CASE["stocks"]]
NEWS = [{"id": i, "title": f"Story {i}", "title_ru": f"Новость {i}", "title_uz": None, "lang": "en",
         "source": "UzA", "source_name": "УзА", "published_at": "2026-12-15T10:00:00Z", "url": "https://example.test",
         "body": "the whole article", "tickers": ["UZMK"], "impact": 0.9, "rank": 1} for i in range(1, 6)]


@pytest.fixture()
def sources(monkeypatch):
    calls = {"board": 0}
    state = {"board": {"stocks": CASE["stocks"], "updated_at": "2026-12-15T11:00:00Z"}, "news": NEWS}

    async def board(kind, **_):
        calls["board"] += 1
        assert kind == "stock"
        if isinstance(state["board"], Exception):
            raise state["board"]
        return state["board"]

    async def stats():
        return {"stats": CASE["stats"], "trade_date": CASE["session"]}

    async def companies():
        return {"companies": [{"ticker": t, "company_name": f"{t} company", "sector": "finance", "logo": "x"} for t in TICKERS]}

    def news(**kwargs):
        calls["news"] = kwargs
        if isinstance(state["news"], Exception):
            raise state["news"]
        return state["news"]

    monkeypatch.setattr(landing.market_board, "_cached_market_board", board)
    monkeypatch.setattr(landing.market_routes, "api_market_trade_stats", stats)
    monkeypatch.setattr(landing.catalog_routes, "api_companies", companies)
    monkeypatch.setattr(landing.securities_store, "get_securities_map", lambda: {
        t: {"ticker": t, "sector": "finance", "type": "bond" if t == "BNDX" else "stock", "logo_url": f"/logos/{t}.svg",
            "director": "private"} for t in TICKERS})
    def history(isins, days, as_of):
        calls["history"] = calls.get("history", 0) + 1
        assert days == landing.CLOSES and f"{as_of:%Y%m%d}" == CASE["session"]
        if isinstance(state.get("history"), Exception):
            raise state["history"]
        return {isin: [{"trade_date": "20261214", "close_price": 10, "turnover": 777, "open_price": 9},
                       {"trade_date": "20261215", "close_price": 11, "turnover": 778, "open_price": 9}]
                for isin in isins if isin != "UZ7000000003"}

    monkeypatch.setattr(landing.catalogue_market_store, "get_quote_history", history)
    monkeypatch.setattr(landing.news_store, "get_news_feed", news)
    monkeypatch.setattr(landing, "_summary", None)
    return state, calls


def read(path="/api/landing"):
    return TestClient(api.app, raise_server_exceptions=False).get(path)


def test_the_summary_is_public_and_holds_eight_shares_and_three_headlines(sources):
    response = read()
    assert response.status_code == 200
    body = response.json()
    assert [row["ticker"] for row in body["market"]["stocks"]] == CASE["top"]
    assert body["market"]["trade_date"] == CASE["session"]
    assert [item["id"] for item in body["news"]] == [1, 2, 3]
    assert response.headers["cache-control"] == "public, max-age=60"
    assert read("/api/v2/landing").json() == body


def test_the_summary_carries_only_what_the_page_shows(sources):
    body = read().json()
    market = body["market"]
    assert set(body) == {"ok", "issuers", "market", "news"}
    assert set(market) == {"trade_date", "stocks", "stats", "securities", "companies", "closes"}
    shown = set(CASE["top"])
    isins = {row["isin"] for row in CASE["stocks"] if row["ticker"] in shown}
    assert set(market["securities"]) == {row["ticker"] for row in market["companies"]} == shown
    assert set(market["stats"]) <= isins
    for row in market["stocks"]:
        assert set(row) <= set(landing.ROW_FIELDS)
    for row in market["stats"].values():
        assert set(row) <= set(landing.STAT_FIELDS)
    for item in body["news"]:
        assert set(item) <= set(landing.NEWS_FIELDS)
    # The closes alone: no dates, turnover or opens. A share without a history has no line.
    assert market["closes"] == {ticker: [10, 11] for ticker in shown - {"URTS"}}
    text = json.dumps(body)
    for hidden in ("KVTS", "OLDD", "NEGO", "BNDX", "largest_value", "the whole article", "director", "impact"):
        assert hidden not in text


def test_issuers_are_counted_as_companies_not_share_classes():
    assert landing.issuer_count(["HMKB", "HMKBP"]) == landing.issuer_count([])
    assert landing.issuer_count(["BRANDNEW1", "BRANDNEW2"]) == landing.issuer_count([]) + 2


def test_either_half_can_fail_without_taking_the_other_down(sources):
    state, _ = sources
    state["board"] = RuntimeError("feed is down")
    body = read().json()
    assert body["market"] is None and len(body["news"]) == 3
    state["board"], state["news"] = {"stocks": CASE["stocks"]}, RuntimeError("no database")
    landing._summary = None
    body = read().json()
    assert body["news"] is None and len(body["market"]["stocks"]) == 8


def test_prices_stand_without_their_charts_and_the_history_is_one_query(sources):
    state, calls = sources
    state["history"] = RuntimeError("catalogue is locked")
    body = read().json()
    assert body["market"]["closes"] == {} and len(body["market"]["stocks"]) == 8
    assert calls["history"] == 1


def test_the_small_chart_is_restated_after_a_split(monkeypatch):
    event = {"ticker": "UZMK"}
    monkeypatch.setattr(landing.catalogue_market_store, "get_quote_history", lambda *_: {
        "UZ1": [{"trade_date": "20261201", "close_price": 100}, {"trade_date": "20261215", "close_price": 10}]})
    monkeypatch.setattr(landing.corporate_actions, "adjust_history", lambda points, *_, **__: (
        [{**points[0], "close_price": 10.0}, points[1]], [event]))
    assert landing.closes([{"ticker": "UZMK", "isin": "UZ1"}], "20261215") == {"UZMK": [10.0, 10]}
    assert landing.closes([], "20261215") == landing.closes([{"ticker": "UZMK", "isin": "UZ1"}], None) == {}


def test_a_failed_read_is_not_remembered_and_a_good_one_is(sources):
    state, calls = sources
    good, state["board"] = state["board"], RuntimeError("feed is down")
    assert read().json()["market"] is None
    state["board"] = good
    assert read().json()["market"]
    before = calls["board"]
    for _ in range(5):
        read()
    assert calls["board"] == before


def test_a_session_without_trades_names_no_leader():
    market = landing.pick_session({"stocks": CASE["stocks"]}, CASE["stats"], "20261216")
    assert market["stocks"] == []
    assert landing.pick_session({"stocks": []}, {}, None)["stocks"] == []


def _during_the_next_session(rows):
    """The board at 15:35 the next day: uzse.uz's ticker strip has overlaid a live
    price on every share that traded in the session, keeping the official quote."""
    keep = ("last_price", "last_trade_date", "close_price", "close_date", "volume", "quantity", "trade_count")
    return [{**row, "last_price": row["last_price"] * 1.01, "last_trade_date": "2026-12-16", "last_trade_only": True,
             "close_price": row["last_price"], "close_date": row["last_trade_date"],
             "volume": None, "quantity": None, "trade_count": None,
             "session_quote": {k: row.get(k) for k in keep}}
            if row["last_trade_date"] == "2026-12-15" else row for row in rows]


def test_live_prints_during_the_session_keep_the_last_closed_session():
    # 21.12.2026, 15:35: 67 shares moved to today's last price. A print carries no
    # turnover, so today cannot be ranked yet: the home page keeps summarising the
    # last closed session, with that session's own prices — not today's price
    # beside Friday's turnover, and not an empty block.
    before = landing.pick_session({"stocks": CASE["stocks"]}, CASE["stats"], CASE["session"])
    live = _during_the_next_session(CASE["stocks"])
    assert sum(bool(row.get("last_trade_only")) for row in live) >= 6
    during = landing.pick_session({"stocks": live}, CASE["stats"], CASE["session"])
    assert during["trade_date"] == CASE["session"]
    assert during["stocks"] == before["stocks"]


def test_a_print_that_has_its_own_day_statistics_is_that_session():
    # After the close openinfo's prints arrive with the day's statistics: then
    # the print is the session and is ranked as one.
    live = _during_the_next_session(CASE["stocks"])
    stats = {isin: {**stat, "trade_date": "20261216"} for isin, stat in CASE["stats"].items()}
    during = landing.pick_session({"stocks": live}, stats, "20261216")
    assert during["trade_date"] == "20261216"
    uznf = next(row for row in during["stocks"] if row["ticker"] == "UZNF")
    assert (uznf["last_trade_date"], uznf["last_trade_only"]) == ("2026-12-16", True)
