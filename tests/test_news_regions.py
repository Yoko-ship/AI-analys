"""Which region of Uzbekistan a story is about, and how many stories each one has.

The fixture holds real stories from the served feed (Sep – Dec 2026) with the
region a reader would file them under. The hard ones are kept on purpose: a company
called «SURXONDARYO VAQT», a national egg count that names the leading regions, a
power line that ends in the Fergana Valley.
"""
from __future__ import annotations

import asyncio
from types import SimpleNamespace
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

    @pytest.mark.parametrize(("code", "names"), [
        ("na", ["В Зарафшане открыли фабрику", "Zarafshonda yangi zavod", "Зарафшон шаҳрида янги завод", "A new plant in Zarafshan"]),
        ("qa", ["В Мубареке запустили линию", "Muborakda yangi liniya", "Муборак туманида янги линия", "New line at the Mubarek gas plant"]),
        ("qa", ["В Гузаре построят кластер", "G‘uzorda klaster quriladi", "Ғузор туманида кластер", "A cluster in Guzar"]),
        ("su", ["В Денау открыли рынок", "Denovda bozor ochildi", "Денов туманида бозор", "A market in Denau"]),
    ])
    def test_the_towns_of_the_editors_dictionary(self, code, names) -> None:
        for name in names:
            assert _of(name) == [code], name

    @pytest.mark.parametrize("title", [
        "Уровень воды в реке Зарафшан снизился", "Зарафшанская долина ждёт инвесторов", "Zarafshon daryosi suvi kamaydi",
        "Bayramingiz muborak bo‘lsin", "Muborak Ramazon oyi boshlandi", "Муборак Рамазон ойи бошланди",
        "Рамазан мубарек: поздравление президента", "Иван Денов возглавил банк", "Ivan Denov appointed to the board",
        "Mahallada yangi guzar qurildi", "Новый гузар построят в каждой махалле"])
    def test_words_that_only_look_like_those_towns(self, title) -> None:
        assert _of(title) == []

    @pytest.mark.parametrize(("title", "summary", "expected"), [
        ("Венгерская MVM посетила площадку строительства АЭС", "Компания осмотрела площадку АЭС в Узбекистане.", ["ji"]),
        ("«Узатом» начал заливку бетона на площадке АЭС", "", ["ji"]),
        ("O‘zbekistonda atom elektr stansiyasi qurilishi boshlandi", "", ["ji"]),
        ("Uzbekistan pours first concrete at its nuclear power plant", "", ["ji"]),
        # A place the story names itself comes first.
        ("В Ташкенте обсудили строительство АЭС в Узбекистане", "", ["tc"]),
        ("Узбекистан поможет Казахстану построить АЭС в Казахстане", "", []),
        ("Узбекистан изучает опыт турецкой АЭС «Аккую»", "", []),
        ("Казахстан построит вторую АЭС", "Проект обсудили в Астане.", []),
        ("ТЭС в Узбекистане перевели на уголь", "", []),
        ("«Узатом» и НБР обсудили экологические стандарты", "", []),
    ])
    def test_the_nuclear_plant_stands_in_jizzakh(self, title, summary, expected) -> None:
        assert _of(title, summary) == expected

    @pytest.mark.parametrize(("title", "expected"), [
        ("Ташкентский инвестиционный форум соберёт 3 тысячи гостей", []),
        ("Итоги Ташкентского международного инвестиционного форума", []),
        ("Tashkent International Investment Forum opens in June", []),
        ("Toshkent xalqaro investitsiya forumi yakunlandi", []),
        ("Тошкент халқаро инвестиция форуми якунланди", []),
        ("Инвестиционный форум прошёл в Ташкенте", ["tc"]),
        ("В Самарканде представили проекты Ташкентского инвестиционного форума", ["sa"]),
    ])
    def test_the_investment_forum_is_a_name(self, title, expected) -> None:
        assert _of(title) == expected

    @pytest.mark.parametrize(("title", "expected"), [
        ("Производство мяса выросло на 2,1%, лидирует Ташкентская область", []),
        ("Больше всего автомобилей на душу населения — в Навоийской области", []),
        ("Navoi Region leads in services growth", []),
        ("Sanoat o‘sishi bo‘yicha Jizzax viloyati yetakchi", []),
        ("Лидеры стран встретились в Самарканде", ["sa"]),
        ("Лидер рынка стройматериалов построит завод в Бухаре", ["bu"]),
        ("В Самарканде открыли крупнейший ветропарк", ["sa"]),
        ("Промышленность Бухарской области выросла на 8%", ["bu"]),
    ])
    def test_a_ranking_of_regions_is_national_statistics(self, title, expected) -> None:
        # Nor is the leader picked up from the summary of the same ranking.
        assert _of(title, "В Андижане показатель вырос.") == expected

    def test_what_the_text_can_confirm_is_wider_than_what_it_is_about(self) -> None:
        item = {"title": "Производство выросло, лидирует Ташкентская область", "summary_ru": "Среди участников — «Навоийазот».",
                "summary_en": "Plants in Bukhara took part.", "snippet": "САМАРКАНД, 5 декабря. Узатом рассказал об АЭС."}
        assert nr.regions_named(item) == {"tr", "na", "bu", "sa", "ji"}
        assert nr.regions_named({"title": "Экспорт вырос"}) == set()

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

    def test_every_story_of_the_period_can_be_asked_for(self, store) -> None:
        store(380, 0)
        store(7, 1000, days=20, place="В Самарканде:")
        items, notes = _feed(limit=2000)
        assert len(items) == len({it["id"] for it in items}) == notes["total"] == 387
        # Without the period's counts the feed is read row by row, and stays bounded.
        assert len(ns.get_news_feed(section="general", limit=2000)) == 200

    def test_each_publisher_comes_with_its_number_of_stories(self, store) -> None:
        store(5, 0)
        store(3, 100, source="Kun.uz", source_id="kun")
        store(2, 200, days=60, source="Kun.uz", source_id="kun")
        _, notes = _feed(publishers=["Spot.uz"], include_publishers=True)
        assert notes["publisher_counts"] == {"Spot.uz": 5, "Kun.uz": 3}

    def test_every_collected_source_is_named_whatever_the_period(self, store) -> None:
        """2026-12-31: the week's list had 8 sources and read as if the others had been removed."""
        store(5, 0)
        store(3, 100, days=20, source="Kun.uz", source_id="kun")
        registry = json.loads((Path(ns.__file__).parent / "news_sources.json").read_text("utf-8"))["sources"]
        expected = {s["name"] for s in registry if s["enabled"] and not s.get("hidden") and not s.get("paywall")
                    and s["id"] not in {"openinfo_facts", "uzse"}}
        assert {"Spot.uz", "Kun.uz", "Fitch Ratings", "Central Bank of Uzbekistan"} <= expected
        for days, counts in [(7, {"Spot.uz": 5}), (30, {"Spot.uz": 5, "Kun.uz": 3}), (90, {"Spot.uz": 5, "Kun.uz": 3})]:
            for query in ({}, {"region": "sa"}, {"publishers": ["Spot.uz"]}, {"publishers": []}):
                _, notes = _feed(days=days, include_publishers=True, **query)
                assert set(notes["sources"]) == expected and len(notes["sources"]) == len(expected)
                # What has stories is still said apart.
                assert notes["publisher_counts"] == counts and notes["publishers"] == sorted(counts)
        assert "sources" not in _feed()[1]

    def test_the_answer_names_the_sources_only_when_publishers_are_asked_for(self, store) -> None:
        store(1, 0)
        answer = lambda **asked: json.loads(asyncio.run(news_routes.api_news_feed(SimpleNamespace(headers={}), section="general", **asked)).body)
        assert "Fitch Ratings" in answer(include_publishers=True)["sources"]
        assert "sources" not in answer()

    def test_the_newest_story_is_that_of_the_whole_feed_whatever_narrows_it(self, store) -> None:
        store(2, 0, days=1, source="Kun.uz", source_id="kun")
        store(2, 100, days=9, place="В Самарканде:")
        every = _feed(include_publishers=True)
        latest = max(str(it["published_at"]) for it in every[0]).replace(" ", "T")
        assert every[1]["newest"] == latest
        for query in ({"region": "sa"}, {"publishers": ["Spot.uz"]}, {"publishers": []}):
            items, notes = _feed(include_publishers=True, **query)
            assert notes["newest"] == latest
            assert all(str(it["published_at"]).replace(" ", "T") < latest for it in items)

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


