"""Which region of Uzbekistan a story is about, and how many stories each one has.

The fixture holds real stories from the served feed (Sep – Dec 2026) with the
region a reader would file them under. The hard ones are kept on purpose: a company
called «SURXONDARYO VAQT», a national egg count that names the leading regions, a
power line that ends in the Fergana Valley.
"""
from __future__ import annotations

import asyncio
import json
import random
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi import HTTPException

import catalogue.storage as catalogue_storage
import news_regions as nr
import news_store as ns
import server.news.routes as news_routes

STORIES = json.loads((Path(__file__).parent / "fixtures" / "news-regions.json").read_text("utf-8"))
EXCHANGE = json.loads((Path(__file__).parent / "fixtures" / "news-exchange-identities.json").read_text("utf-8"))


def _of(title: str, summary: str = "") -> list[str]:
    return nr.regions_for({"title": title, "summary_ru": summary})


class TestTheRegionOfAStory:
    @pytest.mark.parametrize("story", STORIES, ids=lambda s: str(s["id"]))
    def test_real_stories(self, story) -> None:
        assert nr.regions_for(story) == story["regions"]

    @pytest.mark.parametrize(("code", "names"), [
        ("an", ["в Андижане", "Andijon viloyatida", "Андижон вилояти", "Andijan region"]),
        ("nm", ["в Намангане", "Namangan viloyatida", "Наманган вилояти", "Namangan region"]),
        ("fe", ["в Фергане", "Farg‘onada", "Фарғона вилояти", "Fergana region"]),
        ("kk", ["в Нукусе", "Qoraqalpog‘istonda", "Қорақалпоғистонда", "Karakalpakstan"]),
        ("xo", ["в Хорезмской области", "Xorazmda", "Хоразм вилояти", "Khorezm region"]),
        ("na", ["в Навоийской области", "Navoiy viloyatida", "Навоий вилояти", "Navoi region"]),
        ("su", ["в Сурхандарье", "Surxondaryoda", "Сурхондарё вилояти", "Surkhandarya region"]),
        ("sa", ["в Самарканде", "Samarqandda", "Самарқандда", "Samarkand"]),
        ("tr", ["в Ташкентской области", "Toshkent viloyatida", "Тошкент вилоятида", "Tashkent region"]),
        ("si", ["в Сырдарьинской области", "Sirdaryo viloyatida", "Сирдарё вилояти", "Syrdarya region"]),
        ("ji", ["в Джизаке", "Jizzaxda", "Жиззах вилояти", "Jizzakh region"]),
        ("bu", ["в Бухаре", "Buxoroda", "Бухоро вилояти", "Bukhara"]),
        ("qa", ["в Кашкадарье", "Qashqadaryoda", "Қашқадарё вилояти", "Kashkadarya region"]),
        ("tc", ["в Ташкенте", "Toshkentda", "Тошкент шаҳрида", "Tashkent"]),
    ])
    def test_each_region_in_each_language(self, code, names) -> None:
        for name in names:
            assert _of(f"Yangi: {name} 12 MW") == [code], name

    @pytest.mark.parametrize("mark", "ʻʼ’‘`'´")
    def test_every_apostrophe_spells_fergana(self, mark) -> None:
        assert _of(f"Farg{mark}ona viloyatida zavod ishga tushdi") == ["fe"]

    @pytest.mark.parametrize(("title", "expected"), [
        ("В Ташкенте и Ташкентской области поднимут тариф", ["tr", "tc"]),
        ("Toshkent shahri va Toshkent viloyatida gaz", ["tr", "tc"]),
        ("В Ташкентской и Самаркандской областях построят заводы", ["sa", "tr"]),
        ("Завод откроют в Ташкентском районе", ["tr"]),
        ("A plant will open near Tashkent", ["tr"]),
        ("Поезд Ташкент — Самарканд станет быстрее", ["sa", "tc"]),
        ("ЕБРР профинансирует дорогу в «Новом Ташкенте»", ["tc"]),
        ("«Самарканд станет главным туристическим центром страны» — министр", ["sa"]),
        ("В Карши построят тепличный комплекс", ["qa"]),
        ("АГМК увеличил выпуск меди", ["tr"]),
        ("АО «Навоиазот» запустило новый цех", ["na"]),
    ])
    def test_city_region_and_pairs(self, title, expected) -> None:
        assert _of(title) == expected

    @pytest.mark.parametrize("title", [
        EXCHANGE[0]["title"],
        "Toshkent fond birjasida savdolar o‘sdi",
        "Tashkent Stock Exchange reports record turnover",
        "Ферганская долина получит новую дорогу",
        "Farg‘ona vodiysiga poyezd qatnaydi",
        "Уровень воды в реке Сырдарья снизился",
        "Асакабанк привлёк $50 млн",
        "Банк «Асака» выпустил облигации",
        "Asaka bank foyda oldi",
        "В столице отметят юбилей Алишера Навои",
        "Alisher Navoiy nomidagi teatr ta’mirlanadi",
        "Минцифры оцифрует архивы и архиву дадут здание",
        "Бухарест принял форум инвесторов",
        "Korrupsiyaga qarshi kurash agentligi hisobot berdi",
        "Korxona gazli isitishdan voz kechdi",
        "SURXONDARYO VAQT MChJ litsenziyadan mahrum bo‘ldi",
        "ООО Самарканд Текстиль сменило директора",
        "Газ отключат в Андижане, Намангане, Фергане и Ташкенте",
        "", "Узбекистан увеличил экспорт",
    ])
    def test_no_single_region(self, title) -> None:
        assert _of(title) == []

    @pytest.mark.parametrize(("title", "expected"), [
        ("Вдоль реки Чирчик высадят деревья", []),
        ("На берегу реки Ангрен построят дамбу", []),
        ("Chirchiq daryosi qirg‘og‘i obod qilinadi", []),
        ("Chirchiq River cleanup begins", []),
        ("Уровень рек Чирчик и Сырдарья снизился", []),
        ("Вода в реке Кашкадарья поднялась", []),
        ("В городе Чирчик открыли завод", ["tr"]),
        ("Чирчикский завод нарастил выпуск", ["tr"]),
        ("В Ташкенте очистят реку Чирчик", ["tc"]),
    ])
    def test_a_river_is_not_the_town_on_it(self, title, expected) -> None:
        assert _of(title) == expected

    @pytest.mark.parametrize(("title", "expected"), [
        ("Кредиты за пределами Ташкента выросли", []),
        ("Цены выросли везде, кроме Ташкента", []),
        ("Тариф повысят по всей стране, за исключением города Ташкента", []),
        ("Toshkentdan tashqari hududlarda savdo o‘sdi", []),
        ("Prices rose everywhere except Tashkent", []),
        ("За исключением Ташкента и Самарканда банки сократили филиалы", []),
        ("Завод за пределами Ташкента откроют в Бухаре", ["bu"]),
        # «Помимо» adds a place instead of leaving it out.
        ("Помимо Ташкента, рейсы откроют из Самарканда", ["sa", "tc"]),
        ("A plant will open outside Tashkent", ["tr"]),
    ])
    def test_a_place_left_out_is_not_the_region(self, title, expected) -> None:
        assert _of(title) == expected

    def test_a_company_in_a_list_is_not_the_region(self) -> None:
        for name in ("Navoi Azot", "Навои Азот", "Navoiyazot", "«Навоиазот»", "Fergana Azot"):
            assert _of("Что приватизируют", f"Государство продаст доли UzAuto Motors, {name} и Uzbekistan Airways.") == [], name
        assert _of("Navoi Azot нарастил экспорт") == ["na"]
        assert _of("Navoiyuran hosilni oshiradi") == ["na"]
        # The adjective is the place itself.
        assert _of("Фабрика переработала руду", "Фабрика Алмалыкского ГМК переработала 10 млн тонн.") == ["tr"]

    @pytest.mark.parametrize(("summary", "expected"), [
        ("Цены в Узбекистане выросли на 5%, а в Бухаре — на 7%.", []),
        ("O‘zbekistonda narxlar 5 foizga, Buxoroda 7 foizga oshdi.", []),
        ("Prices in Uzbekistan rose 5%, in Bukhara 7%.", []),
        # One figure, or two of different kinds, compares nothing.
        ("В Узбекистане откроют 5 заводов, один из них в Бухаре за $30 млн.", ["bu"]),
        ("В Бухаре выпуск вырос на 7%, сообщили в министерстве.", ["bu"]),
        ("Узбекистан и Wildberries построят комплекс на 67,3 га в Ташкентской области, создав 7 500 мест.", ["tr"]),
        ("В Бухаре цены выросли на 7%, в Самарканде — на 5%.", ["sa", "bu"]),
    ])
    def test_a_national_figure_set_beside_a_region_is_national(self, summary, expected) -> None:
        assert _of("Новые данные", summary) == expected

    def test_a_headline_comparison_still_names_the_region(self) -> None:
        assert _of("Цены в Узбекистане выросли на 5%, в Бухаре — на 7%") == ["bu"]

    @pytest.mark.parametrize(("title", "expected"), [
        ("Tashkent’s metro gets new trains", ["tc"]),
        ("Governors explore Fergana's potential", ["fe"]),
        ("Remont aeroporta Urgench'a zavershat", ["xo"]),
        ("V Tashkente proydet kongress", ["tc"]),
        ("V Tashkentskoy oblasti otkryli zavod", ["tr"]),
        ("V Samarkande otkryli zavod", ["sa"]),
    ])
    def test_possessive_and_transliterated_endings(self, title, expected) -> None:
        assert _of(title) == expected

    def test_the_headline_decides_and_only_then_the_first_sentence(self) -> None:
        assert _of("В Бухаре открыли завод", "Завод построил холдинг из Самарканда.") == ["bu"]
        assert _of("Открыт новый завод", "Завод в г. Самарканд построили за год. Сырьё везут из Бухары.") == ["sa"]
        assert _of("Экспорт вырос", "Экспорт вырос на 5%. Больше всего вывезли из Бухары.") == []
        assert _of("Экспорт вырос", "Экспорт вырос на 5%, больше всего вывезли из Бухары.") == []

    def test_the_snippet_is_not_read(self) -> None:
        assert nr.regions_for({"title": "Экспорт вырос", "summary_ru": None, "snippet": "Ташкент, 5 декабря"}) == []


