"""The catalogue must not recompute the market to show one company.

Measured on production on 2026-12-22: «Оценка» took 43 s for a bank and 61 s
for an industrial issuer, «Дивиденды» 119 s, and the first comparing tab some
150 s. Every opening re-parsed each peer's stored filings, and each audit run
(one per quote load, every five minutes) dropped whatever had been kept.
"""
import asyncio
import threading
import time

import pytest
from fastapi.testclient import TestClient

import api
from test_quarterly_form_store import FILED, cache, catalogue, quarters, store  # noqa: F401 — fixtures


def _until(condition, seconds=5):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(.005)
    return False


# ------------------------------------------------------------ parsed filings
def test_a_stored_filing_is_parsed_once_however_often_it_is_read(catalogue, monkeypatch):
    from catalogue import parsing, snapshots
    parsed, real = [], parsing.compute_filing_values
    monkeypatch.setattr(parsing, "compute_filing_values", lambda *a: parsed.append(1) or real(*a))
    store()
    first = quarters()["2026Q3"]
    assert {k: first.get(k) for k in FILED} == FILED
    once = len(parsed)
    assert once == 1
    snapshots.stored_forms("633")["2026Q3"][1]["revenue"] = -1  # a reader's own edit
    assert quarters()["2026Q3"] == first
    assert len(parsed) == once, "a stored version never changes, so it is not parsed again"
    store(quarter=2)
    assert "2026Q2" in quarters()
    assert len(parsed) == once + 1, "only the new filing is parsed"


# ------------------------------------------------------------- what a cache key holds
def test_the_catalogue_key_follows_its_inputs_and_not_the_audit_runs(catalogue, monkeypatch):
    import audit.store as audit_store
    import data_quality
    from server.catalog import peer_pack
    monkeypatch.setenv("AUDIT_DB_PATH", str(catalogue / "audit.db"))
    store()
    # The seed's rows were written a moment ago; pushes come later than that.
    from catalogue.storage import get_catalog_conn
    conn = get_catalog_conn()
    with conn:
        conn.execute("UPDATE catalog_financials SET updated_at='2026-12-21 00:00:00'")
    conn.close()
    seen = [peer_pack.fingerprint()]
    run = audit_store.start_run("ingest:quotes")
    audit_store.finish_run(run, status="failed", instruments=1, rules_run=1, counts={}, duration_ms=1)
    assert audit_store.latest_run()["id"] == run
    assert peer_pack.fingerprint() == seen[0], "an audit run changes no figure of the catalogue"

    def changed(what):
        key = peer_pack.fingerprint()
        assert key not in seen, f"{what} must show at once"
        seen.append(key)

    store(quarter=2)
    changed("a new filing")
    cache({"revenue": 5.0}, year=2025, quarter=0)
    changed("figures the collector pushed")
    data_quality.set_publication_hold("CBSK", "NSBU", 2026, 3, True, "review", "admin")
    changed("a period put on hold")
    data_quality.set_publication_hold("CBSK", "NSBU", 2026, 3, False, "review", "admin")
    changed("a period released")
    conn = get_catalog_conn()
    with conn:
        conn.execute("INSERT INTO data_corrections (id, ticker, dataset, form, year, quarter, field, value_thousands_uzs, "
                     "source_url, source_reference, reason, status, created_by, created_at) VALUES "
                     "('c1','CBSK','financials','NSBU',2026,3,'revenue',7,'u','r','x','draft','a','2026-12-22')")
    conn.close()
    assert peer_pack.fingerprint() == seen[-1], "a draft is not a decision and moves nothing"
    conn = get_catalog_conn()
    with conn:
        conn.execute("UPDATE data_corrections SET status='approved' WHERE id='c1'")
    conn.close()
    changed("an approved correction")
    assert peer_pack.fingerprint() == seen[-1], "and stands still otherwise"


# ------------------------------------------------------------- the last good result
def test_the_last_good_result_is_served_while_the_next_one_is_built():
    from server.last_good import LastGood
    gate, builds = threading.Event(), []

    def build():
        builds.append(1)
        if len(builds) > 1:
            assert gate.wait(5)
        return len(builds)
    kept = LastGood(build)
    assert kept.peek() is None
    assert kept.get("a") == 1 and kept.get("a") == 1
    assert kept.get("b") == 1, "a reader does not wait for the rebuild"
    assert kept.get("b") == 1
    gate.set()
    assert _until(lambda: kept.get("b") == 2)
    assert len(builds) == 2, "one rebuild however many readers ask"


