"""/api/company/{ticker}/splits — the register behind the «Сплиты» sub-tab.

The endpoint serves the events every price series on the site is back-adjusted
by — corporate_actions.CORPORATE_ACTIONS and uzse.uz's own list of splits — so
the table a reader sees and the chart above it can never disagree. What is pinned here:
the order (oldest first, as the story reads), the compounding (ALKB's two
rows multiply to the 205× the unadjusted chart actually stepped by), and
that a ticker with no events answers ok-empty rather than 404 — «сплитов не
зафиксировано» is the honest content for ~100 of the ~110 securities.
"""
from __future__ import annotations

import importlib

import corporate_actions
import pytest
from fastapi.testclient import TestClient

api = importlib.import_module("api")
pytestmark = pytest.mark.usefixtures("authenticated_reader")


@pytest.fixture()
def client():
    return TestClient(api.app)


def test_alkb_carries_both_events_oldest_first(client):
    d = client.get("/api/company/alkb/splits").json()
    assert d["ok"] is True
    assert d["ticker"] == "ALKB"
    assert [i["kind"] for i in d["items"]] == ["split", "bonus"]
    assert d["items"][0]["ex_date"] < d["items"][1]["ex_date"]
    total = 1.0
    for item in d["items"]:
        total *= item["ratio"]
    # 121 × 205/121: the product, not either row alone, explains the step.
    assert round(total) == 205
    for item in d["items"]:
        assert item["factor"] == pytest.approx(1.0 / item["ratio"], rel=1e-6)
        assert item["source"].startswith("https://")


def test_no_events_is_an_ok_empty_list_not_a_404(client):
    resp = client.get("/api/company/UVGT/splits")
    assert resp.status_code == 200
    d = resp.json()
    assert d["ok"] is True
    assert d["items"] == []


def exchange(ticker, isin, day, ratio, ex_date=None, matched=()):
    corporate_actions.use_exchange_splits({ticker: (corporate_actions.ExchangeSplit(
        ticker=ticker, isin=isin, date=day, ratio=ratio, ex_date=ex_date, matched=matched),)})


def test_urts_shows_the_exchanges_date_and_coefficient(client):
    exchange("URTS", "UZ7043200003", "2024-11-25", 5.0, matched=("2024-11-26",))
    (item,) = client.get("/api/company/URTS/splits").json()["items"]
    assert (item["exchange_date"], item["ratio"], item["prices_adjusted"]) == ("2024-11-25", 5.0, True)
    assert item["exchange_source"] == "https://uzse.uz/isu_infos/STK?isu_cd=UZ7043200003"
    # What the register says about the same event stays: a free issue, and its filing.
    assert (item["ex_date"], item["kind"]) == ("2024-11-26", "bonus")
    assert item["source"].startswith("https://new-api.openinfo.uz/")


def test_one_exchange_line_for_two_registered_events_dates_neither(client):
    exchange("ALSM", "UZ7045320007", "2025-10-07", 3.0, matched=("2025-05-19", "2025-09-26"))
    items = client.get("/api/company/ALSM/splits").json()["items"]
    assert [(i["ex_date"], i["ratio"], i["exchange_date"]) for i in items] == [
        ("2025-05-19", 2.0, None), ("2025-09-26", 1.5, None)]
    assert all(i["exchange_source"] for i in items)


@pytest.mark.parametrize("ex_date,adjusted", [("2026-11-11", True), (None, False)])
def test_a_split_known_only_from_the_exchange(client, ex_date, adjusted):
    exchange("UVGT", "UZ7000000099", "2026-11-10", 2.0, ex_date=ex_date)
    (item,) = client.get("/api/company/UVGT/splits").json()["items"]
    assert (item["exchange_date"], item["ex_date"]) == ("2026-11-10", ex_date or "2026-11-10")
    assert (item["kind"], item["prices_adjusted"], item["source"]) == ("split", adjusted, item["exchange_source"])
