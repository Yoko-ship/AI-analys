"""The keyed Openinfo service feeds filings, meeting notices and facts in the shapes the site already stores."""
from __future__ import annotations

import json
from datetime import datetime, timedelta
from urllib.parse import urlsplit

import pytest
import requests

import corporate_events as ce
import meetings
import openinfo_http
import reports_watch as rw
from collectors.news import facts, filings, issuers
from collectors.openinfo import official

ORG = {"id": 819, "short_name_text": '"Talimarjon IES" AJ', "full_name_text": "Talimarjon", "exchange_ticket_name": None}
TYPES = [{"id": 54, "num": 46, "title": "Решения по госзакупкам", "short_title": "Госзакупки"},
         {"id": 7, "num": 6, "title": "Решения высшего органа", "short_title": "Решения"}]


class Answer:
    def __init__(self, body, status=200):
        self.body, self.status_code = body, status

    def json(self):
        return self.body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))


@pytest.fixture
def service(monkeypatch):
    """The keyed service on the wire; ``tables`` maps a path to its rows, or to an HTTP status."""
    monkeypatch.setenv("OPENINFO_API_KEY", "oi_test")
    monkeypatch.setattr(official, "_types", None)
    tables = {"/v1/organizations": [ORG], "/v1/fact-types": TYPES}
    calls = []

    def get(url, params=None, **kwargs):
        parts = urlsplit(url)
        assert parts.hostname == openinfo_http.KEYED_HOST, f"unexpected keyless request {url}"
        calls.append((parts.path, dict(params or {})))
        found = tables.get(parts.path, [])
        if isinstance(found, int):
            return Answer({"detail": "no"}, found)
        if isinstance(found, dict):
            return Answer(found)
        page, size = int((params or {}).get("page", 1)), int((params or {}).get("page_size", 20))
        part = found[(page - 1) * size:page * size]
        return Answer({"count": len(found), "next": "more" if page * size < len(found) or not found else None, "results": part})
    monkeypatch.setattr(openinfo_http, "get", get)
    tables["calls"] = calls
    return tables


def report(number, hours=1, org=819, **extra):
    return {"id": number, "organization_id": org, "status": "approved",
            "pub_date": (rw._now_local() - timedelta(hours=hours)).isoformat(), **extra}


# --- new reports -------------------------------------------------------------

def test_every_kind_of_filing_is_found_by_its_publication_date(service, monkeypatch):
    monkeypatch.setattr(rw.orc, "_getj", lambda *a, **k: pytest.fail("the keyless feed was asked too"))
    service["/v1/reports/jsc-quarter"] = [report(1, 5), report(2, 1)]
    service["/v1/reports/bank-annual"] = [report(3, 2, org=8)]
    service["/v1/reports/audition"] = [report(4, 3)]
    found = rw.recent_filings(hours=12)
    assert [(f["object_id"], f["organization"], f["report_form"], f["period_type"]) for f in found] == [
        (2, 819, "NSBU", "quarter"), (3, 8, "NSBU", "annual"), (4, 819, "AUDITION", None), (1, 819, "NSBU", "quarter")]
    asked = [params for path, params in service["calls"] if path.startswith("/v1/reports/")]
    assert len(asked) == len(official.REPORT_KINDS) and all("pub_date_gte" in p for p in asked)


def test_a_deadline_day_longer_than_a_page_is_read_whole(service):
    service["/v1/reports/jsc-quarter"] = [report(n, 1) for n in range(1, 251)]
    assert len(rw.recent_filings(hours=12)) == 250


@pytest.mark.parametrize("trouble", ["no key", "refused", "short list"])
def test_the_keyless_feed_answers_when_the_keyed_one_cannot(service, monkeypatch, trouble):
    if trouble == "no key":
        monkeypatch.delenv("OPENINFO_API_KEY")
    elif trouble == "refused":
        service["/v1/reports/bank-quarter"] = 403
    else:
        # A page that repeats a row hides another: an incomplete list is not an answer.
        service["/v1/reports/bank-quarter"] = [report(7), report(7)]
    monkeypatch.setattr(rw.orc, "_getj", lambda url, params=None: {"next": None, "results": [
        {"id": 1, "object_id": 9, "organization": 8, "report_type": "NSBU", "properties": {"report_type": "quarter"},
         "pub_date": rw._now_local().isoformat()}]})
    assert [f["object_id"] for f in rw.recent_filings(hours=12)] == [9]