def test_a_change_during_a_build_starts_the_next_one_without_another_reader():
    """The only reader to ask after the change was served the old result, and nothing
    was built from the change until someone came again."""
    from server.last_good import LastGood
    gate, begun, builds = threading.Event(), threading.Event(), []

    def build():
        builds.append(1)
        if len(builds) == 2:
            begun.set()
            assert gate.wait(5)
        return len(builds)
    kept = LastGood(build)
    kept.get("a")
    kept.get("b")
    assert begun.wait(5)
    assert kept.get("b") == kept.get("c") == kept.get("c") == 1, "nobody waits"
    gate.set()
    assert _until(lambda: kept.kept_for == "c" and not kept.refreshing)
    assert kept.get("c") == 3 and len(builds) == 3, "one more build however many asked"


def test_a_failed_rebuild_keeps_the_last_good_result_and_is_tried_again():
    from server.last_good import LastGood
    state = {"fail": False, "n": 0}

    def build():
        state["n"] += 1
        if state["fail"]:
            raise ValueError("source unavailable")
        return state["n"]
    kept = LastGood(build)
    assert kept.get("a") == 1
    state["fail"] = True
    assert kept.get("b") == 1
    assert _until(lambda: state["n"] == 2 and not kept.refreshing)
    state["fail"] = False
    assert kept.get("b") == 1
    assert _until(lambda: kept.get("b") == 3)


def test_a_result_older_than_its_limits_is_refreshed_then_refused(monkeypatch):
    from server import last_good
    clock = [1000.0]
    monkeypatch.setattr(last_good, "now", lambda: clock[0])
    n = []
    kept = last_good.LastGood(lambda: n.append(1) or len(n), max_age=300, max_stale=900)
    assert kept.get("a") == 1
    clock[0] += 299
    assert kept.get("a") == 1 and len(n) == 1
    clock[0] += 2
    assert kept.get("a") == 1, "due: served as it is, rebuilt behind"
    assert _until(lambda: len(n) == 2 and not kept.refreshing)
    clock[0] += 300 + 901
    assert kept.peek() is None
    assert kept.get("a") == 3, "nobody kept it current: the reader waits for a true one"


def test_a_long_unchanged_result_is_still_served_when_its_key_changes(monkeypatch):
    # The peer pack may stand for days; the first filing after that must not
    # make its reader wait, because the pack was current a moment ago.
    from server import last_good
    clock = [1000.0]
    monkeypatch.setattr(last_good, "now", lambda: clock[0])
    n = []
    kept = last_good.LastGood(lambda: n.append(1) or len(n), max_stale=900)
    kept.get("a")
    clock[0] += 86_400
    assert kept.get("a") == 1
    clock[0] += 60
    assert kept.get("b") == 1


def test_readers_of_an_empty_store_share_one_build():
    from concurrent.futures import ThreadPoolExecutor
    from server.last_good import LastGood
    n = []

    def build():
        n.append(1)
        time.sleep(.05)
        return "table"
    kept = LastGood(build)
    with ThreadPoolExecutor(6) as pool:
        assert set(pool.map(lambda _: kept.get("a"), range(6))) == {"table"}
    assert len(n) == 1


# ------------------------------------------------------------- «Дивиденды»
@pytest.fixture(autouse=True)
def no_unified_records(monkeypatch):
    """Caching is tested here, not the unified figures laid over what is cached."""
    from server.market import multiples
    from server.metrics import base

    async def nothing():
        return {"items": []}
    monkeypatch.setattr(base, "read", dict)
    monkeypatch.setattr(base, "peek", dict)
    monkeypatch.setattr(multiples, "aread", nothing)
    monkeypatch.setattr(multiples, "peek", lambda: {"items": []})


@pytest.fixture
def market(monkeypatch):
    """71 issuers of whom one is asked for; counts the histories read."""
    from server.terminal import market_table, service
    companies = [{"ticker": f"T{i}", "tickers": [f"T{i}", f"T{i}P"], "kind": "bank" if i % 4 == 0 else "industry"} for i in range(71)]
    reads = []

    async def series(ticker, *args):
        reads.append(ticker)
        return {"periods": ["2025"], "series": {k: {"values": {"2025": v}} for k, v in
                {"net_profit": 1000, "total_assets": 10000, "total_equity": 5000, "net_revenue": 15000}.items()}}
    monkeypatch.setattr(service, "universe", lambda **_: companies)
    monkeypatch.setattr(service, "market_context", lambda: {c["ticker"]: {"price": 100.0, "market_cap": 9000} for c in companies})
    monkeypatch.setattr(service.cbu, "context", lambda year=None: {"banks": {}, "deposit": {"value": 17.1, "period": "2026-10"}})
    monkeypatch.setattr(service.bank_ratios, "enrich", lambda ticker, row, *args: row)
    monkeypatch.setattr(service.dividends, "read_snapshot", lambda ticker: [])
    monkeypatch.setattr(service, "financial_series", series)
    monkeypatch.setattr(market_table, "version", lambda: "v1")
    market_table.clear()
    yield reads
    market_table.clear()


