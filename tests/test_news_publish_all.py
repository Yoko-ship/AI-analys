"""A source with ``publish_all`` puts every story on the news page and nowhere else.

akm.ru (customer, 2026-12-22: «all news») writes about Russia, so by the rules for our market
nearly all of it would be dropped at the prefilter, the triage gate, the classifier's verdict
or the noise floor. Its stories have to get past all four without taking the places where the
site speaks only of our market: the landing page, the sitemap, the Telegram drafts.
"""
from __future__ import annotations

import json
import types
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

import catalogue.storage as catalogue_storage
import collectors.news.runner as runner
import collectors.news.sources as sources
import news_store as ns
from news_classifier import NewsClassification

REGISTRY = {s["id"]: s for s in json.loads(
    (Path(__file__).parents[1] / "news_sources.json").read_text(encoding="utf-8"))["sources"]}
AKM = REGISTRY["akm"]


def _block(slug: str, title: str, when: str, teaser: str) -> str:
    return f"""<div class="col-12"><div class="b-section-item b-section-item--bighalf b-section-item--biggest" id="bx_1_{slug}">
      <!-- <a href="/commented-out/"><img src="x.png"></a> -->
      <div class="b-section-item__body"><div class="b-section-item__meta">
        <div class="b-meta-item"><!-- <span class="fa fa-user"></span> --> AK&M<!-- --></div>
        <div class="b-meta-item"><span class="fa fa-clock-o"></span> <span>
             {when}<!-- --></span></div></div>
      <h3 class="b-section-item__title"><a href="/news/{slug}/" title="{title}">{title}</a></h3>
      <div class="b-section-item__desc"> {teaser} </div></div></div></div>"""


# The page also repeats the day's main stories in a side block, in other markup.
SIDE = """<div class="b-section-item b-section-item--wide"><span class="fa fa-clock-o"></span> <span>21 Декабря 2026 11:00</span>
  <h3 class="b-section-item__title"><a href="/news/side/">Повтор из боковой колонки</a></h3></div>"""


def test_the_listing_gives_headline_date_and_link(monkeypatch):
    page = _block("mtu", "Немецкая MTU планирует выкуп Melrose", "22 декабря 2026 09:46", "Стоимость — $30 млрд.") + SIDE

    def get(url, **_k):
        assert url == "https://www.akm.ru/news/"
        return types.SimpleNamespace(text=page, raise_for_status=lambda: None)
    monkeypatch.setattr(sources.requests, "get", get)
    assert AKM in sources.load_sources()
    found = runner._FETCHERS[AKM["type"]](AKM, 100)
    assert [(x["url"], x["title"], x["published_at"], x["image_url"], x["snippet"]) for x in found] == [
        # Without the closing slash the site answers 404.
        ("https://www.akm.ru/news/mtu/", "Немецкая MTU планирует выкуп Melrose", "2026-12-22", None, "Стоимость — $30 млрд.")]


def _items(count: int = 1, **over):
    return [{"url": f"https://www.akm.ru/news/{i}", "raw_url": f"https://www.akm.ru/news/{i}/",
             "title": "Чемпионат по футболу", "snippet": "Тизер издания", "published_at": None,
             "image_url": None, "lang": "ru", **over} for i in range(count)]


@pytest.fixture
def collect(monkeypatch):
    """Run the collector over given items with a given verdict; returns the stored records."""
    def go(source, items, verdict, **kw):
        stored, asked = [], []
        monkeypatch.setattr(runner.collectors_news_sources, "load_sources", lambda only=None: [source])
        monkeypatch.setitem(runner._FETCHERS, source["type"], lambda _src, cap: asked.append(cap) or items[:cap])
        monkeypatch.setattr(runner.collectors_news_issuers, "build_universe", dict)
        monkeypatch.setattr(runner.news_store, "existing_urls", lambda _urls: set())
        monkeypatch.setattr(runner.news_store, "upsert_news", lambda records: stored.extend(records) or len(records))
        monkeypatch.setattr(runner, "screen_items", lambda rows, usage=None: [(False, 0.0)] * len(rows))
        monkeypatch.setattr(runner, "classify_items", lambda rows, _u, usage=None: [verdict] * len(rows))
        monkeypatch.setattr(runner, "classify_filings", lambda rows, usage=None: [])
        monkeypatch.setattr(runner.collectors_news_images, "enrich_images", lambda *_a: None)
        monkeypatch.setattr(runner.collectors_news_images, "upgrade_images", lambda *_a: None)
        runner.run(push=False, **kw)
        return stored, asked[0]
    return go