# --- meeting notices ---------------------------------------------------------

def notice(number, org=819, days=1, **extra):
    day = (datetime.now() - timedelta(days=days)).strftime("%Y-%m-%dT10:00:00")
    return {"id": number, "organization_id": org, "title": f"Notice {number}", "an_type": "meetings",
            "pub_date": day, "meeting_date": "2027-01-21T11:00:00", "body": "<p>x</p>", **extra}


def test_meeting_notices_keep_the_stored_shape(service, monkeypatch):
    monkeypatch.setattr("collectors.openinfo.transport._json_get", lambda *a: pytest.fail("keyless feed asked"))
    service["/v1/announcements"] = [notice(1, days=3), notice(2, days=1)]
    rows = meetings.fetch_calendar()
    assert [r["id"] for r in rows] == [2, 1]
    item = meetings.normalize_row(rows[0])
    assert item == {"announcement_id": "2", "org_id": "819", "organization": '"Talimarjon IES" AJ', "title": "Notice 2",
                    "meeting_date": "2027-01-21T11:00:00", "pub_date": rows[0]["pub_date"]}
    [asked] = [p for path, p in service["calls"] if path == "/v1/announcements"]
    assert asked["an_type"] == "meetings" and asked["pub_date_gte"]


def test_a_notice_whose_issuer_has_no_name_falls_back_to_the_named_feed(service, monkeypatch):
    service["/v1/announcements"] = [notice(1, org=5)]
    row = {"id": 1, "organization_id": "5", "organization_name": "Closed AJ", "pub_date": notice(1)["pub_date"]}
    monkeypatch.setattr("collectors.openinfo.transport._json_get", lambda *a: {"results": [row], "next": None})
    assert [r["organization_name"] for r in meetings.fetch_calendar()] == ["Closed AJ"]


# --- material facts ----------------------------------------------------------

PROCUREMENT = {"id": 83, "type_id": 54, "organization_id": 819, "fact_identifier": "f-46-83", "organization": ORG,
               "date_transaction": "2026-11-19", "pub_date": "2026-12-29T15:41:28.997324",
               "procurementvotingresults": [{"question_name": "Plan", "yes_percent": "100.0"}]}


def keyless_then_keyed(monkeypatch, keyless):
    keyed = openinfo_http.get
    monkeypatch.setattr(openinfo_http, "get", lambda url, params=None, **k: keyed(url, params, **k)
                        if urlsplit(url).hostname == openinfo_http.KEYED_HOST else keyless(url, params))


def test_a_filing_the_keyless_service_serves_without_a_body_is_read_from_the_keyed_one(service, monkeypatch):
    """Openinfo fact 101023 (procurement, №46): ``fact`` is empty there and complete here."""
    service["/v1/facts/46/83"] = PROCUREMENT
    keyless_then_keyed(monkeypatch, lambda *a: Answer({"id": 101023, "type": 54, "object_id": 83, "fact": ""}))
    detail = facts._fact_detail(101023, required=True)
    document = ce.from_fact(detail, tickers=["X"])
    assert (document["code"], document["event_date"], document["confidence"]) == (46, "2026-11-19", "confirmed")
    assert document["source_url"] == "https://openinfo.uz/ru/facts/46/83"
    assert [f["value"] for f in document["facts"] if f["source_field"].endswith("question_name")] == ["Plan"]
    assert document["published_at"] == "2026-12-29T15:41:28" and document["issuer_id"] == "819"


def test_child_tables_take_the_names_the_extractor_reads():
    names = {"votingresults": "facts_voting_results", "decisionswording": "facts_decisions_wording",
             "informationlist2": "factsinformationlist", "informationchange": "factsinformationchanges",
             "shareinauthorized2": "factsshareinauthorized", "corresponding": "factscorresponding",
             "listoflegal": "factslistoflegal"}
    for theirs, ours in names.items():
        assert official._stored_shape({"id": 1, theirs: [{"a": 1}]}, TYPES[1])[ours] == [{"a": 1}]


