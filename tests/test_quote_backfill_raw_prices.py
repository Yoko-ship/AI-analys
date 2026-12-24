"""The price store holds what the exchange printed; readers restate it once.

`backfill_quote_history` used to store closes that `fetch_price_history` had
already restated for splits, and every reader restated them again: ALSM's 1 495
of 03.04.2025 was stored as 498 and shown as 166.
"""
from __future__ import annotations

import pytest

import catalogue.market_store as market_store
import catalogue.storage as storage
import collectors.financials.delivery as delivery
import collectors.financials.history as history
import collectors.openinfo.market as openinfo_market
import collectors.openinfo.transport as transport
import corporate_actions
import db
import reports_catalog

ISIN = "UZTESTSPLIT1"
PRICES = ("close_price", "open_price", "high_price", "low_price")


def conclusion(day, price):
    return {"date": day, "close": price, "open": price, "high": price, "low": price,
            "change": 0.0, "trading_volume": 10.0, "trading_value": price * 10}


@pytest.fixture
def backfill(monkeypatch):
    """Run the real backfill over a faked archive; return the rows it sends."""
    def run(ticker, points, months=240):
        sent = []
        monkeypatch.setattr(transport, "_make_session", lambda: object())
        monkeypatch.setattr(transport, "_json_get",
                            lambda *_a, **_k: {"ticker": ticker, "results": [dict(p) for p in points]})
        monkeypatch.setattr(history, "_history_universe", lambda: {ISIN})
        monkeypatch.setattr(history.time, "sleep", lambda _s: None)
        monkeypatch.setattr(delivery, "_post", lambda _path, body: sent.extend(body["history"]) or 0)
        assert history.backfill_quote_history(months) == 0
        return sent
    return run


@pytest.mark.parametrize("ticker", sorted(corporate_actions.CORPORATE_ACTIONS))
def test_backfill_stores_the_printed_price_for_every_split_security(backfill, ticker):
    first_event = min(a.ex_date for a in corporate_actions.actions_for(ticker))
    before = f"{int(first_event[:4]) - 1}-03-03"
    (row,) = backfill(ticker, [conclusion(before, 1495.0)])
    assert [row[field] for field in PRICES] == [1495.0] * 4


def test_a_reader_restates_a_backfilled_price_exactly_once(backfill):
    rows = backfill("ALSM", [conclusion("2025-04-03", 1495.0), conclusion("2025-10-07", 897.0)])
    shown, _ = corporate_actions.adjust_history(rows, "ALSM", date_key="trade_date", price_fields=PRICES)
    assert [r["close_price"] for r in shown] == [pytest.approx(1495 / 3), 897.0]


def test_a_reload_repairs_a_restated_price_and_repeating_it_changes_nothing(backfill, tmp_path, monkeypatch):
    monkeypatch.setattr(db, "APP_DATA_DIR", tmp_path, raising=False)
    monkeypatch.setattr(storage, "APP_DATA_DIR", tmp_path, raising=False)
    monkeypatch.setattr(reports_catalog, "CATALOG_DB", str(tmp_path / "catalog.db"), raising=False)
    # What the old backfill left behind.
    market_store.bulk_upsert_quote_history([
        {"isin": ISIN, "trade_date": "2025-04-03", **dict.fromkeys(PRICES, 1495 / 3)}])
    for _ in range(2):
        market_store.bulk_upsert_quote_history(backfill("ALSM", [conclusion("2025-04-03", 1495.0)]))
        (stored,) = market_store.get_quote_history([ISIN], 3650)[ISIN]
        assert [stored[field] for field in PRICES] == [1495.0] * 4


def test_the_chart_feed_is_still_restated(monkeypatch):
    monkeypatch.setattr(transport, "_json_get", lambda *_a, **_k: {
        "ticker": "ALSM", "results": [conclusion("2025-04-03", 1495.0)]})
    data = openinfo_market.fetch_price_history(ISIN, session=object(), months=24)
    assert data["points"][0]["close"] == pytest.approx(1495 / 3)
    assert data["adjustments"]