def test_one_company_s_dividends_do_not_read_the_whole_market(market, monkeypatch, authenticated_reader):
    import dividends as store_of_dividends
    monkeypatch.setattr(store_of_dividends, "dividends_for", lambda ticker: {"items": [
        {"decision_date": "2026-11-20", "ordinary_amount": 12}]})
    body = TestClient(api.app).get("/api/catalog/issuer/T7P/dividends").json()
    assert market == ["T7"], "a cold server reads this company alone"
    assert body["deposit"] == 17.1 and body["ep"] == pytest.approx(1000 / 9000 * 100)
    from server.terminal import market_table
    market_table.read()
    market.clear()
    warm = TestClient(api.app).get("/api/catalog/issuer/T7P/dividends").json()
    assert market == [] and warm == body, "the market table gives the same answer"


def test_a_cold_row_never_shows_the_old_calculation(market, monkeypatch):
    """Before the market's answer is ready a multiple is absent, not another number."""
    from server.market import multiples
    from server.metrics import base
    from server.terminal import market_table
    table = {"rows": [{"ticker": "T7", "tickers": ["T7"], "pe": 9.0, "ep": 11.1, "pb": 1.8, "ps": .6, "roe": 20.0}]}
    record = {"base": {"kind": "ttm"}, "end": "2026-09-30", "metrics": {}}
    item = {"ticker": "T7", "pe": {"value": 5.0, "mark": "ok", "marks": []}}
    monkeypatch.setattr(multiples, "peek", lambda: None)
    assert [market_table.alone(table)["rows"][0][k] for k in ("pe", "ep", "pb", "ps", "roe")] == [None, None, None, None, 20.0]
    monkeypatch.setattr(multiples, "peek", lambda: {"items": [item]})
    monkeypatch.setattr(base, "peek", lambda: {"T7": record})
    assert [market_table.alone(table)["rows"][0][k] for k in ("pe", "ep")] == [5.0, 20.0]


def test_the_table_is_what_the_screener_builds_and_every_reader_shares_it(market, authenticated_reader):
    from server.terminal import histories, market_table, service
    table = market_table.read()
    assert len(market) == 71
    histories.clear()
    fresh = asyncio.run(service.screener())
    assert table["rows"] == fresh["rows"]
    market.clear()
    client = TestClient(api.app)
    assert len(client.get("/api/terminal/screener").json()["rows"]) == 71
    banks = client.get("/api/terminal/screener?peer_ticker=T4").json()["rows"]
    assert market == []
    assert [r["ticker"] for r in banks] == [f"T{i}" for i in range(0, 71, 4)]
    assert client.get("/api/terminal/screener?peer_ticker=NONE").json()["rows"] == []
    histories.clear()
    assert client.get("/api/terminal/screener?year=2025&peer_ticker=T4").json()["rows"][0]["period"] == "2025"
    assert market, "a past year is still calculated for the request"


# ------------------------------------------------------------- the quality list
def test_the_quality_list_is_its_own_answer(monkeypatch, authenticated_reader):
    from server.auth import access
    from server.catalog import issuer_service
    monkeypatch.setattr(access, "_admin_role", lambda *_a, **_k: "administrator")
    async def rows():
        return [{"t": "ABKZ", "blocking": 1}]
    monkeypatch.setattr(issuer_service, "aregistry", rows)
    assert TestClient(api.app).get("/api/admin/catalog/issuer-registry").json() == {"ok": True, "rows": [{"t": "ABKZ", "blocking": 1}]}


def test_the_server_warms_what_the_tabs_read(monkeypatch):
    from server.catalog import issuer_service, jobs, peer_pack
    from server.terminal import market_table
    done = []

    async def table():
        done.append("table")

    async def pack():
        raise ValueError("source unavailable")

    async def registry():
        done.append("registry")
    monkeypatch.setattr(market_table, "aread", table)
    monkeypatch.setattr(peer_pack, "abuild", pack)
    monkeypatch.setattr(issuer_service, "aregistry", registry)
    asyncio.run(jobs._catalog_warm_once())
    assert done == ["table", "registry"], "one that fails does not stop the others"


