"""P/E, P/B and ROE are prepared once for everyone, not for each visitor.

Measured on production on 2026-12-25: a company page waited 2.3-3.6 s for its
multiples and the market table 0.9-2.2 s. Every request read the statements,
ratios and listings of the whole market before it looked whether the answer
was already there.
"""
import asyncio
import json
import threading
import time

import pytest
from starlette.requests import Request

import catalogue.market_store as market_store
import catalogue.ratios as ratios
import catalogue.snapshots as snapshots
import catalogue.version as catalogue_version
import data_quality
import securities_catalog
from server.market import board, multiples, routes
from server.metrics import base as unified_base

ROW = {"isin": "UZ7011340005", "type": "stock", "currency": "UZS", "last_trade_date": "23.12.2026",
       "volume": 1.0, "trade_count": 1, "shares_outstanding": 1_000_000}


class Source:
    """The five tables and the two boards, with a count of how often they are read."""

    def __init__(self):
        self.reads, self.price, self.revenue, self.gate, self.fail = 0, 1000.0, 5_000.0, None, False

    def financials(self, *_):
        self.reads += 1
        if self.gate:
            assert self.gate.wait(10)
        if self.fail:
            raise RuntimeError("source unavailable")
        return {t: {"ticker": t, "year": 2025, "quarter": 0, "revenue": self.revenue, "net_income": 100.0,
                    "total_equity": 500.0, "total_assets": 900.0} for t in ("ACME", "OTHER")}

    async def board(self, kind, *, refresh=False):
        if kind == "bond":
            return {"stocks": []}
        return {"stocks": [{**ROW, "ticker": t, "last_price": self.price, "market_cap": self.price * 1_000_000}
                           for t in ("ACME", "OTHER")]}


@pytest.fixture
def source(monkeypatch, tmp_path):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.sqlite3"))
    monkeypatch.setenv("AUDIT_DB_PATH", str(tmp_path / "audit.sqlite3"))
    stand_in = Source()
    # What is prepared once is tested here, not the unified figures laid over it.
    monkeypatch.setattr(unified_base, "read", dict)
    monkeypatch.setattr(unified_base, "current", dict)
    monkeypatch.setattr(board, "_cached_market_board", stand_in.board)
    monkeypatch.setattr(securities_catalog, "get_securities_map", lambda: {
        t: {"ticker": t, "name": t, "type": "stock", "shares_outstanding": 1_000_000} for t in ("ACME", "OTHER")})
    monkeypatch.setattr(snapshots, "get_all_financials", stand_in.financials)
    monkeypatch.setattr(ratios, "get_all_ratios_cached", dict)
    monkeypatch.setattr(market_store, "get_all_listings", dict)
    monkeypatch.setattr(market_store, "get_all_trade_stats", dict)
    multiples.clear()
    yield stand_in
    if stand_in.gate:
        stand_in.gate.set()
    multiples.clear()


def ask(ticker=None, view="full"):
    request = Request({"type": "http", "method": "GET", "path": "/api/market/multiples", "headers": [], "query_string": b""})
    return json.loads(asyncio.run(routes.api_market_multiples(request, view=view, ticker=ticker)).body)


def audited():
    from audit import store
    store.init()
    store.finish_run(store.start_run("test"), status="ok", instruments=0, rules_run=0, counts={}, duration_ms=0)


def cap(ticker="ACME"):
    return ask(ticker)["items"][0]["market_cap_class"]


def until(condition, seconds=5):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(.01)
    return False


def test_every_page_reads_the_one_prepared_answer(source):
    table = ask(view="board")
    one, other = ask("acme"), ask("OTHER")
    assert source.reads == 1, "a company page must not read the market's statements again"
    assert table["count"] == 2
    assert (one["count"], one["issuers"], [r["ticker"] for r in one["items"]]) == (1, 1, ["ACME"])
    assert len(one["by_issuer"]) == 1
    assert one["items"][0]["pe"]["value"] == other["items"][0]["pe"]["value"] is not None
    assert ask("NOSUCH")["count"] == 0


def test_a_new_price_shows_without_making_a_reader_wait(source):
    assert cap() == 1e9
    source.gate, source.price = threading.Event(), 2000.0
    assert cap() == 1e9, "the reader is answered while the next answer is prepared"
    source.gate.set()
    assert until(lambda: cap() == 2e9)
    assert source.reads == 2


def test_a_corrected_ratio_or_a_finished_audit_starts_the_next_answer_at_once(source):
    cap()
    ratios.invalidate_ratios_cache()
    cap()
    assert until(lambda: source.reads == 2)
    audited()
    cap()
    assert until(lambda: source.reads == 3)


