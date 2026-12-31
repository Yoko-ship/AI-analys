"""A security's day statistics only ever move forward in time.

The market board joins two feeds: the live uzse row (price, its own day) and the
per-trade statistics the nightly collector pushes (turnover, trade count, largest
trade). When the two describe different sessions the page shows a turnover that
belongs to no quote — NGQS rendered 16.07's 251 246 UZS over 6 trades beside its
24.07 price of 23 900, a session whose real figures were 287 900 over 4.

Half of that is a display rule (``tradeStatsApply``, pinned in
tests/valuation.test.js). The other half is this one: the ingest must not write a
security's statistics backwards. The backfill path derives an untraded security's
"last trading day" from the board and asks openinfo for it, so a lagging board row
— or an archive that answers for the wrong date — could otherwise overwrite a
fresh session with an older one and make the display rule discard live data.
"""
from __future__ import annotations

import asyncio
import pytest

import reports_catalog as rc
import catalogue.market_store as catalogue_market_store
import catalogue.storage as catalogue_storage


@pytest.fixture()
def catalog_db(tmp_path, monkeypatch):
    path = tmp_path / "catalog.db"
    monkeypatch.setattr(catalogue_storage, "_catalog_db_path", lambda: str(path))
    conn = catalogue_storage.get_catalog_conn()
    conn.close()
    return str(path)


def _row(day: str, value: float, trades: int) -> dict:
    return {"isin": "UZ7042650000", "trade_date": day, "total_value": value,
            "total_qty": 14, "trade_count": trades, "avg_price": value / max(trades, 1),
            "close_price": 23900, "open_price": 20000, "high_price": 24000,
            "low_price": 20000}


def _stored() -> dict:
    return catalogue_market_store.get_all_trade_stats()["UZ7042650000"]


@pytest.mark.parametrize("quote_stamp", ["2026-11-03T16:31:00+00:00", None])
def test_reader_quote_timestamp_comes_from_successful_quotes_not_stats_or_failed_run(monkeypatch, quote_stamp):
    from server.market import routes

    facts = [{"field": "last_run", "value_text": "2026-11-04T16:30:05+00:00"},
             {"field": "last_run_status", "value_text": "exit 1"}]
    if quote_stamp:
        facts.append({"field": "quotes_last_run", "value_text": quote_stamp})
    monkeypatch.setattr(routes.catalogue_facts, "get_facts", lambda *args: facts)
    monkeypatch.setattr(catalogue_market_store, "get_all_trade_stats", lambda: {
        "UZ7042650000": {"trade_date": "20261104", "updated_at": "2026-11-04 16:30:00"}})
    response = asyncio.run(routes.api_market_trade_stats())
    assert response["quotes_refreshed_at"] == quote_stamp
    assert response["refreshed_at"] == "2026-11-04T16:30:00Z"


@pytest.mark.parametrize("live_stamp, expected", [
    ("2026-12-21T10:35:00+00:00", "2026-12-21T10:35:00+00:00"),   # a live read after the morning pass
    ("2026-12-20T11:05:00+00:00", "2026-12-21T04:30:00+00:00"),   # yesterday's live read is older
])
def test_reader_quote_timestamp_is_the_newest_successful_price_read(monkeypatch, live_stamp, expected):
    # During the session the board moves on uzse.uz's live prints; the header
    # must not keep saying the prices are from the morning's quote pass.
    from server.market import routes

    facts = [{"field": "quotes_last_run", "value_text": "2026-12-21T04:30:00+00:00"},
             {"field": "live_prints_last_run", "value_text": live_stamp}]
    monkeypatch.setattr(routes.catalogue_facts, "get_facts", lambda *args: facts)
    monkeypatch.setattr(catalogue_market_store, "get_all_trade_stats", lambda: {})
    assert asyncio.run(routes.api_market_trade_stats())["quotes_refreshed_at"] == expected


@pytest.mark.parametrize("prefix", ["/api", "/api/v2"])
@pytest.mark.parametrize("facts, expected", [
    ([{"field": "quotes_last_run", "value_text": "2026-12-28 04:30:00"},
      {"field": "live_prints_last_run", "value_text": "2026-12-28 11:04:00"}], "2026-12-28T11:04:00Z"),
    ([{"field": "last_run", "value_text": "2026-12-28T11:30:00+00:00"}], None),
])
def test_the_footer_reads_the_board_headers_own_quote_time_without_an_account(monkeypatch, prefix, facts, expected):
    # The footer of every page states when the prices were read. It must be the board's
    # moment, and one timestamp must not cost a read of every security's statistics.
    from fastapi.testclient import TestClient
    import api
    from server.market import routes

    monkeypatch.setattr(routes.catalogue_facts, "get_facts", lambda *args: facts)
    monkeypatch.setattr(catalogue_market_store, "get_all_trade_stats", lambda: {})
    board = asyncio.run(routes.api_market_trade_stats())["quotes_refreshed_at"]
    monkeypatch.setattr(catalogue_market_store, "get_all_trade_stats", lambda: pytest.fail("read the statistics"))
    response = TestClient(api.app).get(prefix + "/market/quotes-time")
    assert response.status_code == 200
    assert response.json() == {"ok": True, "quotes_refreshed_at": expected}
    assert board == expected
    assert int(response.headers["x-max-age"]) > 0


class TestTradeStatsAreMonotonic:
    def test_a_newer_session_replaces_the_stored_one(self, catalog_db) -> None:
        catalogue_market_store.bulk_upsert_trade_stats([_row("20260716", 251245.59, 6)])
        assert catalogue_market_store.bulk_upsert_trade_stats([_row("20260724", 287900.0, 4)]) == 1

        stored = _stored()
        assert stored["trade_date"] == "20260724"
        assert stored["total_value"] == pytest.approx(287900.0)
        assert stored["trade_count"] == 4

    def test_an_older_session_is_refused(self, catalog_db) -> None:
        catalogue_market_store.bulk_upsert_trade_stats([_row("20260724", 287900.0, 4)])
        # A backfill for a stale board date must not undo the live session.
        assert catalogue_market_store.bulk_upsert_trade_stats([_row("20260716", 251245.59, 6)]) == 0

        stored = _stored()
        assert stored["trade_date"] == "20260724"
        assert stored["total_value"] == pytest.approx(287900.0)

    def test_the_same_session_still_corrects_itself(self, catalog_db) -> None:
        # A re-run later in the day sees more executions of the same session; that
        # correction has to land, so the guard is >=, not >.
        catalogue_market_store.bulk_upsert_trade_stats([_row("20260724", 54000.0, 1)])
        assert catalogue_market_store.bulk_upsert_trade_stats([_row("20260724", 287900.0, 4)]) == 1
        assert _stored()["total_value"] == pytest.approx(287900.0)

    def test_a_dateless_row_cannot_wipe_a_stored_session(self, catalog_db) -> None:
        catalogue_market_store.bulk_upsert_trade_stats([_row("20260724", 287900.0, 4)])
        assert catalogue_market_store.bulk_upsert_trade_stats([_row("", 0.0, 0)]) == 0
        assert _stored()["trade_date"] == "20260724"

    def test_a_first_sighting_is_always_written(self, catalog_db) -> None:
        assert catalogue_market_store.bulk_upsert_trade_stats([_row("20260716", 251245.59, 6)]) == 1
        assert _stored()["trade_date"] == "20260716"
