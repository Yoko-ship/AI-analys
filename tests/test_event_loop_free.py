"""One process with one event loop serves the whole site: a page, /health and
every API answer wait for whatever runs on it.

On 24.12.2026 the browser check after a release asked for /market twice and got
nothing for 30 s each time. The board collector pushes quotes every two minutes
of a session, a push starts the auditor, and the auditor read every issuer's
statements since 2015 on the event loop, which holds every page for that long.
"""
import asyncio
from datetime import datetime, timezone
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

import api
import cache_layer
import dbx
import provenance
import securities_catalog
import web_auth as identity
from audit import store as audit_store
from catalogue.storage import get_catalog_conn
from conftest import sign_in
from identity.users import WebUser
from server.audit import jobs, statements
from server.market import board

SECRET = {"X-Admin-Secret": "integration-test-secret"}


def on_the_loop() -> bool:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return False
    return True


@pytest.fixture
def site(monkeypatch, tmp_path):
    now = datetime.now(timezone.utc)
    sign_in(monkeypatch, WebUser(id=1, email="reader@example.test", full_name="", avatar_data_url=None, created_at=now,
                                 last_login_at=None, is_active=True, email_verified=True))
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.sqlite3"))
    monkeypatch.setenv("ADMIN_API_SECRET", SECRET["X-Admin-Secret"])
    monkeypatch.setattr(securities_catalog, "DB_PATH", tmp_path / "securities.sqlite3")
    monkeypatch.setenv("ADMIN_CONTROL_DB", str(tmp_path / "admin.sqlite3"))
    # Accounts live in PostgreSQL, behind their own store.
    monkeypatch.setattr(identity, "web_auth_store", SimpleNamespace(
        notifications=SimpleNamespace(notification_states=lambda user: {})))
    monkeypatch.setattr(jobs, "_audit_last_started", 0.0)
    monkeypatch.setattr(jobs, "_audit_waiting", None)
    monkeypatch.setattr(jobs, "_audit_turn", asyncio.Lock(), raising=False)  # a lock belongs to one loop
    monkeypatch.setattr(statements, "collect", dict)
    cache_layer.clear()
    # A server migrates its catalogue before it answers.
    get_catalog_conn().close()
    audit_store.init()
    provenance.init()
    row = {"ticker": "UZTL", "isin": "UZ7011340005", "type": "stock", "last_price": 20670.0, "close_price": 20650.0,
           "last_trade_date": "2026-12-23", "volume": 1.0, "trade_count": 1, "market_cap": 1e12}
    bond = {"ticker": "IQMK5B8", "isin": "UZ6047995B88", "type": "bond", "last_price": 1e6}

    async def cached(kind, *, refresh=False):
        return {"stocks": [dict(bond if kind == "bond" else row)]}

    monkeypatch.setattr(board, "_cached_market_board", cached)
    return monkeypatch


def shell(monkeypatch, tmp_path):
    source = Path(api.PROJECT_ROOT) / "frontend" / "index.html"
    (tmp_path / "index.html").write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
    monkeypatch.setattr(api, "WEB_DIR", tmp_path)


def test_pages_are_served_while_the_auditor_reads_the_statements(site, tmp_path):
    shell(site, tmp_path)
    reading, served, waited = threading.Event(), threading.Event(), []

    def collect():
        reading.set()
        waited.append(served.wait(5))
        return {}

    site.setattr(statements, "collect", collect)

    async def scenario():
        transport = httpx.ASGITransport(app=api.app)
        async with httpx.AsyncClient(transport=transport, base_url="https://uzstock.uz") as client:
            pushed = await client.post("/api/admin/trade-stats", headers=SECRET, json={"rows": [], "trade_date": "20261224"})
            assert pushed.status_code == 200
            assert await asyncio.to_thread(reading.wait, 10), "the push did not start the auditor"
            assert (await client.get("/health")).status_code == 200
            assert (await client.get("/market")).status_code == 200
            served.set()
            await asyncio.gather(*(t for t in asyncio.all_tasks() if t is not asyncio.current_task()))

    asyncio.run(scenario())
    assert waited == [True], "pages waited for the auditor"


def test_audits_take_turns_and_at_most_one_waits(site):
    """An audit longer than the pause between two must neither pile up nor meet
    another: both would insert the same finding."""
    running, most, gate = [], [], threading.Event()

    def collect():
        running.append(1)
        most.append(len(running))
        gate.wait(5)
        running.pop()
        return {}

    site.setattr(statements, "collect", collect)

    async def scenario():
        started = []
        for _ in range(4):
            site.setattr(jobs, "_audit_last_started", 0.0)
            started.append(jobs._schedule_audit("ingest:quotes"))
            await asyncio.sleep(0)
        gate.set()
        await asyncio.gather(*(t for t in asyncio.all_tasks() if t is not asyncio.current_task()))
        return started

    assert asyncio.run(scenario()) == [True, True, False, False]
    assert most == [1, 1]
    assert [run["trigger"] for run in audit_store.list_runs()] == ["ingest:quotes"] * 2


async def _all_done():
    await asyncio.gather(*(t for t in asyncio.all_tasks() if t is not asyncio.current_task()))


