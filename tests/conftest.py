"""Explicit test adapters for protected HTTP contract checks."""

import server.auth.access as subject_server_auth_access
from types import SimpleNamespace

import pytest


@pytest.fixture(autouse=True)
def no_live_http(monkeypatch):
    """A moved test adapter must fail instead of silently contacting a live source."""
    import requests

    def unexpected_request(*args, **kwargs):
        raise AssertionError("Live HTTP is disabled in unit tests; inject the source adapter")

    monkeypatch.setattr(requests.sessions.Session, "send", unexpected_request)


@pytest.fixture(autouse=True)
def no_openinfo_cache(monkeypatch):
    """Tests never read or write the data directory's openinfo cache, nor share a run's report lists."""
    import sys
    monkeypatch.setenv("OPENINFO_CACHE", "0")
    reconcile = sys.modules.get("openinfo_reconcile")
    if reconcile is not None:
        reconcile._listings.clear()


@pytest.fixture(autouse=True)
def isolated_minute_history(monkeypatch, tmp_path):
    """A collector run in a test must not mark sessions as read in the data directory."""
    from collectors.financials import trading
    monkeypatch.setattr(trading, "_history_path", lambda: tmp_path / "minute-history.json")
    monkeypatch.setenv("MINUTE_HISTORY_WORKER", "0")    # nor an app started in one read openinfo.uz


@pytest.fixture(autouse=True)
def no_exchange_splits():
    """uzse.uz's list is kept in the process; one test's must not restate another's prices."""
    import corporate_actions
    corporate_actions.use_exchange_splits({})
    yield
    corporate_actions.use_exchange_splits({})


@pytest.fixture(autouse=True)
def no_geoip_download(monkeypatch):
    """An app started in a test must not fetch the visitor-geography database."""
    monkeypatch.setenv("GEOIP_REFRESH", "0")


@pytest.fixture(autouse=True)
def isolated_marketing_workspace(monkeypatch, tmp_path):
    """An HTTP test must never process the developer's marketing queue."""
    monkeypatch.setenv("MARKETING_DB", str(tmp_path / "marketing.sqlite3"))
    monkeypatch.setenv("MARKETING_ENVIRONMENT", "test")
    monkeypatch.setenv("MARKETING_WORKER", "0")


@pytest.fixture(autouse=True)
def isolated_sector_jobs(monkeypatch, tmp_path):
    """A read may request missing annual bank detail; keep that queue test-local."""
    monkeypatch.setenv('SECTOR_ANALYSIS_DB', str(tmp_path / 'sector-analysis.sqlite3'))


@pytest.fixture(autouse=True)
def isolated_terminal_journal(monkeypatch, tmp_path):
    """Requests made in a test write their journal events to a throwaway file,
    never into the real data directory's journal."""
    from server.terminal import journal

    monkeypatch.setenv("TERMINAL_JOURNAL_DB", str(tmp_path / "terminal_journal.sqlite3"))
    with journal._lock:
        journal._buffer.clear()
    yield
    journal.flush()
    with journal._lock:
        journal._buffer.clear()


def sign_in(monkeypatch, user):
    """`user` is signed in: for the routes that ask who it is, and for the data
    routes, whose guard also admits the mobile app's guest pass."""
    import api
    from server.auth.app_guest import _require_reader

    for guard in (subject_server_auth_access._require_user, _require_reader):
        monkeypatch.setitem(api.app.dependency_overrides, guard, lambda: user)


@pytest.fixture
def authenticated_reader(monkeypatch):
    """Opt in only for data-contract tests; authorization tests use real guards."""
    sign_in(monkeypatch, SimpleNamespace(id=1, email="reader@example.test"))


@pytest.fixture(autouse=True)
def no_market_anchor_from_the_real_store(monkeypatch):
    """Periods end on the market's latest stored session; a test must not read the
    developer's catalogue for it. Tests about the anchor set their own."""
    import server.market.history as market_history

    async def no_anchor():
        return None

    monkeypatch.setattr(market_history, "_market_as_of", no_anchor)


def _finish_background_builds(seconds=10):
    """A kept answer is rebuilt in a thread of its own (server/last_good.py). One that
    outlives its test reads the next one's stand-ins, or the developer's data. A build
    may begin another, so look again until there is none."""
    import threading
    import time
    end = time.monotonic() + seconds
    while (left := end - time.monotonic()) > 0:
        build = next((t for t in threading.enumerate() if t.name == "last-good"), None)
        if build is None:
            return
        build.join(left)


@pytest.fixture(autouse=True)
def fresh_catalogue_tables(monkeypatch):
    """The tables every catalogue reader shares must not leak from one test's
    data into another's, nor be built behind a test's app."""
    import sys
    monkeypatch.setenv("CATALOG_WARM", "0")
    monkeypatch.setenv("CATALOG_PROCESSES", "0")  # a test's stand-ins do not reach another process
    yield
    _finish_background_builds()  # while the stand-ins they read are still in place
    for name in ("catalogue.version", "server.terminal.market_table", "server.terminal.histories", "server.catalog.peer_pack", "server.catalog.issuer_service", "server.catalog.compare_ready",
                 "server.audit.statements", "server.audit.report_gaps_xlsx", "server.market.multiples", "server.news.prepared", "server.bonds.prepared", "server.backtest.prepared", "server.comparison.prepared", "server.company.chart_events", "server.company.summaries", "issuer_financials", "reporting.read_cache"):
        store = sys.modules.get(name)
        if store is not None:
            store.clear()
    snapshots = sys.modules.get("catalogue.snapshots")
    if snapshots is not None:
        snapshots.clear_parsed_forms()
    ratios = sys.modules.get("catalogue.ratios")
    if ratios is not None:
        ratios.invalidate_ratios_cache()


@pytest.fixture(autouse=True)
def no_site_records(monkeypatch):
    """Reading one report must not start building every issuer's record in the
    background, which would read the store of whichever test runs by then. A
    test of the checked lines hands its own records over."""
    from server.metrics import base, checked  # noqa: F401 — base provides its readers when loaded, so before the stand-in
    monkeypatch.setattr(checked, "_read", lambda: {})
    monkeypatch.setattr(checked, "_held", lambda: {})