def test_a_story_off_our_market_is_kept_and_marked(collect):
    verdict = NewsClassification(relevant=False, relevance_score=0.2, type="regulatory", tone="negative", tone_score=-0.6,
                                 impact="high", direction="down", tickers=["HMKB"], topic="politics", summary_ru="Наш пересказ.")
    (record,), _ = collect(AKM, _items(), verdict)
    assert record["relevant"] is True and record["relevance_score"] == 0
    # Nothing is claimed about our issuers, and «regulatory» is kept for the regulators' own sites.
    assert (record["type"], record["tone"], record["tone_score"], record["impact"], record["direction"], record["tickers"]) == (
        "market", "neutral", 0.0, "none", "unclear", [])
    assert record["topic"] == "politics" and record["summary_ru"] == "Наш пересказ."
    # The publisher forbids redistribution: its own teaser is not stored.
    assert record["snippet"] == ""


def test_a_story_about_our_market_keeps_its_verdict(collect):
    verdict = NewsClassification(relevant=True, relevance_score=0.1, type="regulatory", tone="positive", tone_score=0.5, impact="medium")
    (record,), _ = collect(AKM, _items(), verdict)
    assert (record["type"], record["tone"], record["impact"]) == ("market", "positive", "medium")
    assert record["relevance_score"] >= ns._MIN_RELEVANCE


def test_an_ordinary_source_still_faces_every_gate(collect):
    verdict = NewsClassification(relevant=True, relevance_score=0.9)
    assert collect(REGISTRY["spot"], _items(), verdict)[0] == []  # the prefilter drops football
    (record,), _ = collect(REGISTRY["spot"], _items(title="Банк увеличил прибыль"), verdict)
    assert record["relevant"] is False and record["snippet"] == "Тизер издания"


def test_a_busy_day_fits_under_the_sources_own_cap(collect):
    verdict = NewsClassification(relevant=False)
    # 66 stories on 21 December, one run a day: the default of 40 a source would lose a third.
    stored, cap = collect(AKM, _items(66), verdict)
    assert len(stored) == 66 and cap == 100
    assert collect(REGISTRY["spot"], [], verdict)[1] == 40
    assert collect(AKM, _items(66), verdict, limit=5)[1] == 5  # a hand-run limit still holds


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(catalogue_storage, "_catalog_db_path", lambda: str(tmp_path / "catalog.db"))
    now = datetime.now(timezone.utc)
    words = ["альфа", "бета", "гамма", "дельта", "омега", "сигма", "каппа", "лямбда"]

    def row(source_id, i, **over):
        mark = " ".join(f"{source_id}{w}{i}" for w in words)
        return {"url": f"https://{source_id}.test/{i}", "source": REGISTRY[source_id]["name"], "source_id": source_id, "lang": "ru",
                "title": mark, "snippet": "", "summary_ru": mark, "published_at": (now - timedelta(minutes=i)).strftime("%Y-%m-%d %H:%M:%S"),
                "coverage_weight": 0.5, "type": "market", "tone": "neutral", "tone_score": 0.0, "impact": "low", "direction": "unclear",
                "sectors": [], "relevant": 1, "relevance_score": 0.7, "model": "test", "tickers": [], **over}
    off = {"relevance_score": 0, "impact": "none"}
    ns.upsert_news([row("akm", i, **off) for i in range(120)] + [row("akm", 500)]
                   + [row("spot", i) for i in range(200, 210)]
                   + [row("spot", 300, relevance_score=0)])  # an ordinary source's noise stays out


