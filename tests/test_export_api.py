"""The read-only export another project of ours reads UZStock through.

It has its own key and only GET. Prices leave restated for splits exactly once;
volume never is. A figure this site cannot stand behind leaves as null with its
reason, never as a number.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from functools import partial
from types import SimpleNamespace

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

import api
import catalogue.market_store as market_store
import catalogue.storage as storage
import corporate_actions
import db
import reports_catalog
import securities_catalog
from server.export import access, company, market, portfolio

KEY = "export-key-for-tests-0123456789abcdef"
HEADERS = {"X-Export-Key": KEY}
ROOT = "/api/export/v1"
ALSM, IDLE, BOND = "UZ7004510002", "UZ0000000IDL", "UZ0000000BND"
SECURITIES = {
    "ALSM": {"ticker": "ALSM", "isin": ALSM, "type": "stock", "share_type": "ordinary", "is_preferred": False,
             "name": "ALSKOM", "company_name": "ALSKOM AJ", "display_sector": "insurance"},
    "IDLEP": {"ticker": "IDLEP", "isin": IDLE, "type": "stock", "share_type": "preferred", "is_preferred": True,
              "name": "Idle", "company_name": "Idle AJ", "display_sector": "other"},
    "BND1": {"ticker": "BND1", "isin": BOND, "type": "bond", "share_type": "bond", "name": "Bond"},
}


def price(day, close, **over):
    return {"isin": ALSM, "trade_date": day, "close_price": close, "open_price": close, "high_price": close,
            "low_price": close, "quantity": 10, "turnover": 14950, **over}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "APP_DATA_DIR", tmp_path, raising=False)
    monkeypatch.setattr(storage, "APP_DATA_DIR", tmp_path, raising=False)
    monkeypatch.setattr(reports_catalog, "CATALOG_DB", str(tmp_path / "catalog.db"), raising=False)
    storage.get_catalog_conn().close()
    monkeypatch.setattr(securities_catalog, "get_securities_map", lambda: SECURITIES)
    monkeypatch.setenv("EXPORT_API_KEY", KEY)
    return TestClient(api.app, raise_server_exceptions=False)


def items(client, path, **params):
    response = client.get(ROOT + path, headers=HEADERS, params=params)
    assert response.status_code == 200, response.text[:300]
    body = response.json()
    assert body["contract"] == "uzstock-export-v1"
    assert response.headers["cache-control"] == "private, no-store"
    return body["items"]


def export_routes():
    return [r for r in api.app.routes if isinstance(r, APIRoute) and "/export/v1/" in r.path]


# Access ---------------------------------------------------------------------

def test_every_route_has_the_key_guard_and_only_reads():
    routes = export_routes()
    assert len([r for r in routes if r.path.startswith(ROOT)]) == 11
    assert any(r.path.startswith("/api/v2/export/v1/") for r in routes)
    for route in routes:
        assert route.methods == {"GET"}, route.path
        assert access.require_export_key in [d.call for d in route.dependant.dependencies], route.path


@pytest.mark.parametrize("path", [ROOT + "/status", "/api/v2/export/v1/status", ROOT + "/portfolio"])
def test_only_the_export_key_opens_it(client, monkeypatch, path):
    monkeypatch.setenv("ADMIN_API_SECRET", "admin-secret-0123456789")
    for headers in ({}, {"X-Export-Key": "wrong"}, {"X-Export-Key": "admin-secret-0123456789"},
                    {"X-Admin-Secret": "admin-secret-0123456789"}, {"Authorization": f"Bearer {KEY}"}):
        assert client.get(path, headers=headers).status_code == 401, headers
    for method in ("post", "put", "patch", "delete"):
        assert getattr(client, method)(path, headers=HEADERS).status_code == 405


@pytest.mark.parametrize("value", [None, "", "  ", "changeme", "short"])
def test_an_unset_or_weak_key_closes_it(client, monkeypatch, value):
    monkeypatch.delenv("EXPORT_API_KEY") if value is None else monkeypatch.setenv("EXPORT_API_KEY", value)
    assert client.get(ROOT + "/status", headers={"X-Export-Key": value or ""}).status_code == 503


# Market ---------------------------------------------------------------------

def test_securities_are_shares_only(client):
    market_store.bulk_upsert_listings([{"ticker": "ALSM", "isin": ALSM, "shares_outstanding": 300}])
    rows = {r["ticker"]: r for r in items(client, "/securities")}
    assert set(rows) == {"ALSM", "IDLEP"}
    assert rows["ALSM"] == {"ticker": "ALSM", "isin": ALSM, "issuer": "ALSKOM AJ", "name": "ALSKOM",
                            "sector": "insurance", "share_class": "ordinary", "shares_outstanding": 300,
                            "listed": True}
    assert rows["IDLEP"]["share_class"] == "preferred" and rows["IDLEP"]["listed"] is False
    assert rows["IDLEP"]["shares_outstanding"] is None


def test_prices_are_restated_once_and_volume_is_not(client):
    market_store.bulk_upsert_quote_history([price("2025-04-03", 1495.0), price("2025-10-07", 897.0)])
    old, new = items(client, "/prices/daily", tickers="ALSM")
    assert (old["date"], old["close"], old["low"], old["volume"]) == (
        "2025-04-03", pytest.approx(1495 / 3), pytest.approx(1495 / 3), 10)
    assert new["close"] == 897.0
    assert old["adjustment_version"] == new["adjustment_version"] == market.adjustment_version("ALSM") != "none"
    assert market.adjustment_version("IDLE") == "none"


def test_an_idle_day_and_an_unknown_price_are_told_apart(client):
    market_store.bulk_upsert_quote_history([
        price("2026-01-05", 900.0, quantity=0, turnover=0), price("2026-01-06", 0)])
    idle, unknown = items(client, "/prices/daily", tickers="ALSM")
    assert (idle["close"], idle["turnover"]) == (900.0, 0)
    assert (unknown["close"], unknown["turnover"]) == (None, 14950)


def test_the_whole_stored_history_leaves(client):
    first = date(2021, 12, 27)
    market_store.bulk_upsert_quote_history([
        price((first + timedelta(days=n)).strftime("%Y%m%d"), 900.0) for n in range(0, 1800, 9)])
    rows = items(client, "/prices/daily", tickers="ALSM")
    assert (len(rows), rows[0]["date"]) == (200, "2021-12-27")


def test_daily_prices_can_be_read_from_a_date_and_are_bounded(client):
    market_store.bulk_upsert_quote_history([price("2026-01-05", 900.0), price("2026-01-06", 910.0)])
    assert [r["date"] for r in items(client, "/prices/daily", tickers="alsm,BND1,NOPE", since="2026-01-06")] == ["2026-01-06"]
    many = ",".join(f"T{i}" for i in range(26))
    for params in ({}, {"tickers": many}, {"tickers": "ALSM", "since": "yesterday"}):
        assert client.get(ROOT + "/prices/daily", headers=HEADERS, params=params).status_code in (400, 422)


def test_hourly_prices(client):
    today = date.today()
    market_store.bulk_upsert_intraday_history([
        {**price((today - timedelta(days=n)).strftime("%Y%m%d"), 900.0), "hour": 11} for n in (0, 1, 40)])
    early, _, row = items(client, "/prices/hourly", tickers="ALSM")
    assert early["date"] == (today - timedelta(days=40)).isoformat()
    assert (row["hour"], row["close"], row["date"]) == (11, 900.0, date.today().isoformat())
    assert row["adjustment_version"] == market.adjustment_version("ALSM")


def test_splits_come_from_the_register(client):
    rows = items(client, "/splits")
    assert {"ticker": "ALSM", "ex_date": "2025-05-19", "ratio": 2.0, "kind": "split"} in rows


def test_splits_the_exchange_confirmed_are_exported_and_the_others_are_not(client):
    before = market.adjustment_version("IDLE")
    split = partial(corporate_actions.ExchangeSplit, ticker="IDLE", isin="UZ7000000099", ratio=2.0)
    corporate_actions.use_exchange_splits({"IDLE": (split(date="2020-01-10"), split(date="2026-11-10", ex_date="2026-11-11"))})
    assert [r for r in items(client, "/splits") if r["ticker"] == "IDLE"] == [
        {"ticker": "IDLE", "ex_date": "2026-11-11", "ratio": 2.0, "kind": "split"}]
    assert market.adjustment_version("IDLE") != before


def test_status_dates_every_dataset(client):
    market_store.bulk_upsert_quote_history([price("2026-01-06", 910.0)])
    body = client.get(ROOT + "/status", headers=HEADERS).json()
    rows = {r["dataset"]: r for r in body["items"]}
    assert body["as_of"] == "2026-01-06"
    assert rows["prices_daily"]["rows"] == 1
    updated = datetime.fromisoformat(rows["prices_daily"]["updated_at"])
    assert updated.utcoffset() == timedelta(0) and datetime.now(timezone.utc) - updated < timedelta(minutes=1)
    assert rows["dividends"] == {"dataset": "dividends", "rows": 0, "updated_at": None}
    assert set(rows) == {"prices_daily", "prices_hourly", "securities", "fundamentals", "dividends", "meetings"}


# Company --------------------------------------------------------------------

def report(year, quarter, published, form="NSBU"):
    return {"report_form": form, "year": year, "quarter": quarter, "published_at": published,
            "openinfo_report_id": f"{year}-{quarter}-{published}"}


@pytest.fixture
def statements(monkeypatch):
    def install(annual=None, quarterly=None, reports=()):
        monkeypatch.setattr(company.snapshots, "get_financials_series", lambda t, form="NSBU": annual or {})
        monkeypatch.setattr(company.snapshots, "get_financials_series_quarterly", lambda t, form="NSBU": quarterly or {})
        monkeypatch.setattr(company.filings, "get_company_reports", lambda t: list(reports))
    return install


def test_reports_carry_full_sums_and_their_publication_date(client, statements):
    statements({"2025": {"net_income": 5.0, "revenue": 7.0, "total_equity": 9.0, "total_assets": 20.0,
                         "total_liabilities": 11.0, "roe": 55}},
               {"2026Q1": {"net_income": 2.0}},
               [report(2025, 0, "2026-03-01T10:00:00"), report(2025, 0, "2026-04-20T10:00:00"),
                report(2025, 0, "2026-05-01", form="MSFO")])
    annual, quarter = items(client, "/fundamentals", tickers="ALSM")
    assert annual == {"ticker": "ALSM", "form": "NSBU", "year": 2025, "quarter": 0,
                      "published_at": "2026-04-20T10:00:00", "report_id": "2025-0-2026-04-20T10:00:00",
                      "cumulative": False, "revenue": 7000.0, "net_income": 5000.0, "equity": 9000.0,
                      "total_assets": 20000.0, "total_liabilities": 11000.0, "later_fields": []}
    # No filing of the period is known: the figure leaves undated, and a reader
    # that needs to know what was public then can refuse it.
    assert (quarter["quarter"], quarter["cumulative"], quarter["published_at"], quarter["revenue"]) == (1, True, None, None)


@pytest.mark.parametrize("quarter,published,kept", [
    (0, "2025-12-30T10:00:00", False), (0, "2026-01-02T10:00:00", True),
    (4, "2025-10-27T10:00:00", False), (3, "2025-10-27T10:00:00", True), (3, "2025-09-29", False)])
def test_a_report_cannot_be_published_before_its_period_ends(client, statements, quarter, published, kept):
    """ALSM's fourth quarter of 2018 is listed as published on 2018-10-31: whatever that
    date is, taking it would let a history test see a year's result two months early."""
    figures = {"net_income": 5.0}
    statements({"2025": figures} if not quarter else {}, {f"2025Q{quarter}": figures} if quarter else {},
               [report(2025, quarter, published)])
    (row,) = items(client, "/fundamentals", tickers="ALSM")
    assert row["published_at"] == (published if kept else None)
    assert (row["report_id"] is not None) is kept