def _story(i: int, when: datetime, **over):
    # Distinct wording: the feed merges look-alike stories.
    rng = random.Random(i)
    words = " ".join("".join(rng.choices("абвгдежзиклмнопрст", k=9)) for _ in range(5))
    return {
        "url": f"https://example.test/{i}", "source": "Spot.uz", "source_id": "spot", "lang": "ru",
        "title": f"Новость {words}", "snippet": "", "summary_ru": "", "summary_en": "", "summary_uz": "",
        "image_url": None, "published_at": when.strftime("%Y-%m-%d %H:%M:%S"), "coverage_weight": 0.6,
        "type": "market", "tone": "neutral", "tone_score": 0.0, "impact": "low", "direction": "unclear",
        "sectors": [], "relevant": 1, "relevance_score": 0.7, "reason": "", "model": "test", "tickers": [], **over}


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(catalogue_storage, "_catalog_db_path", lambda: str(tmp_path / "catalog.db"))
    now = datetime.now(timezone.utc)

    def add(count, start, *, days=0, place="", **over):
        rows = [_story(start + i, now - timedelta(days=days, minutes=i + 1), **over) for i in range(count)]
        for row in rows:
            row["title"] = f"{place} {row['title']}".strip()
        assert ns.upsert_news(rows) == count
    return add