class TestThePeriodAndItsDetails:
    @pytest.mark.parametrize("now, days, start, end", [
        (datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc), 30, "2026-11-16", "2026-12-15"),
        (datetime(2026, 12, 15, 18, 59, tzinfo=timezone.utc), 7, "2026-12-09", "2026-12-15"),
        # Tashkent is already on the next day.
        (datetime(2026, 12, 15, 19, 0, tzinfo=timezone.utc), 7, "2026-12-10", "2026-12-16"),
        (datetime(2026, 12, 31, 23, 59, tzinfo=timezone.utc), 1, "2027-01-01", "2027-01-01")])
    def test_a_period_is_whole_days_in_tashkent(self, now, days, start, end) -> None:
        assert ns.region_period(days, now) == {"start": start, "end": end}

    def test_the_first_day_counts_in_full_and_the_day_before_does_not(self, store) -> None:
        start = datetime.fromisoformat(ns.region_period(7)["start"])
        ns.upsert_news([
            _story(1, start, title="В Самарканде открыли завод стекла"),
            _story(2, start - timedelta(seconds=1), title="В Бухаре начали ремонт аэропорта")])
        _, notes = _feed(days=7)
        assert notes["period"] == ns.region_period(7)
        assert (notes["total"], notes["regions"]["sa"], notes["regions"]["bu"]) == (1, 1, 0)

    def test_a_story_without_a_date_counts_from_the_day_we_found_it(self, store) -> None:
        store(1, 0, place="В Самарканде:", published_at=None)
        conn = catalogue_storage.get_catalog_conn()
        conn.execute("UPDATE news SET collected_at = datetime('now', '-40 days')")
        conn.commit()
        conn.close()
        assert _feed(days=30)[1]["total"] == 0
        assert _feed(days=90)[1]["regions"]["sa"] == 1

    @pytest.mark.parametrize("source", ["napp", "openinfo_facts"])
    def test_a_regulator_or_a_filing_is_listed_but_has_no_region(self, store, source) -> None:
        store(1, 0, place="В Самарканде:", source_id=source)
        notes: dict = {}
        items = ns.get_news_feed(include_regions=True, notes=notes)
        assert [it["regions"] for it in items] == [[]]
        assert notes["total"] == 1 and not any(notes["regions"].values())

    def test_a_presidential_story_is_on_the_map_where_it_happens(self, store) -> None:
        store(1, 0, place="В Самарканде:", source_id="president", type="regulatory")
        notes: dict = {}
        items = ns.get_news_feed(include_regions=True, notes=notes)
        assert [it["regions"] for it in items] == [["sa"]]
        assert notes["regions"]["sa"] == 1

    def test_each_region_names_its_latest_story_whatever_the_page_shows(self, store) -> None:
        store(1, 0, days=3, title="В Самарканде открыли завод стекла", impact="high")
        store(1, 1, days=1, title="Самаркандский аэропорт принял новый рейс")
        for query in ({"limit": 1}, {"region": "bu"}, {"region": "sa", "limit": 1}):
            _, notes = _feed(**query)
            assert list(notes["latest"]) == ["sa"]
            assert notes["latest"]["sa"]["title"] == "Самаркандский аэропорт принял новый рейс"
            assert set(notes["latest"]["sa"]) == {
                "id", "title", "title_ru", "title_en", "title_uz", "lang", "translatable", "published_at"}

    def test_a_chosen_region_lists_its_most_mentioned_tickers(self, store) -> None:
        names = ["HMKB", "SQBN", "UZTL", "URTS", "IPTB", "KVTS", "UZMK"]
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(ns, "_validated_tickers", lambda it: it["tickers"])
            store(1, 0, place="В Самарканде:", tickers=names)
            store(2, 10, place="В Самарканде:", tickers=["UZTL", "SQBN"])
            store(1, 20, place="В Самарканде:", tickers=["UZTL"])
            store(3, 30, place="В Бухаре:", tickers=["HMKB"])
        _, notes = _feed(region="sa", limit=1)
        assert notes["tickers"][:2] == [{"ticker": "UZTL", "count": 4}, {"ticker": "SQBN", "count": 3}]
        assert len(notes["tickers"]) == 6
        # The whole country has its own.
        assert _feed()[1]["tickers"][:2] == [{"ticker": "HMKB", "count": 4}, {"ticker": "UZTL", "count": 4}]

    def test_the_header_counts_placed_stories_and_tones_of_the_whole_country(self, store) -> None:
        store(3, 0, tone="positive")
        store(2, 100, tone="negative", place="В Самарканде и Бухаре:")
        for query in ({}, {"region": "sa"}, {"limit": 1}):
            _, notes = _feed(**query)
            assert (notes["total"], notes["placed"]) == (5, 2)
            assert notes["tones"] == {"positive": 3, "negative": 2}