def test_figures_taken_from_a_later_filing_are_named(client, statements):
    statements({}, {"2025Q1": {"net_income": 2.0, "revenue": 3.0, "comparative_sources": {"revenue": {"url": "x"}},
                               "supplemental_sources": {"total_assets": {"url": "y"}}}}, [report(2025, 1, "2025-05-01")])
    (row,) = items(client, "/fundamentals", tickers="ALSM")
    assert row["later_fields"] == ["revenue", "total_assets"]


def test_an_unreliable_multiple_keeps_its_reason_and_loses_its_value(client, monkeypatch):
    async def inputs(ticker=None):
        return {}
    monkeypatch.setattr(company.valuations, "_market_inputs", inputs)
    monkeypatch.setattr(company.valuations, "_multiples_payload", lambda _i: {"items": [
        {"ticker": "ALSM", "pe": {"value": 5.5, "calculation_status": "CALCULATED", "financial_period": "2025A"},
         "pb": {"value": 1.2, "calculation_status": "STALE_PRICE"}, "roe": None},
        {"ticker": "BND1", "pe": {"value": 1, "calculation_status": "CALCULATED"}}]})
    (row,) = items(client, "/multiples")
    assert row == {"ticker": "ALSM", "pe": 5.5, "pe_status": "CALCULATED", "pb": None, "pb_status": "STALE_PRICE",
                   "roe": None, "roe_status": "NO_DATA", "financial_period": "2025A"}