def test_saving_the_same_figures_again_is_not_a_change(catalogue):
    """The collector re-saves every row for two hours a day (05:00-07:00 UTC on
    2026-12-22 touched rows in 109 of 120 minutes): only a changed value counts."""
    from catalogue.storage import get_catalog_conn
    from server.catalog import peer_pack
    store()
    cache({"revenue": 5.0}, year=2025, quarter=0)

    def write(sql):
        conn = get_catalog_conn()
        with conn:
            conn.execute(sql)
        conn.close()
    before = peer_pack.fingerprint()
    write("UPDATE catalog_financials SET updated_at='2027-01-01 00:00:00'")
    write("UPDATE catalog_reports SET synced_at='2027-01-01 00:00:00'")
    assert peer_pack.fingerprint() == before
    write("UPDATE catalog_financials SET revenue=6, updated_at='2027-01-01 00:01:00' WHERE year=2025")
    assert peer_pack.fingerprint() != before


def test_a_write_that_leaves_no_time_is_seen_within_minutes(catalogue, monkeypatch):
    """The repair jobs correct rows without moving updated_at / synced_at."""
    import catalogue.version as version
    from catalogue.storage import get_catalog_conn
    clock = [1000.0]
    monkeypatch.setattr(version, "now", lambda: clock[0])
    store()
    cache({"revenue": 5.0}, year=2025, quarter=0)

    def write(sql):
        conn = get_catalog_conn()
        with conn:
            conn.execute(sql)
        conn.close()
    write("UPDATE catalog_financials SET updated_at='2026-12-21 00:00:00'")
    before = version.fingerprint()
    write("UPDATE catalog_financials SET revenue=6 WHERE year=2025")
    clock[0] += version.CONTENT_AGE_S + 1
    assert version.fingerprint() != before


def test_new_prices_do_not_read_the_reports_again(monkeypatch):
    """Rebuilding the table for today's prices re-read every history: 40 s of
    CPU every five minutes on production. Only a changed figure, or an hour, does."""
    import catalogue.version as catalogue_version
    from server.terminal import histories, service
    reads, clock, version, cap = [], [1000.0], ["v1"], [100.0]

    async def series(ticker, *_):
        reads.append(ticker)
        if ticker == "DOWN":
            raise RuntimeError("source")
        return {"periods": ["2025"], "series": {"net_profit": {"2025": 10.0}}}
    monkeypatch.setattr(service, "universe", lambda **_: [{"ticker": t, "kind": "industry", "tickers": [t]} for t in ("UP", "DOWN")])
    monkeypatch.setattr(service, "market_context", lambda: {"UP": {"market_cap": cap[0]}})
    monkeypatch.setattr(service.cbu, "context", lambda **_: {"banks": {}})
    monkeypatch.setattr(service.dividends, "read_snapshot", lambda _t: {})
    monkeypatch.setattr(service, "financial_series", series)
    monkeypatch.setattr(catalogue_version, "read", lambda: catalogue_version.State(version[0], {}, {}, {}, {}))
    monkeypatch.setattr(histories, "now", lambda: clock[0])

    def up():
        return next(r for r in asyncio.run(service.screener("NSBU", "separate"))["rows"] if r["ticker"] == "UP")
    assert up()["market_cap"] == 100
    cap[0] = 120.0
    assert up()["market_cap"] == 120, "the price is today's"
    assert reads.count("UP") == 1
    assert reads.count("DOWN") == 2, "a failed read is not kept"
    version[0] = "v2"
    up()
    assert reads.count("UP") == 2
    clock[0] += histories.MAX_AGE_S + 1
    up()
    assert reads.count("UP") == 3


# ------------------------------------------------ findings of the review of 22.12.2026
def test_an_incomplete_result_is_replaced_soon_and_not_kept_for_its_key(monkeypatch):
    from server import last_good
    clock, full = [1000.0], [False]
    monkeypatch.setattr(last_good, "now", lambda: clock[0])
    kept = last_good.LastGood(lambda: "full" if full[0] else last_good.Partial("part"))
    assert kept.get("a") == "part"
    full[0] = True
    assert kept.get("a") == "part", "a source that stays broken is not asked at every read"
    clock[0] += last_good.RETRY_S + 1
    kept.get("a")
    assert _until(lambda: kept.get("a") == "full")