def test_a_load_soon_after_an_audit_is_audited_when_the_pause_is_over(site):
    """Reports pushed seconds after quotes were never audited: figures an old
    finding withheld stayed off the page until some later load."""
    read = []
    site.setattr(statements, "collect", lambda: read.append(1) or {})
    site.setattr(jobs, "_AUDIT_MIN_INTERVAL", 0.4)

    async def scenario():
        assert jobs._schedule_audit("ingest:quotes")
        while not read:
            await asyncio.sleep(0.01)
        asked = [jobs._schedule_audit("ingest:financials") for _ in range(3)]
        await asyncio.sleep(0.05)
        soon = len(read)
        await _all_done()
        return asked, soon

    assert asyncio.run(scenario()) == ([True, False, False], 1)
    assert sorted(r["trigger"] for r in audit_store.list_runs()) == ["ingest:financials", "ingest:quotes"]


def test_a_persons_decision_does_not_wait_out_the_pause(site):
    site.setattr(jobs, "_audit_last_started", time.time())  # the pause is two minutes

    async def scenario():
        jobs._schedule_audit("ingest:financials")
        await asyncio.sleep(0)
        jobs._schedule_audit("review", insist=True)
        await asyncio.wait_for(_all_done(), 20)

    asyncio.run(scenario())
    assert len(audit_store.list_runs()) == 1


@pytest.fixture
def asked(site):
    """The audits asked for, none of them run."""
    found = []
    site.setattr(jobs, "_schedule_audit", lambda trigger, insist=False: found.append((trigger, insist)))
    return found


@pytest.mark.parametrize("result, audits", [({"filled": 2}, [("refresh:financials", False)]), ({"filled": 0}, []), (None, [])])
def test_reports_the_site_fetched_itself_are_audited(site, asked, result, audits):
    from server.market import routes

    site.setattr(routes.catalogue_refresh, "refresh_financials_cache", lambda: result)

    async def scenario():
        await routes.api_market_financials()
        await asyncio.sleep(0.2)

    asyncio.run(scenario())
    assert asked == audits


def test_a_start_audits_what_the_last_process_may_have_left(site, asked):
    from server import lifecycle

    async def warmed():
        assert not asked
    site.setattr(lifecycle, "_populate_securities_on_startup", warmed)
    asyncio.run(lifecycle._warm_up())
    assert asked == [("startup", False)]


@pytest.mark.parametrize("name, args", [
    ("auto_apply_issue", ("issues/i1/apply", {})),
    ("auto_apply_unit_scale_issue", ("issues/i1/apply-unit-scale", {})),
    ("review_correction", ("corrections/c1/review", {"status": "approved"})),
])
def test_a_correction_is_audited_at_once_and_a_refused_one_is_not(site, asked, name, args):
    import data_quality
    from fastapi.testclient import TestClient
    from server.auth import access

    site.setitem(api.app.dependency_overrides, access._require_admin_user, lambda: SimpleNamespace(email="admin@example.test"))
    client, (path, body) = TestClient(api.app), args
    site.setattr(data_quality, name, lambda *a, **k: {"id": 1})
    assert client.post(f"/api/admin/data-quality/{path}", json=body).status_code == 200
    assert asked == [("correction", True)]

    def refused(*a, **k):
        raise data_quality.DataQualityError("no")
    site.setattr(data_quality, name, refused)
    assert client.post(f"/api/admin/data-quality/{path}", json=body).status_code == 422
    assert len(asked) == 1


@pytest.mark.parametrize("method, path, body", [
    ("GET", "/api/market/multiples?view=board", None),
    ("GET", "/api/market/multiples?ticker=UZTL", None),
    ("GET", "/api/market/summary", None),
    ("GET", "/api/instruments?view=board", None),
    ("GET", "/api/heatmap", None),
    ("GET", "/api/market/audit", None),
    ("GET", "/api/coverage", None),
    ("GET", "/api/auth/me", None),
    ("GET", "/api/notifications", None),
    ("POST", "/api/catalog/sync", {"ticker": "NOSUCH"}),
    ("GET", "/api/bonds", None),
    ("GET", "/api/bonds/IQMK5B8", None),
    ("GET", "/api/admin/issuer/UZTL", None),
    ("GET", "/api/admin/invariants", None),
    ("POST", "/api/audit/run", {}),
    ("PATCH", "/api/audit/findings/1", {"status": "accepted"}),
    ("POST", "/api/admin/bonds/reference", {"rows": [], "coupons": []}),
    ("POST", "/api/admin/gov-auctions", {"rows": [], "key_rate": None}),
    ("POST", "/api/admin/bank-fx", {"rows": []}),
    ("POST", "/api/admin/quotes", {"rows": []}),
])
def test_no_request_opens_a_database_on_the_event_loop(site, method, path, body):
    """A connection waits up to 30 s for a collector's write lock (dbx.connect)."""
    connect, opened, held = dbx.connect, [], []

    def watched(*args, **kwargs):
        (held if on_the_loop() else opened).append(args)
        return connect(*args, **kwargs)

    site.setattr(dbx, "connect", watched)
    response = TestClient(api.app).request(method, path, json=body, headers=SECRET)
    assert response.status_code in {200, 404}, response.text
    assert not held, f"{path} opened a database on the event loop"