@pytest.mark.parametrize("turn", ["leaves one behind", "meets none"])
def test_a_preparation_ends_with_the_test_that_began_it(source, monkeypatch, turn):
    """One still storing its figures when the stand-ins were taken away read the real records,
    and the next test counted that reading as its own: 4 where it waited for 3 (2026-12-28)."""
    assert not [t for t in threading.enumerate() if t.name == "last-good"]
    cap()
    monkeypatch.setattr(multiples, "_keep_figures", lambda payload: time.sleep(.3))
    ratios.invalidate_ratios_cache()
    cap()
    assert until(lambda: source.reads == 2)


def test_what_another_process_writes_is_picked_up_within_a_minute(source, monkeypatch):
    """The collectors write to the database from outside: nothing here is told of it."""
    from server import last_good
    cap()
    real = last_good.now
    monkeypatch.setattr(last_good, "now", lambda: real() + multiples.MAX_AGE_S + 1)
    cap()
    assert until(lambda: source.reads == 2)


def test_a_period_withdrawn_by_hand_is_never_served_late(source):
    cap()
    source.revenue = 7_000.0
    data_quality.set_publication_hold("ACME", "NSBU", 2025, 0, True, "review", "admin")
    ask("ACME")
    assert source.reads == 2, "the reader waited for the answer that knows of the decision"


def test_a_failed_preparation_keeps_the_last_answer(source):
    cap()
    source.fail, source.price = True, 2000.0
    assert cap() == 1e9
    assert until(lambda: source.reads == 2)
    source.fail = False
    assert until(lambda: cap() == 2e9)


# ------------------------------------------------------------------ a release
def restart(monkeypatch):
    """A new process: empty memory, and the exchange's board not read yet."""
    multiples.clear()

    async def not_yet(kind, *, refresh=False):
        raise AssertionError("waited for the board")
    monkeypatch.setattr(board, "_cached_market_board", not_yet)


def test_the_answer_outlives_a_release(source, monkeypatch):
    before = ask("ACME")["items"]
    restart(monkeypatch)
    assert ask("ACME")["items"] == before
    assert source.reads == 1


def test_the_stored_answer_is_replaced_even_if_nothing_warms_the_server(source):
    cap()
    multiples.clear()
    source.price = 2000.0

    async def visit():
        first = await multiples.aread()
        while multiples._prepared.peek(catalogue_version.reviews()) is None:
            await asyncio.sleep(.01)
        return first, await multiples.aread()
    first, second = asyncio.run(asyncio.wait_for(visit(), 5))
    assert [answer["items"][0]["market_cap_class"] for answer in (first, second)] == [1e9, 2e9]


@pytest.mark.parametrize("change", ["old", "rules", "review", "audit"])
def test_a_stored_answer_that_may_be_wrong_is_not_served(source, monkeypatch, change):
    import public_contract
    cap()
    multiples.clear()
    source.price = 2000.0
    if change == "old":
        monkeypatch.setattr(multiples, "STORED_FOR_S", -1)
    elif change == "rules":
        monkeypatch.setattr(public_contract, "CONTRACT_VERSION", "next")
    elif change == "review":
        data_quality.set_publication_hold("ACME", "NSBU", 2025, 0, True, "review", "admin")
    else:
        audited()
    assert cap() == 2e9


@pytest.mark.parametrize("before", ["unified-4", "unified-5"])
def test_an_answer_stored_before_a_figure_was_added_is_not_served(source, monkeypatch, before):
    """The pages would show UZMK's blanks («unified-4»), or figures without their calculation («unified-5»), for a quarter of an hour after the release."""
    now = multiples._SHAPE
    monkeypatch.setattr(multiples, "_SHAPE", before)
    cap()
    multiples.clear()
    source.price = 2000.0
    monkeypatch.setattr(multiples, "_SHAPE", now)
    assert cap() == 2e9


def test_an_unwritable_database_does_not_cost_the_answer(source, monkeypatch):
    def broken(*_):
        raise OSError("disk full")
    monkeypatch.setattr(multiples.filings, "set_state", broken)
    assert cap() == 1e9


def test_the_server_prepares_it_before_anyone_asks(source, monkeypatch):
    from reporting import reads
    from server.bonds import prepared as bonds
    from server.catalog import compare_ready, issuer_service, jobs, peer_pack
    from server.company import chart_events, summaries
    from server.comparison import prepared as comparison
    from server.news import prepared as news
    from server.terminal import market_table

    async def nothing():
        return None
    monkeypatch.setattr(market_table, "aread", nothing)
    monkeypatch.setattr(peer_pack, "abuild", nothing)
    monkeypatch.setattr(issuer_service, "aregistry", nothing)
    # The other answers read the same statements for themselves; only this one's reading is counted.
    for other in (bonds, news, comparison, chart_events, summaries):
        monkeypatch.setattr(other, "prepare", nothing)
    for other in (compare_ready, reads):
        monkeypatch.setattr(other, "keep_ready", lambda: None)
    asyncio.run(jobs._catalog_warm_once())
    assert source.reads == 1
    cap()
    assert source.reads == 1
