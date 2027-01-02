"""openinfo must not be asked what uzse.uz was asked: on and on after it said no."""
import json
from collections import Counter

import pytest

import openinfo_http as h


@pytest.fixture()
def state(tmp_path, monkeypatch):
    monkeypatch.setattr(h, "_state_dir", lambda: tmp_path)
    monkeypatch.setattr(h, "_paused_until", 0.0)
    monkeypatch.setattr(h, "_block_streak", 0)
    monkeypatch.setattr(h, "_unflushed", Counter())
    monkeypatch.setattr(h, "_JOB", "collector_financials.py --trades-only")
    return tmp_path


def test_repeated_refusals_pause_every_process(state) -> None:
    for _ in range(h.BLOCK_STREAK - 1):
        h._record(403, "https://new-api.openinfo.uz/x")
    assert not h.paused_until()
    h._record(429, "https://new-api.openinfo.uz/x")
    assert h.paused_until()
    # Shared through the data directory: a fresh process reads the same pause.
    h._paused_until = 0.0
    assert (state / h._PAUSE_FILE).exists() and h.paused_until()
    with pytest.raises(h.OpeninfoPaused):
        h.make_session().get("https://new-api.openinfo.uz/api/v2/x")


def test_an_answer_in_between_resets_the_streak(state) -> None:
    for status in (403, 403, 200, 403, 403):
        h._record(status, "https://new-api.openinfo.uz/x")
    assert not h.paused_until()


def test_a_wrong_key_on_the_keyed_host_does_not_pause_the_collectors(state) -> None:
    keyed = "https://reports-api-v2.openinfo.uz/v1/organizations"
    for _ in range(h.BLOCK_STREAK * 2):
        h._record(403, keyed)
        h._record(401, keyed)
    assert not h.paused_until()
    # Nor does it hide a real block: new-api's own refusals still add up around it.
    for _ in range(h.BLOCK_STREAK):
        h._record(401, keyed)
        h._record(403, "https://new-api.openinfo.uz/x")
    assert h.paused_until()


def test_too_many_requests_on_the_keyed_host_still_pauses(state) -> None:
    for _ in range(h.BLOCK_STREAK):
        h._record(429, "https://reports-api-v2.openinfo.uz/v1/organizations")
    assert h.paused_until()


def test_requests_are_counted_per_day(state) -> None:
    for _ in range(3):
        h._record(200, "https://new-api.openinfo.uz/x")
    h._flush_count()
    h._record(200, "https://new-api.openinfo.uz/x")
    h._flush_count()
    [counter] = state.glob("openinfo-requests-*.json")
    assert json.loads(counter.read_text())["requests"] == 4


def test_the_count_says_which_job_and_endpoint_and_includes_retries(state) -> None:
    h._record(200, "https://new-api.openinfo.uz/api/v2/iuzse/conclusions/?isu_cd=UZ7011340005")
    h._record(200, "https://new-api.openinfo.uz/api/v2/organizations/538/reports/", tries=3)
    h._record(200, "https://openinfo.uz/media/files/a.xlsx")
    h._flush_count()
    [counter] = state.glob("openinfo-requests-*.json")
    data = json.loads(counter.read_text())
    assert data["requests"] == 5
    assert data["by_job"] == {"collector_financials.py --trades-only": 5}
    assert data["by_endpoint"] == {"/iuzse/conclusions/": 1, "/organizations/{id}/reports/": 3,
                                   "openinfo.uz/media/files/{file}": 1}


def test_other_hosts_on_the_session_are_not_openinfo_requests(state, monkeypatch) -> None:
    import requests

    def refused(self, method, url, **kwargs):  # what uzse_access raises when uzse.uz is off
        raise requests.ConnectionError(f"uzse.uz is switched off: {url}")
    monkeypatch.setattr(requests.Session, "request", refused)
    monkeypatch.setattr(h, "_pace", lambda: pytest.fail("a uzse.uz call took an openinfo pacing slot"))
    with pytest.raises(requests.ConnectionError):
        h.make_session().get("https://uzse.uz/isu_infos/STK?isu_cd=UZ7011340005")
    h._flush_count()
    assert not list(state.glob("openinfo-requests-*.json"))


def test_parallel_collectors_do_not_lose_daily_counts(state):
    import subprocess
    import sys
    from pathlib import Path

    script = """
import sys
from pathlib import Path
import openinfo_http as h
h._state_dir = lambda: Path(sys.argv[1])
for _ in range(10):
    h._record(200, 'https://new-api.openinfo.uz/api/v2/organizations/538/reports/')
    h._flush_count()
"""
    processes = [subprocess.Popen([sys.executable, '-c', script, str(state)],
                                 cwd=Path(__file__).resolve().parent.parent)
                 for _ in range(3)]
    for process in processes:
        assert process.wait(timeout=30) == 0
    [counter] = state.glob('openinfo-requests-*.json')
    assert json.loads(counter.read_text())['requests'] == 30
