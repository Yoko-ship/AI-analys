"""The keyed Openinfo service: the key goes to that one host and nowhere else."""
import json
import logging

import pytest
import requests
from requests.adapters import BaseAdapter

import openinfo_http as h
import openinfo_probe
from collectors.openinfo import reports_api
from collectors.openinfo.settings import REPORTS_API_BASE

# conftest blocks live HTTP at this method. Here the whole session is real and
# only the wire is replaced, so what each request would carry is what is checked.
REAL_SEND = requests.sessions.Session.send
KEY = "dummy-key-for-tests"
SPEC = {"paths": {
    "/v1/health": {"get": {}},
    "/v1/reports/{id}": {"get": {"security": [{"key": []}]}},
    "/v1/search": {"get": {"security": [{"key": []}], "parameters": [{"name": "q", "required": True}]}},
    "/v1/orders": {"post": {"security": [{"key": []}]}},
    "/v1/organizations": {"get": {"security": [{"key": []}], "parameters": [{"name": "page"}]}},
}}


class Peer(BaseAdapter):
    """Openinfo on the wire: records each request, answers from ``routes``."""

    def __init__(self, routes):
        super().__init__()
        self.routes, self.calls = routes, []

    def send(self, request, **kwargs):
        self.calls.append((request, kwargs))
        path = request.url.split("openinfo.uz", 1)[-1]
        answer = self.routes(path, request.headers.get("X-API-Key")) if callable(self.routes) else self.routes
        status, body, headers = (*answer, {})[:3]
        response = requests.Response()
        response.status_code, response.url, response.request = status, request.url, request
        response._content = body if isinstance(body, bytes) else json.dumps(body).encode()
        response.headers.update(headers)
        return response

    def close(self):
        pass


@pytest.fixture
def wire(monkeypatch, tmp_path):
    monkeypatch.setattr(h, "_state_dir", lambda: tmp_path)
    monkeypatch.setattr(h, "_paused_until", 0.0)
    monkeypatch.setattr(h, "_block_streak", 0)
    monkeypatch.setattr(h, "_pace", lambda: None)
    monkeypatch.setenv("OPENINFO_API_KEY", KEY)

    def connect(routes):
        peer, session = Peer(routes), h.make_session()
        session.mount("https://", peer)
        session.mount("http://", peer)
        monkeypatch.setattr(h, "_shared", session)
        monkeypatch.setattr(requests.sessions.Session, "send", REAL_SEND)
        return peer
    return connect


def guarded(path, key):
    if path == "/openapi.json":
        return 200, SPEC
    return (200, {"items": []}) if key == KEY else (401, {"detail": "key required"})


def test_the_key_is_sent_to_the_exact_https_host_only(wire):
    peer = wire((200, {}))
    reports_api.get("/v1/organizations")
    request, options = peer.calls[0]
    assert request.url == REPORTS_API_BASE + "/v1/organizations"
    assert request.headers["X-API-Key"] == KEY and options["verify"] is True
    h.get("https://new-api.openinfo.uz/api/v2/home/organizations/")
    h.get("https://uzse.uz/trade_results")
    assert all("X-API-Key" not in call.headers for call, _ in peer.calls[1:])
    for other in ("http://reports-api-v2.openinfo.uz/v1", "https://new-api.openinfo.uz/v1", "//example.test/v1",
                  "https://reports-api-v2.openinfo.uz.example.test/v1", "https://reports-api-v2.openinfo.uz:8443/v1",
                  "https://user@reports-api-v2.openinfo.uz/v1"):
        with pytest.raises(ValueError):
            reports_api.get(other)
    assert len(peer.calls) == 3


def test_a_redirect_is_not_followed_with_the_key(wire):
    peer = wire((302, {}, {"Location": "https://example.test/collect"}))
    assert reports_api.get("/v1/organizations").status_code == 302
    assert len(peer.calls) == 1


@pytest.mark.parametrize("value", [None, "", "   "])
def test_without_a_key_nothing_is_requested(wire, monkeypatch, value):
    monkeypatch.delenv("OPENINFO_API_KEY")
    if value is not None:
        monkeypatch.setenv("OPENINFO_API_KEY", value)
    peer = wire(guarded)
    with pytest.raises(reports_api.KeyMissing):
        reports_api.get("/v1/organizations")
    assert reports_api.check_key()["configured"] is False
    assert not peer.calls


def test_a_malformed_key_is_reported_without_printing_it(wire, monkeypatch):
    monkeypatch.setenv("OPENINFO_API_KEY", "broken\nvalue")
    peer = wire(guarded)
    result = reports_api.check_key()
    assert result["configured"] is True and result["accepted"] == "no" and not peer.calls
    assert "broken" not in json.dumps(result)


