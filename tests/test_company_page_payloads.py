"""Company pages should request issuer-sized market payloads."""

from __future__ import annotations

import reports_catalog as subject_reports_catalog
import catalogue.refresh as catalogue_refresh
import catalogue.snapshots as catalogue_snapshots
import server.market.routes as subject_server_market_routes

import asyncio
import json
from pathlib import Path

import api
import pytest


def test_market_financials_can_return_one_share_family(monkeypatch) -> None:
    monkeypatch.setattr(catalogue_snapshots, 'get_all_financials', lambda: {
        "ACME": {"year": 2026, "revenue": 2},
        "ACMEP": {"year": 2026, "revenue": 2},
        "OTHER": {"year": 2026, "revenue": 9},
    })
    monkeypatch.setattr(catalogue_refresh, 'refresh_financials_cache', lambda: None)

    body = asyncio.run(subject_server_market_routes.api_market_financials(ticker="ACME"))

    assert body["count"] == 2
    assert set(body["financials"]) == {"ACME", "ACMEP"}
    assert body["financials"]["ACME"]["revenue"] == 2000


FIXTURE = json.loads(Path("tests/fixtures/bank_gross_profit.json").read_text(encoding="utf-8"))
HMKB_2025, HMKB, _, UZTL = FIXTURE["rows"]


@pytest.fixture
def market(monkeypatch):
    """The endpoint over given rows, with the records and the filings' forms it may ask for."""
    def serve(rows, records=None, forms=None, ticker=None):
        asked = []

        def filed(tickers):
            asked.append(set(tickers))
            return {t: form for t, form in (forms or {}).items() if t in asked[-1]}

        routes = subject_server_market_routes
        monkeypatch.setattr(catalogue_snapshots, "get_all_financials", lambda: rows)
        monkeypatch.setattr(catalogue_refresh, "refresh_financials_cache", lambda: None)
        monkeypatch.setattr(routes.switches, "unified", lambda: records is not None)
        monkeypatch.setattr(routes.unified_base, "read", lambda: records or {})
        monkeypatch.setattr(routes.catalogue_organization, "filing_org_types", filed)
        return asyncio.run(routes.api_market_financials(ticker=ticker))["financials"], asked
    return serve


def _bank(form):
    return {**HMKB, "org_type": form, "annual": {**HMKB_2025, "org_type": form}}


def test_a_bank_has_no_gross_profit_in_the_market(market) -> None:
    """HMKB 9M 2026 showed 3,6 трлн of «Валовая прибыль»: line 6 of the bank form,
    net income before operating expenses."""
    rows = {"HMKB": _bank("bank"), "RECORD": _bank(None), "FILED": _bank(None), "FILEDP": _bank(None),
            "MICRO": _bank("microfinance"), "MICROB": _bank("microbank"), "MICROF": _bank(None)}
    kept = json.dumps(rows)

    served, asked = market(rows, records={"RECORD": {"kind": "bank"}, "MICROF": {"kind": "industry"}},
                           forms={"FILED": "bank", "MICROF": "microfinance"})

    for ticker, row in served.items():
        for part in (row, row["annual"], row["prior"]):
            assert part["gross_profit"] is None, ticker
        for field in ("revenue", "net_income", "operating_income"):
            assert row[field] == HMKB[field] * 1000
            assert row["annual"][field] == HMKB_2025[field] * 1000
    assert {t: r["org_type"] for t, r in served.items()} == {
        "HMKB": "bank", "RECORD": "bank", "FILED": "bank", "FILEDP": "bank",
        "MICRO": "microfinance", "MICROB": "microbank", "MICROF": "microfinance"}
    assert len(asked) == 1, "the filings are asked once for everybody"
    assert not asked[0] & {"HMKB", "RECORD", "MICRO", "MICROB"}, "only for rows whose form is unknown"
    assert json.dumps(rows) == kept, "the rows belong to their reader"


def test_other_forms_keep_the_gross_profit_they_file(market) -> None:
    rows = {"UZTL": UZTL, "JSC": {**UZTL, "org_type": "jsc"}, "INS": {**UZTL, "org_type": "insurance"},
            "NAMED": {**UZTL, "org_type": "jsc"}}

    served, _ = market(rows, records={"NAMED": {"kind": "bank"}}, forms={"UZTL": "jsc"})

    for row in served.values():
        assert row["gross_profit"] == UZTL["gross_profit"] * 1000
        assert row["prior"]["gross_profit"] == UZTL["prior"]["gross_profit"] * 1000


def test_the_filings_are_not_read_when_every_form_is_known(market) -> None:
    _, asked = market({"HMKB": _bank("bank"), "UZTL": {**UZTL, "org_type": "jsc"},
                       "NONE": {**UZTL, "gross_profit": None, "prior": None}})
    assert asked == []


def test_market_figures_survive_an_unreadable_form(market, monkeypatch) -> None:
    def broken(tickers):
        raise OSError("catalogue unavailable")

    market({})
    monkeypatch.setattr(subject_server_market_routes.catalogue_organization, "filing_org_types", broken)
    monkeypatch.setattr(catalogue_snapshots, "get_all_financials", lambda: {"UZTL": UZTL})
    body = asyncio.run(subject_server_market_routes.api_market_financials())
    assert body["financials"]["UZTL"]["revenue"] == UZTL["revenue"] * 1000
