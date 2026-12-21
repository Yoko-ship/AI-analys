"""uzse.uz is asked at most UZSE_MAX_PER_MINUTE times a minute, from the whole host."""
from __future__ import annotations

import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

import uzse_access

# Taken before conftest's no_live_http swaps it out: these tests talk only to
# a server on 127.0.0.1 that they start themselves.
_LOOPBACK_SEND = requests.sessions.Session.send


@pytest.fixture
def slots(tmp_path, monkeypatch):
    monkeypatch.setattr(uzse_access, "_state_dir", lambda: tmp_path)
    monkeypatch.setattr(uzse_access, "_local_next", 0.0)
    monkeypatch.delenv("UZSE_MAX_PER_MINUTE", raising=False)
    return tmp_path / uzse_access.SLOT_FILE


def _new_process(monkeypatch):
    """Another collector: same data directory, none of this process's memory."""
    monkeypatch.setattr(uzse_access, "_local_next", 0.0)


def test_default_is_25_a_minute_2_4_seconds_apart(slots):
    assert uzse_access.max_per_minute() == 25
    assert [uzse_access.reserve(now=1000.0) for _ in range(3)] == pytest.approx([1000.0, 1002.4, 1004.8])


def test_no_minute_holds_more_than_the_limit_across_processes(slots, monkeypatch):
    taken = []
    for second in range(0, 120):  # processes asking faster than the limit
        _new_process(monkeypatch)
        taken.append(uzse_access.reserve(now=1000.0 + second))
    taken.sort()
    for start in taken:
        assert sum(start <= t < start + 60 for t in taken) <= 25


def test_a_quiet_host_does_not_wait(slots, monkeypatch):
    assert uzse_access.reserve(now=1000.0) == 1000.0
    _new_process(monkeypatch)
    # Long after the last slot: send at once, not at the stored slot.
    assert uzse_access.reserve(now=2000.0) == 2000.0


def test_a_slot_too_far_ahead_is_a_damaged_file_not_a_queue(slots):
    slots.write_text(str(1000.0 + uzse_access.STALE_AHEAD_SECONDS + 1))
    assert uzse_access.reserve(now=1000.0) == 1000.0
    slots.write_text("not a number")
    assert uzse_access.reserve(now=5000.0) == 5000.0


def test_the_limit_is_configurable(slots, monkeypatch):
    monkeypatch.setenv("UZSE_MAX_PER_MINUTE", "4")
    assert uzse_access.interval() == 15
    monkeypatch.setenv("UZSE_MAX_PER_MINUTE", "0")
    assert uzse_access.interval() == 0


def test_an_unwritable_data_directory_still_paces_this_process(tmp_path, monkeypatch):
    blocker = tmp_path / "file"
    blocker.write_text("")
    monkeypatch.setattr(uzse_access, "_state_dir", lambda: blocker / "sub")
    monkeypatch.setattr(uzse_access, "_local_next", 0.0)
    assert [uzse_access.reserve(now=50.0) for _ in range(2)] == pytest.approx([50.0, 52.4])


class _Flaky(BaseHTTPRequestHandler):
    answers: list[int] = []

    def do_GET(self):  # noqa: N802
        code = self.answers.pop(0) if self.answers else 200
        self.send_response(code)
        self.send_header("Content-Length", "2")
        self.end_headers()
        self.wfile.write(b"ok")

    def log_message(self, *args):
        pass


@pytest.fixture
def local_uzse(monkeypatch):
    server = HTTPServer(("127.0.0.1", 0), _Flaky)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(requests.sessions.Session, "send", _LOOPBACK_SEND)
    monkeypatch.setattr(uzse_access, "HOSTS", ("127.0.0.1",))
    monkeypatch.setenv("UZSE_ENABLED", "1")
    paced = []
    monkeypatch.setattr(uzse_access, "pace", lambda: paced.append(1))
    yield f"http://127.0.0.1:{server.server_address[1]}/", paced
    server.shutdown()


def test_every_retry_that_reaches_the_host_waits_for_its_own_slot(local_uzse):
    url, paced = local_uzse
    _Flaky.answers = [503, 503]
    session = requests.Session()
    session.mount("http://", HTTPAdapter(max_retries=Retry(total=3, status_forcelist=[503], backoff_factor=0)))
    assert session.get(url, timeout=5).status_code == 200
    assert len(paced) == 3  # two refused sends and the one that answered


def test_other_hosts_are_not_paced(local_uzse, monkeypatch):
    url, paced = local_uzse
    monkeypatch.setattr(uzse_access, "HOSTS", ("uzse.uz",))
    _Flaky.answers = []
    assert requests.get(url, timeout=5).status_code == 200
    assert paced == []


def test_a_switched_off_uzse_is_neither_sent_nor_queued(local_uzse, monkeypatch):
    url, paced = local_uzse
    monkeypatch.setenv("UZSE_ENABLED", "0")
    with pytest.raises(uzse_access.UzseDisabled):
        requests.get(url, timeout=5)
    assert paced == []


def test_real_pace_waits_for_the_slot(slots, monkeypatch):
    monkeypatch.setenv("UZSE_MAX_PER_MINUTE", "600")  # 0.1 s apart
    slept = []
    monkeypatch.setattr(uzse_access.time, "sleep", slept.append)
    uzse_access.pace()
    uzse_access.pace()
    assert len(slept) == 1 and 0 < slept[0] <= 0.1