def test_multiples_are_calculated_off_the_loop_that_serves_the_site(client, monkeypatch):
    import asyncio
    on_loop = []

    async def inputs(ticker=None):
        return {}

    def payload(_inputs):
        try:
            asyncio.get_running_loop()
            on_loop.append(True)
        except RuntimeError:
            on_loop.append(False)
        return {"items": []}
    monkeypatch.setattr(company.valuations, "_market_inputs", inputs)
    monkeypatch.setattr(company.valuations, "_multiples_payload", payload)
    assert items(client, "/multiples") == []
    assert on_loop == [False]


def dividend(filing, ticker="ALSM", decided="2026-06-29", **over):
    return {"ticker": ticker, "filing_id": filing, "org_id": ticker[:4], "decision_date": decided,
            "pub_date": f"2026-07-08T12:0{filing[-1]}:00", "ordinary_amount": 30.0, "ordinary_start": "2026-07-01",
            "ordinary_end": "2026-08-27", "preferred_amount": 60.0, "preferred_start": "2026-07-02",
            "preferred_end": "2026-08-28", **over}


def test_dividends_are_restated_for_splits_by_their_decision(client):
    import dividends
    # Decided before both of ALSM's issues and published between them.
    dividends.replace_snapshot([dividend("1", decided="2025-03-01", pub_date="2025-06-05T10:00:00")])
    (row,) = items(client, "/dividends")
    assert row == {"ticker": "ALSM", "filing_id": "1", "decision_date": "2025-03-01",
                   "published_at": "2025-06-05T10:00:00", "amount": pytest.approx(10.0),
                   "pay_start": "2026-07-01", "pay_end": "2026-08-27"}