def test_a_pack_or_list_that_lost_an_issuer_is_partial(monkeypatch):
    from server import last_good
    from server.catalog import issuer_service, peer_pack

    def issuer(company):
        if company["ticker"] in down:
            raise RuntimeError("database")
        return {"kind": "industry"}
    down = {"B"}
    monkeypatch.setattr(peer_pack, "universe", lambda **_: [{"ticker": "A"}, {"ticker": "B"}])
    monkeypatch.setattr(peer_pack, "_issuer", issuer)
    monkeypatch.setattr(peer_pack, "fingerprint", lambda: "v")
    part = peer_pack._read_all()
    assert isinstance(part, last_good.Partial) and list(part.value["issuers"]) == ["A"]
    down.add("A")
    with pytest.raises(RuntimeError):
        peer_pack._read_all()  # nothing was read: the last good pack stands
    down.clear()
    assert list(peer_pack._read_all()["issuers"]) == ["A", "B"]

    monkeypatch.setattr(peer_pack, "build", lambda: {"version": "v", "issuers": {"A": {"kind": "industry"}, "B": {"kind": "industry"}}})
    monkeypatch.setattr(issuer_service, "statement", lambda t: {"supported": True} if t == "A" else 1 / 0)
    monkeypatch.setattr(issuer_service, "_own", lambda t, key: (None, None))
    monkeypatch.setattr(issuer_service.issuer_compare, "registry_row", lambda t, view: {"t": t})
    rows = issuer_service._registry_rows()
    assert isinstance(rows, last_good.Partial) and rows.value == [{"t": "A"}]


def test_what_an_admin_withdraws_is_never_served_from_the_last_good_result():
    from server.last_good import LastGood
    shown, started, gate = ["held figure"], threading.Event(), threading.Event()

    def build():
        value = shown[0]
        if started.is_set():
            assert gate.wait(5)
        return value
    kept = LastGood(build)
    assert kept.get("a", "no holds") == "held figure"
    started.set()
    assert kept.get("b", "no holds") == "held figure"  # a rebuild that read the figure is under way
    shown[0] = "withdrawn"
    assert kept.peek("one hold") is None
    threading.Timer(.05, gate.set).start()
    assert kept.get("c", "one hold") == "withdrawn"


def test_a_hold_moves_the_review_key_and_a_filing_does_not(catalogue):
    import catalogue.version as version
    import data_quality
    store()
    before = version.reviews()
    cache({"revenue": 5.0}, year=2025, quarter=0)
    assert version.reviews() == before
    data_quality.set_publication_hold("CBSK", "NSBU", 2026, 3, True, "review", "admin")
    assert version.reviews() != before


def test_waiting_for_the_first_table_holds_no_thread():
    from concurrent.futures import ThreadPoolExecutor
    from server.last_good import LastGood
    gate = threading.Event()
    kept = LastGood(lambda: gate.wait(5) and "table")

    async def scenario():
        asyncio.get_running_loop().set_default_executor(ThreadPoolExecutor(1))
        readers = [asyncio.create_task(kept.aget("a")) for _ in range(20)]
        await asyncio.sleep(0)
        assert await asyncio.wait_for(asyncio.to_thread(lambda: "other page"), 1) == "other page"
        readers.pop().cancel()  # a visitor who left does not stop the build
        gate.set()
        assert set(await asyncio.gather(*readers)) == {"table"}
    asyncio.run(scenario())


def test_the_quality_list_follows_the_pack_it_was_read_from(monkeypatch):
    from server.catalog import issuer_service, peer_pack
    pack = [{"version": "k1", "issuers": {"A": {"kind": "industry"}}}]
    monkeypatch.setattr(peer_pack, "build", lambda: pack[0])
    monkeypatch.setattr(peer_pack, "fingerprint", lambda: "k2")
    monkeypatch.setattr(issuer_service, "statement", lambda t: {"supported": True})
    monkeypatch.setattr(issuer_service, "_own", lambda t, key: (None, None))
    monkeypatch.setattr(issuer_service.issuer_compare, "registry_row", lambda t, view: {"t": t})
    assert issuer_service.registry() == [{"t": "A"}]
    pack[0] = {"version": "k2", "issuers": {"A": {"kind": "industry"}, "NEW": {"kind": "industry"}}}
    assert _until(lambda: [r["t"] for r in issuer_service.registry()] == ["A", "NEW"])