def test_a_choice_code_is_not_shown_as_text():
    """Fact 37: the keyed service sends «5» where the keyless one says «другие»."""
    shaped = official._stored_shape({"id": 1, "buyout_reason": "5", "stock_type": "1", "buyout_price": "5"},
                                    {"id": 38, "num": 37})
    assert shaped["buyout_reason"] is None and shaped["stock_type"] is None and shaped["buyout_price"] == "5"


@pytest.fixture
def catalog(monkeypatch, tmp_path):
    import catalogue.storage as storage
    monkeypatch.setattr(storage, "_catalog_db_path", lambda: str(tmp_path / "catalog.db"))
    monkeypatch.setattr(issuers, "_openinfo_ticker_map", lambda: {"819": ["TLMR"]})
    return storage


KEYLESS_ROW = {"id": 101097, "object_id": 15205, "organization": 819, "organization_short_name": '"Talimarjon IES" AJ',
               "fact_number": 6, "fact_title": "Решения высшего органа", "fact_short_title": "Решения"}


def card(item):
    return {**item, "source_id": "openinfo_facts", "relevant": True}


def rows_of(storage, sql):
    conn = storage.get_catalog_conn()
    try:
        return [dict(r) for r in conn.execute(sql).fetchall()]
    finally:
        conn.close()


@pytest.mark.parametrize("order", [("keyed", "keyless"), ("keyless", "keyed")])
def test_an_outage_neither_loses_a_filing_nor_shows_it_twice(service, monkeypatch, catalog, order):
    import news_store
    published = (rw._now_local() - timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%S")
    fact = {"id": 15205, "type_id": 7, "organization_id": 819, "fact_identifier": "f-06-15205",
            "date_transaction": "2026-12-30", "quorum_general": "100.00", "pub_date": published}
    service["/v1/facts/6"] = [fact]
    service["/v1/facts/6/15205"] = {**fact, "organization": ORG}
    state = {}

    def keyless(url, params):
        if state["now"] == "keyed":
            return Answer({}, 502)
        if url.endswith("/facts/"):
            return Answer({"results": [{**KEYLESS_ROW, "pub_date": published.replace("T", " ")}]})
        return Answer({"type": 7, "object_id": 15205, "fact": [{**fact, **KEYLESS_ROW, "id": 15205,
                                                                "pub_date": published.replace("T", " ")}]})
    keyless_then_keyed(monkeypatch, keyless)
    for state["now"] in order:
        [item] = filings.fetch_openinfo({}, 50)
        assert item["tickers"] == ["TLMR"] and "кворум 100.00%" in item["snippet"]
        news_store.upsert_news([card(item)])
    assert len(rows_of(catalog, "SELECT url FROM news")) == 1
    [document] = rows_of(catalog, "SELECT document_json FROM corporate_event_documents")
    assert json.loads(document["document_json"])["global_fact_id"] == "101097"
    # The news row and the disclosure are one document in the event feed.
    day = published[:10]
    [story] = ce.feed(day, day)["items"]
    assert story["document_count"] == 1


def test_an_outage_without_a_key_collects_nothing_and_does_not_fail(service, monkeypatch, catalog):
    monkeypatch.delenv("OPENINFO_API_KEY")
    monkeypatch.setattr(openinfo_http, "get", lambda *a, **k: Answer({}, 502))
    assert filings.fetch_openinfo({}, 50) == []


def test_a_document_found_during_an_outage_can_be_rechecked(service, monkeypatch, catalog):
    published = "2026-12-30 10:00:00"
    fact = {"id": 15205, "type_id": 7, "organization_id": 819, "fact_identifier": "f-06-15205", "organization": ORG,
            "date_transaction": "2026-12-30", "pub_date": published, "decisionswording": [
                {"decisions_wording": "Утвердить распределение прибыли и выплатить дивиденды за 2025 год"}]}
    service["/v1/facts/6/15205"] = fact
    ce.save_documents([ce.from_fact({**KEYLESS_ROW, "id": None, "pub_date": published}, tickers=["TLMR"])])
    checked = ce.refresh_document("https://openinfo.uz/ru/facts/6/15205")
    assert checked["confidence"] == "confirmed" and checked["event_date"] == "2026-12-30"
