"""Who decides a story's region: an editor, then the classifier, then the place names."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import catalogue.storage as catalogue_storage
import news_classifier as nc
import news_regions as nr
import news_store as ns
import server.auth.access as auth_access
import server.news.routes as news_routes
import web_analytics
from migrations import MIGRATIONS
from tests.test_news_regions import _story


class _Model:
    """A classifier client that answers what the test says."""

    def __init__(self, row):
        self.row, self.calls = row, []

    def complete_json(self, system, user, **kw):
        self.calls.append({"system": system, "user": user, **kw})
        return self.row


ROW = {"relevant": True, "relevance_score": .8, "type": "market", "tone": "neutral", "tone_score": 0, "impact": "low",
       "direction": "unclear", "topic": "economy", "tickers": [], "sectors": [], "summary_ru": "Текст.", "summary_en": "", "summary_uz": "", "reason": ""}


class TestTheClassifier:
    @pytest.mark.parametrize("answer, kept", [
        (["sa"], ["sa"]), ([], []), (["bu", "ji", "bu"], ["ji", "bu"]), (None, None), ("sa", ["sa"]),
        (["sa", "moscow"], ["sa"]), (["SA "], ["sa"]),
        # An answer with nothing we know is no answer, not «the whole country».
        (["moscow"], None), ("", None), ({"sa": 1}, None), ([None], None)])
    def test_its_answer_is_kept_only_as_known_regions(self, answer, kept) -> None:
        assert nc.NewsClassification.model_validate({**ROW, "regions": answer}).regions == kept

    def test_an_old_answer_without_the_field_is_undecided(self) -> None:
        assert nc.NewsClassification.model_validate(ROW).regions is None

    def test_it_is_asked_for_the_region_of_the_event(self) -> None:
        model = _Model({**ROW, "regions": ["na"]})
        item = {"title": "В Зарафшане запустили завод", "snippet": "я" * 3000, "url": "https://example.test/1"}
        assert nc.classify_item(item, {}, client=model, triage=False).regions == ["na"]
        call = model.calls[0]
        assert call["response_schema"]["properties"]["regions"]["items"]["enum"] == list(nr.REGIONS)
        assert "regions" in call["response_schema"]["required"]
        for code in nr.REGIONS:
            assert f'"{code}"' in call["system"], code

    def test_a_rejected_story_and_a_filing_are_undecided(self) -> None:
        item = {"title": "Погода", "url": "https://example.test/1"}
        assert nc.classify_item(item, {}, client=_Model({"pass": False, "score": .1})).regions is None
        filing = {"title": "Сделка", "url": "https://example.test/2", "tickers": ["UZTL"]}
        assert nc.classify_filings([filing], client=_Model(dict(ROW)))[0].regions is None


NLP_COLUMNS = {"regions_json", "regions_review", "regions_editor_json", "regions_edited_by", "regions_edited_at"}


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(catalogue_storage, "_catalog_db_path", lambda: str(tmp_path / "catalog.db"))
    now = datetime.now(timezone.utc)

    def add(i, title, **over):
        row = _story(i, now - timedelta(minutes=i + 1), title=title, **over)
        assert ns.upsert_news([row]) == 1
        conn = catalogue_storage.get_catalog_conn()
        try:
            return conn.execute("SELECT id FROM news WHERE url = ?", (row["url"],)).fetchone()["id"]
        finally:
            conn.close()
    return add


def _nlp(news_id):
    conn = catalogue_storage.get_catalog_conn()
    try:
        return dict(conn.execute("SELECT * FROM news_nlp WHERE news_id = ?", (news_id,)).fetchone())
    finally:
        conn.close()


def _counts(**kw):
    notes: dict = {}
    items = ns.get_news_feed(section="general", notes=notes, include_regions=True, **kw)
    return {it["id"]: it["regions"] for it in items}, {c: n for c, n in notes["regions"].items() if n}


class TestStoring:
    def test_a_new_database_and_a_migrated_one_have_the_columns(self, store, tmp_path) -> None:
        assert NLP_COLUMNS <= set(_nlp(store(1, "Новость")))
        import sqlite3
        conn = sqlite3.connect(tmp_path / "old.db")
        conn.execute("CREATE TABLE news_nlp (news_id INTEGER PRIMARY KEY)")
        regions = next(m for m in MIGRATIONS if m.version == 17)  # the region columns' own
        regions.apply(conn)
        regions.apply(conn)
        assert NLP_COLUMNS <= {row[1] for row in conn.execute("PRAGMA table_info(news_nlp)")}

    def test_a_missing_answer_does_not_erase_a_stored_one(self, store) -> None:
        news_id = store(1, "Открыли завод", regions=["sa"])
        assert store(1, "Открыли завод") == news_id
        assert _nlp(news_id)["regions_json"] == '["sa"]'
        store(1, "Открыли завод", regions=[])
        assert _nlp(news_id)["regions_json"] == "[]"

    @pytest.mark.parametrize("title, regions, marked", [
        ("В Самарканде открыли завод", ["sa"], 0), ("Открыли завод", ["sa"], 1), ("В Самарканде открыли завод", ["sa", "bu"], 1),
        ("В Самарканде открыли завод", [], 0), ("В Самарканде открыли завод", None, 0)])
    def test_a_region_the_text_does_not_name_is_marked_for_checking(self, store, title, regions, marked) -> None:
        assert (_nlp(store(1, title, regions=regions))["regions_review"] or 0) == marked

    def test_what_arrives_from_the_collector_is_checked_again(self, store) -> None:
        assert _nlp(store(1, "Новость", regions=["moscow"]))["regions_json"] is None


class TestReading:
    def test_the_editor_decides_then_the_classifier_then_the_names(self, store) -> None:
        by_names = store(1, "В Самарканде открыли завод стекла")
        by_model = store(2, "В Самарканде обсудили экспорт хлопка", regions=["bu"])
        national = store(3, "Самаркандский форум подвёл итоги года", regions=[])
        edited = store(4, "В Самарканде начали ремонт дорог", regions=["bu"])
        ns.set_story_regions(edited, ["xo"], editor="7")
        regions, counts = _counts()
        assert regions == {by_names: ["sa"], by_model: ["bu"], national: [], edited: ["xo"]}
        assert counts == {"sa": 1, "bu": 1, "xo": 1}

    @pytest.mark.parametrize("source", ["napp", "openinfo_facts"])
    def test_a_regulator_or_a_filing_has_no_region_whoever_says_so(self, store, source) -> None:
        news_id = store(1, "В Самарканде открыли завод", source_id=source, regions=["sa"])
        assert ns.set_story_regions(news_id, ["sa"], editor="7") is None
        notes: dict = {}
        assert [it["regions"] for it in ns.get_news_feed(include_regions=True, notes=notes)] == [[]]

    def test_an_editor_wins_on_whichever_copy_of_the_story_was_corrected(self, store) -> None:
        title = "Запустили ветропарк Universal Energy мощностью 500 МВт в степи"
        store(1, title, regions=["na"], impact="high")
        copy = store(2, title, regions=["bu"], source="Kun.uz", source_id="kun")
        assert _counts()[1] == {"na": 1}
        ns.set_story_regions(copy, ["sa"], editor="7")
        regions, counts = _counts()
        assert list(regions.values()) == [["sa"]] and counts == {"sa": 1}
        assert len(_counts(region="sa")[0]) == 1 and not _counts(region="na")[0]

    def test_nothing_about_the_decision_is_public(self, store) -> None:
        news_id = store(1, "Открыли завод", regions=["sa"])
        ns.set_story_regions(news_id, ["bu"], editor="7")
        plain = set(ns.get_news_feed()[0])
        for kw in ({"include_regions": True}, {"region": "bu"}, {"include_regions": True, "order": "recent"}):
            assert set(ns.get_news_feed(**kw)[0]) == plain | {"regions"}
        assert not any(key.startswith(("regions", "_")) for key in ns.get_news_item(news_id))


class TestCorrecting:
    def test_a_correction_survives_the_next_collection_and_can_be_taken_back(self, store) -> None:
        news_id = store(1, "Открыли завод", regions=["sa"])
        assert [it["id"] for it in ns.region_review()] == [news_id]
        saved = ns.set_story_regions(news_id, [], editor="7")
        assert (saved["regions"], saved["decided_by"], saved["review"]) == ([], "editor", False)
        assert ns.region_review() == []
        store(1, "Открыли завод", regions=["sa"])
        assert _counts()[1] == {} and ns.region_review() == []
        back = ns.set_story_regions(news_id, None, editor="7")
        assert (back["regions"], back["decided_by"]) == (["sa"], "ai")
        assert _counts()[1] == {"sa": 1}

    def test_the_list_holds_marked_stories_and_search_finds_any_other(self, store) -> None:
        marked = store(1, "Открыли завод стекла", regions=["sa"])
        other = store(2, "В Бухаре начали ремонт аэропорта")
        store(3, "Решение по Бухаре", source_id="napp", type="regulatory")
        assert [it["id"] for it in ns.region_review()] == [marked]
        found = ns.region_review("БУХАР")
        assert [(it["id"], it["regions"], it["decided_by"]) for it in found] == [(other, ["bu"], "rules")]

    def test_unknown_stories_and_codes_are_refused(self, store) -> None:
        assert ns.set_story_regions(999, ["sa"], editor="7") is None
        with pytest.raises(ValueError):
            ns.set_story_regions(store(1, "Новость"), ["xx"], editor="7")


class TestTheEndpoints:
    @pytest.fixture
    def site(self, store, monkeypatch):
        app = FastAPI()
        app.include_router(news_routes.router)
        audit: list[dict] = []
        monkeypatch.setattr(web_analytics, "record_admin_action", lambda **kw: audit.append(kw))

        def sign_in(role):
            app.dependency_overrides[auth_access._require_user] = lambda: SimpleNamespace(id=7, email="editor@example.test")
            monkeypatch.setattr(auth_access, "_admin_role", lambda user: role)
        return SimpleNamespace(client=TestClient(app), sign_in=sign_in, audit=audit, add=store)

    def test_only_an_administrator_reads_or_corrects(self, site) -> None:
        news_id = site.add(1, "Открыли завод", regions=["sa"])
        for role, status in [(None, 401), ("", 403), ("analyst", 403)]:
            if role is not None:
                site.sign_in(role)
            assert site.client.get("/api/admin/news/regions").status_code == status
            assert site.client.put(f"/api/admin/news/{news_id}/regions", json={"regions": []}).status_code == status
        assert _nlp(news_id)["regions_editor_json"] is None and site.audit == []

    def test_a_correction_is_saved_counted_and_recorded(self, site) -> None:
        site.sign_in("administrator")
        news_id = site.add(1, "Открыли завод", regions=["sa"])
        listed = site.client.get("/api/admin/news/regions").json()["items"]
        assert [(it["id"], it["regions"], it["decided_by"], it["review"]) for it in listed] == [(news_id, ["sa"], "ai", True)]
        answer = site.client.put(f"/api/admin/news/{news_id}/regions", json={"regions": ["bu", "na"]})
        assert answer.status_code == 200 and answer.json()["item"]["regions"] == ["na", "bu"]
        assert _counts()[1] == {"bu": 1, "na": 1}
        assert _nlp(news_id)["regions_edited_by"] == "7"
        assert [(a["action"], a["target_id"], a["details"]) for a in site.audit] == [
            ("news_regions", str(news_id), {"from": ["sa"], "to": ["na", "bu"]})]
        assert site.client.put(f"/api/admin/news/{news_id}/regions", json={"regions": None}).json()["item"]["decided_by"] == "ai"

    @pytest.mark.parametrize("path, body, status", [
        ("999", {"regions": ["sa"]}, 404), ("1", {"regions": ["xx"]}, 422), ("1", {}, 422), ("1", {"regions": "sa"}, 422)])
    def test_a_bad_correction_is_refused(self, site, path, body, status) -> None:
        site.sign_in("administrator")
        site.add(1, "Новость")
        assert site.client.put(f"/api/admin/news/{path}/regions", json=body).status_code == status
        assert site.audit == []
