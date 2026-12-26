"""Company pages should request issuer-sized market payloads."""

from __future__ import annotations

import reports_catalog as subject_reports_catalog
import catalogue.refresh as catalogue_refresh
import catalogue.snapshots as catalogue_snapshots
import server.market.routes as subject_server_market_routes

import asyncio

import api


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