@pytest.mark.parametrize("sql", [
    "INSERT INTO facts (entity_id, dataset, field, period, value_num, source) VALUES ('9','financial_indicators','revenue','2025',1,'t')",
    "INSERT INTO catalog_companies (ticker, company_name, org_id) VALUES ('NEW1','New','77')",
])
def test_every_input_of_a_history_moves_the_key(catalogue, sql):
    import catalogue.version as version
    from catalogue.storage import get_catalog_conn
    store()
    before = version.fingerprint()
    conn = get_catalog_conn()
    with conn:
        conn.execute(sql)
    conn.close()
    assert version.fingerprint() != before


# ------------------------------------------------ many issuers, several processors
def test_issuers_are_read_on_several_processors(monkeypatch):
    from server import parallel
    monkeypatch.setenv("CATALOG_PROCESSES", "2")
    jobs = ["1", "2", "x", "4", "5", "6", "7", "8"]
    answers = parallel.each(int, jobs)
    assert [value for value, _ in answers] == [1, 2, None, 4, 5, 6, 7, 8]
    assert [error is not None for _, error in answers] == [job == "x" for job in jobs], "one failure is its own"
    monkeypatch.setenv("CATALOG_PROCESSES", "0")
    assert [value for value, _ in parallel.each(int, jobs)] == [1, 2, None, 4, 5, 6, 7, 8]


def test_processes_that_cannot_start_leave_the_work_to_this_one(monkeypatch):
    from concurrent.futures.process import BrokenProcessPool
    from server import parallel

    def broken(*_, **__):
        raise BrokenProcessPool("no memory")
    monkeypatch.setenv("CATALOG_PROCESSES", "4")
    monkeypatch.setattr(parallel, "ProcessPoolExecutor", broken)
    assert [value for value, _ in parallel.each(int, "12345678")] == [1, 2, 3, 4, 5, 6, 7, 8]


def _workers_there(jobs):
    from server import parallel
    return parallel.workers(jobs)


def test_a_worker_starts_no_workers_of_its_own(monkeypatch):
    """30.12.2026: 8 workers started 8 each, one ended with its own at work and
    waited for them for ever; every batch and then every reader waited for it."""
    from server import parallel
    monkeypatch.setenv("CATALOG_PROCESSES", "2")
    assert parallel.workers(80) == 2
    assert parallel.each(_workers_there, [80] * 8) == [(0, None)] * 8


def test_a_batch_that_does_not_end_is_given_up(monkeypatch):
    from server import parallel
    monkeypatch.setenv("CATALOG_PROCESSES", "2")
    monkeypatch.setattr(parallel, "LIMIT_S", 4)
    monkeypatch.setattr(parallel, "GRACE_S", .5)
    started = time.monotonic()
    answers = parallel.each(time.sleep, [0, 0, 0, 0, 0, 0, 120, 120])
    assert time.monotonic() - started < 30
    assert answers[:6] == [(None, None)] * 6, "what was read is kept"
    assert all(error for _, error in answers[6:]), "the rest is named as failed, so it is read again"
    assert not parallel._turn.locked()
    assert parallel.each(int, "12345678") == [(n, None) for n in range(1, 9)], "the next batch runs"


def test_the_table_takes_what_other_processes_read(market, monkeypatch):
    from server import parallel
    from server.terminal import market_table, service
    fresh = asyncio.run(service.screener())["rows"]
    from server.terminal import histories
    histories.clear()
    market.clear()
    sent = []

    def each(task, jobs, records=None):
        sent.extend(jobs)
        answers = [(task(job), None) for job in jobs]
        histories.clear()  # what another process keeps stays there
        market.clear()
        return answers
    monkeypatch.setattr(parallel, "workers", lambda n: 8 if n else 0)
    monkeypatch.setattr(parallel, "each", each)
    monkeypatch.setattr(market_table.unified_base, "current", dict)  # the records read the filings for themselves
    assert market_table.read()["rows"] == fresh
    assert len(sent) == 71 and market == [], "nothing is read a second time"


def test_new_prices_rebuild_the_table_at_once(market, monkeypatch):
    from server.terminal import market_table, service
    price = [100.0]
    monkeypatch.setattr(market_table, "prices", lambda: str(price[0]))
    monkeypatch.setattr(service, "market_context", lambda: {"T1": {"price": price[0], "market_cap": 9000}})

    def shown():
        return next(r for r in market_table.read()["rows"] if r["ticker"] == "T1")["price"]
    assert shown() == 100
    price[0] = 101.0
    assert _until(lambda: shown() == 101)