def test_every_filing_leaves_with_the_amount_of_the_shares_own_class(client):
    import dividends
    dividends.replace_snapshot([dividend("1"), dividend("2", "IDLEP"), dividend("3", decided="2025-12-01")])
    rows = {(r["ticker"], r["filing_id"]): (r["amount"], r["pay_start"]) for r in items(client, "/dividends")}
    assert rows == {("ALSM", "1"): (30.0, "2026-07-01"), ("ALSM", "3"): (30.0, "2026-07-01"),
                    ("IDLEP", "2"): (60.0, "2026-07-02")}


def test_one_dividend_filed_twice_is_one_dividend(client):
    """UPOS filed 4098 and 4099 minutes apart: the ordinary amount was corrected and the
    preferred repeated, so a year's sum counted the preferred dividend twice."""
    import dividends
    dividends.replace_snapshot([dividend("8", "IDLEP", ordinary_amount=15.43), dividend("9", "IDLEP", ordinary_amount=18.33)])
    assert [(r["filing_id"], r["amount"]) for r in items(client, "/dividends")] == [("9", 60.0)]


def test_bank_npl_needs_a_ticker_of_ours(client, monkeypatch):
    payload = {"kind": "npl", "date": "2026-11-01", "source_url": "https://cbu.uz/x", "rows": [
        {"ticker": "ALSM", "npl_pct": 3.5}, {"ticker": None, "npl_pct": 9.0}, {"ticker": "IDLEP", "npl_pct": None}]}
    monkeypatch.setattr(company, "_npl_payloads", lambda: [payload])
    assert items(client, "/banks") == [{"ticker": "ALSM", "date": "2026-11-01", "usable_from": "2026-12-16",
                                          "npl_pct": 3.5, "source_url": "https://cbu.uz/x"}]


