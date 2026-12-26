"""Parsed OpenInfo workbooks are kept one to a file and read from memory until
theirs changes.

They were one 39 MB file: saving any workbook made the next company report
read all of them again, with every other request waiting (2026-12-26).
"""
from __future__ import annotations

import json
import time

import pytest

import openinfo_collector as oc
import collectors.openinfo.cache as collectors_openinfo_cache
import collectors.openinfo.settings as collectors_openinfo_settings


@pytest.fixture()
def cache_file(tmp_path, monkeypatch):
    path = tmp_path / "excel_cache.json"
    monkeypatch.setattr(collectors_openinfo_settings, "EXCEL_CACHE_PATH", path)
    collectors_openinfo_cache._parsed.clear()
    return path


def _count_parses(monkeypatch):
    calls = []
    real = json.loads

    def counting(text, *a, **kw):
        calls.append(1)
        return real(text, *a, **kw)

    monkeypatch.setattr(collectors_openinfo_cache.json, "loads", counting)
    return calls


def test_repeated_reads_parse_the_file_once(cache_file, monkeypatch):
    collectors_openinfo_cache._set_excel_cache("https://openinfo.uz/a.xlsx", {"sheets": [{"rows": [1, 2]}]})
    parses = _count_parses(monkeypatch)

    first = collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/a.xlsx")
    second = collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/a.xlsx")

    assert first == second == {"sheets": [{"rows": [1, 2]}], "from_cache": True}
    assert len(parses) == 1


def test_a_write_is_seen_by_the_next_read(cache_file):
    collectors_openinfo_cache._set_excel_cache("https://openinfo.uz/a.xlsx", {"v": 1})
    assert collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/a.xlsx")["v"] == 1

    collectors_openinfo_cache._set_excel_cache("https://openinfo.uz/b.xlsx", {"v": 2})

    assert collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/a.xlsx")["v"] == 1
    assert collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/b.xlsx")["v"] == 2


def test_a_caller_changing_its_payload_does_not_change_the_cache(cache_file):
    collectors_openinfo_cache._set_excel_cache("https://openinfo.uz/a.xlsx", {"sheets": [{"rows": [1, 2]}]})

    got = collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/a.xlsx")
    got["sheets"][0]["rows"].append(99)

    again = collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/a.xlsx")
    assert again["sheets"][0]["rows"] == [1, 2]


def test_saving_one_workbook_does_not_read_the_others_again(cache_file, monkeypatch):
    for name in "abc":
        collectors_openinfo_cache._set_excel_cache(f"https://openinfo.uz/{name}.xlsx", {"v": name})
        collectors_openinfo_cache._get_excel_cache(f"https://openinfo.uz/{name}.xlsx")
    collectors_openinfo_cache._set_excel_cache("https://openinfo.uz/c.xlsx", {"v": "new"})
    parses = _count_parses(monkeypatch)
    assert [collectors_openinfo_cache._get_excel_cache(f"https://openinfo.uz/{name}.xlsx")["v"] for name in "abc"] == ["a", "b", "new"]
    assert len(parses) == 1


def test_the_workbooks_of_the_single_file_are_kept(cache_file):
    url = "https://openinfo.uz/{}.xlsx".format
    now = time.time()
    cache_file.write_text(json.dumps({url("a"): {"cached_at": now, "payload": {"v": 1}},
                                      url("old"): {"cached_at": 1, "payload": {"v": 0}}}), encoding="utf-8")
    collectors_openinfo_cache._set_excel_cache(url("b"), {"v": 2})
    assert collectors_openinfo_cache._get_excel_cache(url("a")) == {"v": 1, "from_cache": True}
    assert collectors_openinfo_cache._get_excel_cache(url("b"))["v"] == 2
    assert collectors_openinfo_cache._get_excel_cache(url("old")) is None, "its age came with it"
    collectors_openinfo_cache._set_excel_cache(url("a"), {"v": 3})
    collectors_openinfo_cache._parsed.clear()
    assert collectors_openinfo_cache._get_excel_cache(url("a"))["v"] == 3, "not the single file's copy again"


def test_an_unreadable_single_file_is_an_empty_cache(cache_file):
    cache_file.write_text("{half", encoding="utf-8")
    assert collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/a.xlsx") is None
    collectors_openinfo_cache._set_excel_cache("https://openinfo.uz/a.xlsx", {"v": 1})
    assert collectors_openinfo_cache._get_excel_cache("https://openinfo.uz/a.xlsx")["v"] == 1


def test_the_oldest_workbooks_leave_first(cache_file, monkeypatch):
    monkeypatch.setattr(collectors_openinfo_cache, "KEPT", 2)
    clock = [time.time() - 100]
    monkeypatch.setattr(collectors_openinfo_cache.time, "time", lambda: clock[0])
    for name in "abc":
        clock[0] += 10
        collectors_openinfo_cache._set_excel_cache(name, {"v": name})
        # Asking for a repair is not a new reading of the workbook.
        collectors_openinfo_cache.claim_excel_refresh("a", "r")
    assert [collectors_openinfo_cache._get_excel_cache(name) is not None for name in "abc"] == [False, True, True]