def _ids(items):
    return [(it["source_id"], int(it["url"].rsplit("/", 1)[1])) for it in items]


def test_the_news_page_lists_every_story_with_our_market_first(store):
    notes: dict = {}
    page = ns.get_news_feed(section="general", limit=2000, include_regions=True, include_publishers=True, notes=notes)
    assert len(page) == notes["total"] == 131
    assert notes["publisher_counts"] == {AKM["name"]: 121, "Spot.uz": 10}
    assert set(_ids(page)[:11]) == {("spot", i) for i in range(200, 210)} | {("akm", 500)}


def test_its_templated_stories_are_not_taken_for_one(store):
    # 2026-12-22: the dollar and the euro were merged into the yuan and left the page.
    day = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    rates = [("юаня", "12,3718", "12,3702"), ("евро", "89,0695", "89,3788"), ("доллара США", "83,2114", "83,4458")]
    ns.upsert_news([{"url": f"https://akm.test/rate{i}", "source": AKM["name"], "source_id": "akm", "lang": "ru", "published_at": day,
                     "title": f"ЦБ РФ установил официальный курс {name} на сегодня, 22 декабря, в {now} руб.",
                     "summary_ru": f"ЦБ РФ установил курс {name} на 22 декабря в {now} руб. против {was} руб. на 19 декабря.",
                     "type": "market", "relevant": 1, "relevance_score": 0, "tickers": []} for i, (name, now, was) in enumerate(rates)])
    page = ns.get_news_feed(limit=2000, days=30, include_regions=True)
    assert sum("официальный курс" in it["title"] for it in page) == 3


def test_they_leave_the_page_after_a_week(store):
    old = (datetime.now(timezone.utc) - timedelta(days=12)).strftime("%Y-%m-%d")
    for i, source, score in ((900, "akm", 0), (901, "akm", 0.6), (902, "spot", 0.6)):
        ns.upsert_news([{"url": f"https://{source}.test/{i}", "source": REGISTRY[source]["name"], "source_id": source, "lang": "ru",
                         "title": f"слово{i} дело{i} город{i}", "published_at": old, "type": "market", "relevant": 1,
                         "relevance_score": score, "tickers": []}])
    notes: dict = {}
    page = _ids(ns.get_news_feed(limit=2000, days=30, include_regions=True, include_publishers=True, notes=notes))
    assert ("akm", 900) not in page and {("akm", 901), ("spot", 902)} <= set(page)
    assert len(page) == notes["total"] == sum(notes["publisher_counts"].values())


@pytest.mark.parametrize("ask", [
    {"limit": 8, "days": 60, "order": "recent"},                          # landing, search engines
    {"limit": 200, "days": 180, "order": "recent", "section": "general"},  # sitemap
    {"limit": 100, "days": 7, "order": "recent"},                         # Telegram drafts
    {"limit": 3, "days": 30, "category": "economy"},                      # the currency page
    {"limit": 60, "days": 30},                                            # site search
])
def test_other_pages_show_only_our_market(store, ask):
    found = _ids(ns.get_news_feed(**ask))
    assert found and not [x for x in found if x[0] == "akm" and x[1] != 500]


def test_neither_related_stories_nor_long_reads_are_spent_on_them(store):
    spot = next(it for it in ns.get_news_feed(limit=60, days=30) if it["source_id"] == "spot")
    related = _ids(ns.get_related_news(spot["id"], limit=20))
    assert related and not [x for x in related if x[0] == "akm" and x[1] != 500]
    # Nothing of ours is «related» to a Moscow flight merely by being market news too.
    page = ns.get_news_feed(limit=2000, days=30, include_regions=True)
    assert ns.get_related_news(next(it["id"] for it in page if it["url"] == "https://akm.test/1")) == []
    waiting = [r["url"] for r in ns.rows_without_detail(limit=200)]
    assert "https://akm.test/500" in waiting and "https://akm.test/1" not in waiting


def test_only_a_source_that_asks_for_it_is_published_whole():
    assert ns.publish_all_source_ids() == {"akm"}