class TestTheEndpoint:
    def _get(self, **kw):
        return json.loads(asyncio.run(news_routes.api_news_feed(SimpleNamespace(headers={}), **kw)).body)

    def test_the_default_answer_is_unchanged(self, store) -> None:
        store(3, 0, place="В Самарканде:")
        body = self._get(section="general")
        assert set(body) == {"ok", "count", "items", "disclaimer"}
        assert all("regions" not in it for it in body["items"])

    def test_counts_come_only_when_asked(self, store) -> None:
        store(3, 0, place="В Самарканде:")
        body = self._get(section="general", region="sa", include_regions=True)
        assert (body["count"], body["total"], body["regions"]["sa"]) == (3, 3, 3)
        assert body["period"] == ns.region_period(30)
        assert list(body["latest"]) == ["sa"] and body["tickers"] == []

    def test_an_answer_without_stories_has_the_same_shape(self, store) -> None:
        body = self._get(section="general", region="sa", include_regions=True, publisher=[""])
        assert (body["total"], body["latest"], body["tickers"]) == (0, {}, [])
        assert body["period"] == ns.region_period(30)

    @pytest.mark.parametrize("query", [
        {"region": "xx"}, {"region": "sa", "days": 0}, {"include_regions": True, "days": 91}])
    def test_a_bad_request_is_refused(self, store, query) -> None:
        with pytest.raises(HTTPException) as caught:
            self._get(**query)
        assert caught.value.status_code == 422