def test_a_bank_report_is_kept_whatever_its_age_but_not_while_its_source_is_awaited(monkeypatch):
    # Production marks every bank's report «stale» (17 of 17 on 2026-12-22).
    import issuer_financials
    import sector_report_service
    from server.terminal import bank_ratios, histories
    calls, answer = [], [{"status": "stale"}]
    monkeypatch.setattr(histories, "version", lambda: "v")
    monkeypatch.setattr(issuer_financials, "resolve_issuer", lambda t: {"id": 1, "ticker": t})
    monkeypatch.setattr(sector_report_service, "sector_report", lambda *a, **k: calls.append(1) or answer[0])
    for _ in range(2):
        bank_ratios._annual_report("AGBA", "2025", "separate")
    assert len(calls) == 1
    answer[0] = {"status": "stale", "source_refresh_failed": True}
    for _ in range(2):
        bank_ratios._annual_report("HMKB", "2025", "separate")
    assert len(calls) == 3


# ------------------------------------------------------------- the second review
def test_readers_from_before_a_decision_do_not_undo_the_result_after_it():
    from server.last_good import LastGood
    builds, first = [], threading.Event()

    def build():
        builds.append(1)
        if len(builds) == 1:
            assert first.wait(5)
        time.sleep(.02)
        return len(builds)
    kept, got = LastGood(build), []
    readers = []
    for floor in ("F0", "F1", "F2", "F3", "F4"):
        readers.append(threading.Thread(target=lambda f=floor: got.append(kept.get("k", f))))
        readers[-1].start()
        time.sleep(.02)
    first.set()
    for reader in readers:
        reader.join(5)
    assert len(got) == 5 and len(builds) == 2, "one build begun after them all serves them all"


def test_a_thread_that_cannot_start_does_not_leave_readers_waiting(monkeypatch):
    from server import last_good
    kept, real = last_good.LastGood(lambda: "table"), threading.Thread.start

    def full(_self):
        raise RuntimeError("can't start new thread")
    monkeypatch.setattr(threading.Thread, "start", full)
    with pytest.raises(RuntimeError):
        kept.get("a")
    monkeypatch.setattr(threading.Thread, "start", real)
    assert kept.get("a") == "table"


def test_the_nightly_sweep_moves_no_key(catalogue):
    import catalogue.version as version
    from catalogue.storage import get_catalog_conn
    conn = get_catalog_conn()
    with conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS catalog_comparative_years (ticker TEXT, form TEXT, year INTEGER, values_json TEXT, "
            "source_year INTEGER, source_object_id TEXT, source_org_type TEXT, source_pub_date TEXT, updated_at TEXT)")
        conn.execute("INSERT INTO catalog_comparative_years (ticker, form, year, values_json, source_year, source_object_id, updated_at) "
                     "VALUES ('CBSK','NSBU',2020,'{}',2021,'1','2026-12-21 00:00:00')")
    before = version.fingerprint()
    with conn:
        conn.execute("UPDATE catalog_comparative_years SET updated_at='2026-12-22 00:00:00'")
    assert version.fingerprint() == before
    with conn:
        conn.execute("UPDATE catalog_comparative_years SET values_json='{\"revenue\": 1}'")
    conn.close()
    assert version.fingerprint() != before


def test_batches_take_turns_and_a_stopping_server_drops_what_is_queued(monkeypatch):
    from server import parallel
    monkeypatch.setenv("CATALOG_PROCESSES", "2")
    done = []
    batch = threading.Thread(target=lambda: done.append(_error(parallel.each, time.sleep, [.4] * 40)))
    batch.start()
    assert _until(lambda: parallel._active is not None)
    assert parallel._turn.locked(), "a second batch waits for this one"
    started = time.monotonic()
    parallel.stop()
    batch.join(10)
    assert time.monotonic() - started < 5 and done and done[0] is not None


def _error(call, *args):
    try:
        call(*args)
    except Exception as exc:  # noqa: BLE001
        return exc


def _count_readings(monkeypatch, version, slow=None):
    import catalogue.storage as storage
    storage.get_catalog_conn().close()
    readings, digest = [], version._digests

    def counted(rows, owner, skip=''):
        if skip == 'synced_at':  # the list of reports, one of the tables read whole
            readings.append(1)
            if slow:
                slow()
        return digest(rows, owner, skip)
    monkeypatch.setattr(version, '_digests', counted)
    return readings


