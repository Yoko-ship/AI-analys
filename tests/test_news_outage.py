"""An administrator is told that the news has stopped, for as long as it is stopped."""
from datetime import datetime, timezone
import json
import sqlite3
import types

import pytest

import catalogue.storage as catalogue_storage
import news_outage
from collection_ops import model

NOW = datetime(2026, 12, 9, 6, 0, tzinfo=timezone.utc)


@pytest.fixture
def runs(monkeypatch, tmp_path):
    path = tmp_path / "runs.db"

    def connect():
        conn = sqlite3.connect(path)
        conn.row_factory = sqlite3.Row
        return conn
    conn = connect()
    conn.execute("CREATE TABLE news_usage_runs (finished_at TEXT, mode TEXT, calls INTEGER)")
    conn.commit()
    monkeypatch.setattr(catalogue_storage, "get_catalog_conn", connect)

    def add(finished_at, calls, mode="collect"):
        conn.execute("INSERT INTO news_usage_runs VALUES (?, ?, ?)", (finished_at, mode, calls))
        conn.commit()
    return add


@pytest.fixture
def service(monkeypatch):
    """The news service's answer about its sign-in; an exception stands for no answer."""
    state = types.SimpleNamespace(answer={"logged_in": True}, asked=0)

    def health(timeout):
        state.asked += 1
        if isinstance(state.answer, Exception):
            raise state.answer
        return state.answer
    monkeypatch.setattr(news_outage.news_classifier, "get_classifier_client",
                        lambda: types.SimpleNamespace(health=health))
    monkeypatch.setitem(news_outage._sign_in, "checked", None)
    return state


def test_no_alert_while_the_daily_run_works(runs, service):
    runs("2026-12-08T11:26:02+00:00", 33)
    assert news_outage.current_alert(NOW) is None


def test_a_lost_sign_in_is_reported_before_the_next_run(runs, service):
    runs("2026-12-08T11:26:02+00:00", 33)
    service.answer = {"logged_in": False}
    alert = news_outage.current_alert(NOW)
    assert (alert["kind"], alert["detected_at"], alert["href"]) == (
        "news_signed_out", "2026-12-08T11:26:02+00:00", "/admin/streams")


def test_runs_that_finish_without_preparing_news_do_not_hide_an_outage(runs, service):
    # 6 and 7 December 2026: both runs completed, neither got one answer.
    runs("2026-12-05T11:26:02+00:00", 33)
    runs("2026-12-06T11:18:34+00:00", 0)
    runs("2026-12-07T11:25:54+00:00", 0)
    runs("2026-12-08T09:00:00+00:00", 5, mode="backfill_translations")
    alert = news_outage.current_alert(NOW)
    assert (alert["kind"], alert["detected_at"]) == ("news_stopped", "2026-12-05T11:26:02+00:00")


@pytest.mark.parametrize("hour, stopped", [(12, False), (14, True)])
def test_a_slow_daily_run_is_not_an_outage(runs, service, hour, stopped):
    runs("2026-12-08T11:26:02+00:00", 33)
    assert bool(news_outage.current_alert(NOW.replace(hour=hour))) is stopped


def test_a_restarting_service_raises_no_alarm(runs, service):
    runs("2026-12-08T11:26:02+00:00", 33)
    service.answer = ConnectionError("restarting")
    assert news_outage.current_alert(NOW) is None


def test_the_alert_keeps_its_identity_and_the_service_is_not_asked_each_minute(runs, service):
    runs("2026-12-05T11:26:02+00:00", 33)
    service.answer = {"logged_in": False}
    assert news_outage.current_alert(NOW) == news_outage.current_alert(NOW.replace(hour=20))
    assert service.asked == 1


def test_an_installation_that_never_collected_news_is_quiet(runs, service):
    assert news_outage.current_alert(NOW) is None


def test_the_bell_shows_it_to_administrators_only(monkeypatch, tmp_path):
    import api
    import web_auth
    from fastapi.testclient import TestClient
    monkeypatch.setenv("ADMIN_CONTROL_DB", str(tmp_path / "control.db"))
    monkeypatch.setenv("ADMIN_ENVIRONMENT", "test")
    user = type("User", (), {"id": 78, "email": "operator@example.test", "has_pro_access": False})()
    store = web_auth.web_auth_store
    monkeypatch.setattr(store.sessions, "get_user_by_token", lambda token: user if token == "session-fixture" else None)
    monkeypatch.setattr(store.support, "list_support_requests", lambda **kw: {"items": []})
    monkeypatch.setattr(store.notifications, "notification_states", lambda *a: {})
    monkeypatch.setattr(news_outage, "current_alert", lambda: {"kind": "news_signed_out", "detected_at": None})
    headers = {"Authorization": "Bearer session-fixture"}
    client = TestClient(api.app)

    def kinds():
        return [i["kind"] for i in client.get("/api/notifications", headers=headers).json()["items"]]
    monkeypatch.setenv("ADMIN_ROLES", json.dumps({user.email: "administrator"}))
    assert "news_signed_out" in kinds()
    monkeypatch.setenv("ADMIN_ROLES", "{}")
    assert kinds() == []


def test_a_run_stopped_by_a_lost_sign_in_records_why(monkeypatch, capsys):
    from collectors.news import cli
    client = cli.ClaudeGatewayClient("http://gateway", "secret")
    monkeypatch.setattr(client, "health", lambda: {"logged_in": False})
    monkeypatch.setattr(cli, "get_classifier_client", lambda: client)
    with pytest.raises(SystemExit):
        cli.require_claude_login()
    receipts = model.parse_receipts(capsys.readouterr().out.splitlines())
    run = model.outcome({"job": "news-collector", "invocation": "a", "result": "exit-code", "exit_code": 1,
                         "receipts": receipts})
    assert run["status"] == "failed"
    assert [i["code"] for i in run["diagnosis"]["issues"]] == ["signed_out"]


def test_a_usage_record_sent_by_a_collector_is_kept(monkeypatch):
    import api
    import news_store
    from fastapi.testclient import TestClient
    kept = []
    monkeypatch.setenv("ADMIN_API_SECRET", "usage-fixture")
    monkeypatch.setattr(news_store, "record_news_usage", lambda record: kept.append(record) or 1)
    client, url = TestClient(api.app), "/api/admin/news/usage"
    headers = {"X-Admin-Secret": "usage-fixture"}
    assert client.post(url, json={"record": {"run_id": "r1"}}).status_code in (401, 403)
    assert client.post(url, json={"record": {}}, headers=headers).status_code == 422
    assert client.post(url, json={"record": {"run_id": "r1", "calls": 3}}, headers=headers).json()["recorded"] == 1
    assert kept == [{"run_id": "r1", "calls": 3}]