def test_events_are_meetings_and_share_issues(client):
    import meetings
    import corporate_events
    meetings.replace_snapshot([{"announcement_id": "7", "ticker": "ALSM", "title": "t", "organization": "o",
                                "meeting_date": "2027-01-13T10:00:00", "pub_date": "2026-12-23T12:20:11"}])
    corporate_events.save_documents([
        {"source_url": url, "published_at": "2026-10-22T09:00:00", "code": code, "tickers": ["ALSM", "BND1"],
         "event_date": "2026-10-21", "global_fact_id": url,
         "facts": [{"source_field": "paper_type", "value": paper}]}
        for code, url, paper in ((25, "9", "1"), (25, "bond", "3"), (8, "8", "1"))])
    assert items(client, "/events") == [
        {"ticker": "ALSM", "type": "share_issue", "event_date": "2026-10-21", "published_at": "2026-10-22T09:00:00", "source_id": "25:9"},
        {"ticker": "ALSM", "type": "meeting", "event_date": "2027-01-13", "published_at": "2026-12-23T12:20:11", "source_id": "meeting:7"}]


# Portfolio ------------------------------------------------------------------

def test_portfolio_is_one_configured_account_without_personal_data(client, monkeypatch):
    asked = []
    row = {"id": "secret-id", "sequence": 1, "ticker": "ALSM", "kind": "buy", "trade_date": "2026-01-05", "quantity": "10",
           "price": "900", "fees": "90", "amount": None, "note": "private note", "user_id": 42, "email": "a@b.c"}
    monkeypatch.setattr(portfolio, "_ledger", lambda: SimpleNamespace(
        list_transactions=lambda user: asked.append(user) or [row]))
    monkeypatch.delenv("EXPORT_PORTFOLIO_USER_ID", raising=False)
    assert client.get(ROOT + "/portfolio", headers=HEADERS).status_code == 503
    monkeypatch.setenv("EXPORT_PORTFOLIO_USER_ID", "42")
    assert items(client, "/portfolio") == [{"ticker": "ALSM", "kind": "buy", "trade_date": "2026-01-05",
                                            "quantity": 10.0, "price": 900.0, "fees": 90.0, "amount": None}]
    assert asked == [42]
    # Nobody chooses the account from outside.
    client.get(ROOT + "/portfolio", headers=HEADERS, params={"user_id": 7, "account": 7})
    assert asked == [42, 42]