def test_accepted_means_the_same_address_refuses_without_the_key(wire):
    peer = wire(guarded)
    result = reports_api.check_key()
    assert (result["configured"], result["accepted"], result["status_code"]) == (True, "yes", 200)
    assert result["checked_path"] == "/v1/organizations"
    assert result["paths"] == sorted(SPEC["paths"])
    assert [c.headers.get("X-API-Key") for c, _ in peer.calls if c.url.endswith("/organizations")] == [KEY, None]


@pytest.mark.parametrize("status", [401, 403])
def test_a_refused_key_is_not_accepted(wire, status):
    wire(lambda path, key: (200, SPEC) if path == "/openapi.json" else (status, {}))
    result = reports_api.check_key()
    assert (result["accepted"], result["status_code"]) == ("no", status)


@pytest.mark.parametrize("routes", [
    lambda path, key: (404, b"<html>"),                                                  # no description at all
    lambda path, key: (200, b"<html>login</html>"),                                      # not JSON
    lambda path, key: (200, {"paths": {"/v1/a/{id}": {"get": {}}}}),                     # nothing safe to ask
    lambda path, key: (200, SPEC) if path == "/openapi.json" else (200, {}),             # open to everyone
    lambda path, key: (200, SPEC) if path == "/openapi.json" else ((500 if key else 401), {}),
])
def test_an_unproven_key_is_unknown_not_accepted(wire, routes):
    wire(routes)
    result = reports_api.check_key()
    assert result["configured"] is True and result["accepted"] == "unknown" and result["note"]


def test_the_description_is_found_through_the_docs_page_on_the_same_host_only(wire):
    def routes(path, key):
        if path == "/docs":
            return 200, b"<script>SwaggerUIBundle({url: '/schema/v2.json'})</script>"
        return (200, SPEC) if path == "/schema/v2.json" else (404, b"") if path == "/openapi.json" else guarded(path, key)
    wire(routes)
    assert reports_api.check_key()["accepted"] == "yes"
    peer = wire(lambda path, key: (200, b"url: 'https://example.test/spec.json'") if path == "/docs" else (404, b""))
    assert reports_api.check_key()["accepted"] == "unknown"
    assert all("example.test" not in call.url for call, _ in peer.calls)


def test_the_probe_reports_the_key_and_never_prints_it(wire, monkeypatch, caplog):
    caplog.set_level(logging.DEBUG)
    monkeypatch.setattr(openinfo_probe, "_STEP_DELAY_SECONDS", 0)

    class Offline:
        def get(self, *args, **kwargs):
            raise requests.ConnectionError("offline")
    monkeypatch.setattr(openinfo_probe, "_make_session", Offline)
    wire(guarded)
    probe = openinfo_probe.run_probe()
    [step] = [row for row in probe["results"] if row["name"] == "reports_api_key"]
    assert step["ok"] is True and step["accepted"] == "yes" and "/v1/organizations" in step["paths"]
    wire(lambda path, key: (200, SPEC) if path == "/openapi.json" else (403, {"echo": key}))
    refused = openinfo_probe.run_probe()
    [step] = [row for row in refused["results"] if row["name"] == "reports_api_key"]
    assert step["ok"] is False and step["accepted"] == "no"

    def broken(path, key):
        raise requests.ConnectionError("offline")
    wire(broken)
    unreachable = openinfo_probe.run_probe()
    assert KEY not in json.dumps([probe, refused, unreachable]) + caplog.text


def test_an_unconfigured_key_does_not_make_openinfo_look_broken(wire, monkeypatch):
    monkeypatch.delenv("OPENINFO_API_KEY")
    monkeypatch.setattr(openinfo_probe, "_STEP_DELAY_SECONDS", 0)
    wire((200, [{"id": 8}]))
    monkeypatch.setattr(openinfo_probe, "_make_session", h.shared_session)
    probe = openinfo_probe.run_probe()
    [step] = [row for row in probe["results"] if row["name"] == "reports_api_key"]
    assert step["configured"] is False and step["ok"] is None
    failed = [row["name"] for row in probe["results"] if row["ok"] is False and row["name"] != "egress_ip"]
    assert "reports_api_key" not in failed and probe["failed"] == len(failed)


def test_the_admin_source_answer_carries_the_key_state(monkeypatch):
    import asyncio
    from server.audit import routes
    step = {"name": "reports_api_key", "ok": True, "configured": True, "accepted": "yes",
            "status_code": 200, "note": "", "paths": ["/v1/organizations"]}
    monkeypatch.setattr(openinfo_probe, "run_probe", lambda: {"results": [step]})
    monkeypatch.setattr(routes.catalogue_snapshots, "get_all_financials", dict)
    answer = asyncio.run(routes.api_admin_source(None))
    assert answer["probe"]["reports_api"] == {key: step[key] for key in
                                              ("configured", "accepted", "status_code", "note", "paths")}
