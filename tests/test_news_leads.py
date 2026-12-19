"""A story that arrives as a bare headline is judged on the opening of its article.

president.uz lists headlines only. Judged on those, a visit that brought a $500 million trade
target was summarised as "no amounts were given" (lists/view/9891, 2026-12-17), and a meeting
with Meta was tagged with Uzbektelecom's shares (lists/view/9965), which the article never names.
"""
from __future__ import annotations

import pytest

import collectors.news.enrichment as enrichment
import collectors.news.runner as runner
import news_classifier
from news_classifier import NewsClassification

URL = "https://president.uz/ru/lists/view/9891"
ARTICLE = "Стороны намерены довести товарооборот до 500 миллионов долларов. " * 100
SOURCES = {"president": {"id": "president", "name": "President.uz", "type": "html_list", "crawl_delay_s": 5},
           "moodys": {"id": "moodys", "type": "sitemap", "article_body": False}}


def _item(**kw):
    return {"source_id": "president", "url": URL, "title": "Сотрудничество будет расширено", "snippet": "", **kw}


@pytest.fixture()
def pages(monkeypatch):
    opened, waits = [], []

    def read(_session, url, **_kw):
        opened.append(url)
        return "" if "broken" in url else ARTICLE
    monkeypatch.setattr(enrichment.collectors_news_articles, "_article_text", read)
    monkeypatch.setattr(enrichment.time, "sleep", waits.append)
    monkeypatch.setattr(enrichment.time, "monotonic", lambda: 0.0)
    return opened, waits


def test_only_headlines_with_a_readable_article_are_opened(pages):
    opened, waits = pages
    leads = enrichment.read_leads([
        _item(), _item(url=URL + "1", snippet="Тизер издания"), _item(url="https://moodys.test/1", source_id="moodys"),
        _item(url="https://president.uz/broken")], SOURCES)
    assert opened == [URL, "https://president.uz/broken"]
    assert waits == [5]
    assert list(leads) == [URL]
    assert ARTICLE.startswith(leads[URL]) and 1000 < len(leads[URL]) <= enrichment._LEAD_CHARS


def test_the_number_of_pages_opened_is_capped(pages):
    enrichment.read_leads([_item(url=f"{URL}{i}") for i in range(9)], SOURCES, max_fetch=2)
    assert len(pages[0]) == 2


def test_the_lead_pass_keeps_its_own_cap_when_the_detail_ceiling_rises(pages):
    """The long-read ceiling covers a whole feed; opening pages at classification does not."""
    enrichment.read_leads([_item(url=f"{URL}{i}") for i in range(60)], SOURCES)
    assert len(pages[0]) == enrichment._LEAD_CAP == 40


def test_the_classifier_reads_the_opening_and_nothing_stored_carries_it(pages, monkeypatch):
    seen = []

    def classify(items, _universe, usage=None):
        seen.extend(news_classifier._format_item(it) for it in items)
        return [NewsClassification(relevant=True, relevance_score=0.6, summary_ru="Цель — 500 млн долларов.")
                for _ in items]
    stored = []
    monkeypatch.setattr(runner.collectors_news_sources, "load_sources", lambda only=None: [SOURCES["president"]])
    monkeypatch.setitem(runner._FETCHERS, "html_list", lambda _src, _limit: [_item()])
    monkeypatch.setattr(runner.collectors_news_issuers, "build_universe", dict)
    monkeypatch.setattr(runner.news_store, "existing_urls", lambda _urls: set())
    monkeypatch.setattr(runner.news_store, "upsert_news", lambda records: stored.extend(records) or len(records))
    monkeypatch.setattr(runner, "prefilter_reject", lambda *_a: None)
    monkeypatch.setattr(runner, "screen_items", lambda items, usage=None: [(True, 0.6)] * len(items))
    monkeypatch.setattr(runner, "classify_items", classify)
    monkeypatch.setattr(runner, "classify_filings", lambda items, usage=None: [])
    runner.run(push=False)
    assert "500 миллионов" in seen[0]
    assert len(stored) == 1 and "500 миллионов" not in str(stored)


def test_the_publishers_own_teaser_is_preferred():
    text = news_classifier._format_item(_item(snippet="Тизер издания", lead=ARTICLE))
    assert "Тизер издания" in text and "500 миллионов" not in text


def test_the_prompt_forbids_guessing_from_a_headline():
    rules = " ".join(news_classifier._SYSTEM.split())
    assert "Never say that details are missing" in rules
    assert "named in the text" in rules
    # lists/view/9898: zones were approved, a technopark only considered; we wrote "approved" of both.
    assert "approved, signed, planned, proposed or only discussed" in rules