class TestTheSourcesThePageNames:
    @pytest.fixture
    def registry(self, tmp_path, monkeypatch):
        def use(text):
            path = tmp_path / "sources.json"
            path.write_text(text, "utf-8")
            monkeypatch.setattr(ns, "_ORIGINS_FILE", str(path))
            for kept in ("_hidden_ids", "_disclosure_ids", "_collected"):
                monkeypatch.setattr(ns, kept, None)
        return use

    def test_only_sources_that_can_bring_a_story_are_named(self, registry) -> None:
        source = lambda name, **over: {"id": name.lower(), "name": name, "type": "rss", "enabled": True, **over}
        registry(json.dumps({"sources": [
            source("Wire"), source("agency", type="sitemap"), source("Off", enabled=False), source("Dropped", hidden=True),
            source("Paid", paywall=True), source("Unread", type="html"), source("Channel", type="telegram"),
            source("Filings", type="openinfo"), source("Twin"), source("Twin", id="twin2")]}))
        assert ns.collected_publishers("general") == ["agency", "Twin", "Wire"]
        assert ns.collected_publishers("corporate") == ["Filings"]
        assert ns.collected_publishers() == ["agency", "Filings", "Twin", "Wire"]

    def test_an_unreadable_registry_names_nothing(self, registry) -> None:
        for broken in ("{", '{"sources": [{"id": "x"}]}'):
            registry(broken)
            assert ns.collected_publishers("general") == []

    def test_a_source_counts_as_unread_exactly_when_the_collector_has_no_reader_for_it(self) -> None:
        from collectors.news import runner
        registry = json.loads((Path(ns.__file__).parent / "news_sources.json").read_text("utf-8"))["sources"]
        for kind in {*runner._FETCHERS, *(s["type"] for s in registry)}:
            unread = runner._FETCHERS.get(kind, runner.fetch_pending) is runner.fetch_pending
            assert (kind in ns._UNREAD_TYPES) is unread, kind