def test_readers_at_one_moment_share_one_reading_of_the_figures(monkeypatch):
    """Each read all the rows for itself when five minutes had passed: four
    analyses opened in a row waited 9-13 s on production (2026-12-26)."""
    import threading
    import time
    import catalogue.version as version
    readings = _count_readings(monkeypatch, version, slow=lambda: time.sleep(0.2))
    threads = [threading.Thread(target=version.fingerprint) for _ in range(6)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(readings) <= 2


def test_the_figures_are_read_ahead_of_the_readers(monkeypatch):
    import catalogue.version as version
    readings = _count_readings(monkeypatch, version)
    clock = [1000.0]
    monkeypatch.setattr(version, 'now', lambda: clock[0])
    for _ in range(20):  # the background pass of each minute, and a reader after it
        version.refresh()
        before = len(readings)
        version.fingerprint()
        assert len(readings) == before, 'the reader never does it'
        clock[0] += 60
    assert 3 <= len(readings) <= 8, 'and it is not read every minute'


@pytest.mark.parametrize("change, seen", [
    ("UPDATE catalog_financials SET revenue=6 WHERE ticker='UZTL'", True),
    ("UPDATE catalog_financials SET revenue=6 WHERE ticker='UZTLP'", True),
    ("UPDATE catalog_financials SET revenue=6 WHERE ticker='KVTS'", False),
    ("UPDATE catalog_financials SET updated_at='2027-01-01 00:00:00'", False),
    ("UPDATE catalog_companies SET company_name='Another' WHERE ticker='KVTS'", False),
    ("UPDATE catalog_companies SET org_id='7' WHERE ticker='KVTS'", True),
    ("INSERT INTO facts (entity_id,dataset,field,period,value_num,source) VALUES ('UZTL','financial_indicators','roe','2025',1,'x')", True),
    ("INSERT INTO facts (entity_id,dataset,field,period,value_num,source) VALUES ('KVTS','financial_indicators','roe','2025',1,'x')", False),
    ("INSERT INTO catalog_exchange_splits (isin,ticker,split_date,ratio) VALUES ('UZ7','UZTL','2026-01-01',2)", True),
])
def test_one_companys_figures_are_told_from_the_others(catalogue, change, seen):
    """The hourly reading of the report list touches company after company, and
    each touch dropped every kept analysis (production, 2026-12-26 11:03)."""
    import catalogue.version as version
    from catalogue.storage import get_catalog_conn
    conn = get_catalog_conn()
    with conn:
        for ticker, org in (("UZTL", "7"), ("UZTLP", "7"), ("KVTS", "8")):
            conn.execute("INSERT INTO catalog_companies (ticker,company_name,org_id) VALUES (?,?,?)", (ticker, ticker, org))
            conn.execute("INSERT INTO catalog_financials (ticker,form,year,quarter,revenue) VALUES (?,'NSBU',2025,0,5)", (ticker,))
    issuer = {"id": "7", "ticker": "UZTL", "tickers": ["UZTL", "UZTLP"]}
    before = version.of(issuer)
    assert version.of(issuer) == before
    with conn:
        conn.execute(change)
    conn.close()
    assert (version.of(issuer) != before) is seen


def test_a_decision_on_figures_is_part_of_every_companys_state(catalogue):
    import catalogue.version as version
    import data_quality
    store()
    before = version.of({"id": "7", "ticker": "CBSK"})
    data_quality.set_publication_hold("CBSK", "NSBU", 2026, 3, True, "review", "admin")
    assert version.of({"id": "7", "ticker": "CBSK"}) != before


def test_the_statement_of_another_share_class_is_part_of_a_companys_state(catalogue, monkeypatch):
    """`get_all_financials` serves the newest statement of either class for both,
    by the exchange's issuer code: the registry may not know they are one."""
    import catalogue.version as version
    from catalogue import read_batch
    from catalogue.storage import get_catalog_conn
    monkeypatch.setattr(read_batch, "securities", lambda: {
        "AGMK": {"isin": "UZ7046080008"}, "AGMKP": {"isin": "UZ704608P003"}, "KVTS": {"isin": "UZ7011110002"}})
    agmk = {"id": "AGMK", "ticker": "AGMK", "tickers": ["AGMK"], "isin": "UZ7046080008"}
    before = version.of(agmk)
    conn = get_catalog_conn()

    def file(ticker):
        with conn:
            conn.execute("INSERT INTO catalog_financials (ticker,form,year,quarter,revenue) VALUES (?,'NSBU',2025,0,5)", (ticker,))
        return version.of(agmk)
    assert file("KVTS") == before
    assert file("AGMKP") != before
    conn.close()
