"""The home page's public summary: what a reader without an account may see.

Everything else about the market needs a session (tests/test_member_access.py).
The owner approved this exception on 2026-12-17: the session's date, the number
of issuers, six shares and three headlines, and nothing besides.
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
    monkeypatch.setattr(landing.news_store, "get_news_feed", news)
    monkeypatch.setattr(landing, "_summary", None)
    return state, calls


def read(path="/api/landing"):
    return TestClient(api.app, raise_server_exceptions=False).get(path)


def test_the_summary_is_public_and_holds_six_shares_and_three_headlines(sources):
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
    assert set(market) == {"trade_date", "stocks", "stats", "securities", "companies"}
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
    assert body["news"] is None and len(body["market"]["stocks"]) == 6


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