def _feed(**kw):
    notes: dict = {}
    return ns.get_news_feed(section="general", notes=notes, include_regions=True, **kw), notes


class TestCountsAndFilter:
    def test_counts_cover_the_period_beyond_the_page_limit(self, store) -> None:
        store(380, 0)
        store(7, 1000, days=20, place="В Самарканде:")
        items, notes = _feed(limit=60)
        assert len(items) == 60
        assert notes["total"] == 387
        assert notes["regions"] == {code: 7 if code == "sa" else 0 for code in nr.REGIONS}
        found, _ = _feed(limit=200, region="sa")
        assert len(found) == 7 and all(it["regions"] == ["sa"] for it in found)

    def test_the_unfiltered_page_keeps_its_stories(self, store) -> None:
        store(380, 0)
        store(40, 1000, days=20, impact="high", place="В Бухаре:")
        plain = ns.get_news_feed(section="general")
        counted, _ = _feed()
        assert [it["id"] for it in counted] == [it["id"] for it in plain]
        assert all("regions" not in it for it in plain)

    def test_period_publisher_and_region_combine(self, store) -> None:
        store(2, 0, place="В Самарканде:")
        store(3, 100, days=20, place="В Самарканде:", source="Kun.uz", source_id="kun")
        store(4, 200, days=60, place="В Самарканде:")
        for days, expected in [(7, 2), (30, 5), (90, 9)]:
            items, notes = _feed(days=days, region="sa")
            assert len(items) == notes["regions"]["sa"] == notes["total"] == expected
        items, notes = _feed(days=30, region="sa", publishers=["Kun.uz"])
        assert len(items) == notes["regions"]["sa"] == 3
        items, notes = _feed(days=30, region="bu")
        assert items == [] and notes["regions"]["sa"] == 5

    def test_no_publisher_selected_counts_zero(self, store) -> None:
        store(2, 0, place="В Самарканде:")
        items, notes = _feed(publishers=[""], include_publishers=True)
        assert items == [] and notes["publishers"] == ["Spot.uz"]
        assert notes["total"] == 0 and notes["regions"] == dict.fromkeys(nr.REGIONS, 0)

    def test_one_story_from_two_outlets_counts_once_and_noise_does_not(self, store) -> None:
        title = "В Самарканде запустили ветропарк Universal Energy мощностью 500 МВт"
        store(1, 0, title=title)
        store(1, 1, title=title, source="Kun.uz", source_id="kun")
        store(1, 2, place="В Самарканде:", relevance_score=0.1)
        items, notes = _feed(region="sa")
        assert len(items) == notes["regions"]["sa"] == 1

    def test_a_story_with_a_long_read_still_says_so(self, store) -> None:
        store(2, 0, place="В Самарканде:")
        news_id = ns.get_news_feed()[0]["id"]
        conn = catalogue_storage.get_catalog_conn()
        conn.execute("UPDATE news SET detail_ru = ? WHERE id = ?", ("Подробный рассказ о событии в городе.", news_id))
        conn.commit()
        conn.close()
        items, _ = _feed(region="sa")
        assert {it["id"]: it["has_detail"] for it in items} == {
            it["id"]: it["has_detail"] for it in ns.get_news_feed()}
        assert sum(it["has_detail"] for it in items) == 1


class TestTheEndpoint:
    def _get(self, **kw):
        return asyncio.run(news_routes.api_news_feed(**kw))

    def test_the_default_answer_is_unchanged(self, store) -> None:
        store(3, 0, place="В Самарканде:")
        body = self._get(section="general")
        assert set(body) == {"ok", "count", "items", "disclaimer"}
        assert all("regions" not in it for it in body["items"])

    def test_counts_come_only_when_asked(self, store) -> None:
        store(3, 0, place="В Самарканде:")
        body = self._get(section="general", region="sa", include_regions=True)
        assert (body["count"], body["total"], body["regions"]["sa"]) == (3, 3, 3)

    @pytest.mark.parametrize("query", [
        {"region": "xx"}, {"region": "sa", "days": 0}, {"include_regions": True, "days": 91}])
    def test_a_bad_request_is_refused(self, store, query) -> None:
        with pytest.raises(HTTPException) as caught:
            self._get(**query)
        assert caught.value.status_code == 422
