"""Whole-site feeds and archive sitemaps give the reader only current news about our market."""
from __future__ import annotations

import json
import re
import types
from pathlib import Path

import feedparser
import pytest

import collectors.news.runner as runner
import collectors.news.sources as sources

REGISTRY = {s["id"]: s for s in json.loads(
    (Path(__file__).parents[1] / "news_sources.json").read_text(encoding="utf-8"))["sources"]}


def _feed(*entries: str) -> str:
    return f'<?xml version="1.0"?><rss version="2.0"><channel>{"".join(entries)}</channel></rss>'


def _entry(title: str, link: str, date: str = "Mon, 14 Dec 2026 10:00:00 GMT", summary: str = "", tag: str = "") -> str:
    return (f"<item><title>{title}</title><link>{link}</link><pubDate>{date}</pubDate>"
            f"<description>{summary}</description>{f'<category>{tag}</category>' if tag else ''}</item>")


@pytest.fixture()
def feed(monkeypatch):
    parse = feedparser.parse

    def serve(xml: str):
        monkeypatch.setattr(feedparser, "parse", lambda *a, **k: parse(xml))
    return serve


def test_our_story_is_found_below_the_cap(feed):
    others = [_entry(f"Zambia story {i}", f"https://x.test/{i}") for i in range(30)]
    feed(_feed(*others, _entry("Bank raises capital", "https://x.test/uz", summary="The Uzbek lender said")))
    found = sources.fetch_rss({"id": "x", "url": "u", "item_filter": "uzbek"}, 5)
    assert [x["url"] for x in found] == ["https://x.test/uz"]
    assert len(sources.fetch_rss({"id": "x", "url": "u"}, 5)) == 5


def test_a_tag_filter_reads_the_tags_only(feed):
    feed(_feed(_entry("Uzbek free content", "https://x.test/1", tag="News"),
               _entry("Uzbek bank", "https://x.test/2", tag="Free content"),
               _entry("Zambian bank", "https://x.test/3", tag="Free content")))
    found = sources.fetch_rss({**REGISTRY["euromoney"], "url": "u"}, 10)
    assert [x["url"] for x in found] == ["https://x.test/2"]


@pytest.mark.parametrize("raw, expected", [
    ("Dec 4, 2026", "2026-12-04"), ("December 14, 2026", "2026-12-14"), ("14 Dec 2026", "2026-12-14T00:00:00"),
    ("Mon, 14 Dec 2026 10:00:00 GMT", "2026-12-14T10:00:00"), ("soon", None), ("", None),
])
def test_feed_dates_are_read_in_the_formats_publishers_use(feed, raw, expected):
    feed(_feed(_entry("Uzbekistan", "https://x.test/1", date=raw)))
    assert sources.fetch_rss({"id": "x", "url": "u"}, 5)[0]["published_at"] == expected


NEWS = "https://www.ebrd.com/home/news-and-events/news"


@pytest.fixture()
def ebrd(monkeypatch):
    opened = []
    entries = [
        (f"{NEWS}/2026/ebrd-lends-us--25-million-to-tashkent-pipe-plant.html", "2026-12-10T07:01:15.149Z"),
        (f"{NEWS}/2026/ebrd-supports-uzbek-railways.html", "2026-12-12T07:00:00Z"),
        (f"{NEWS}/2026/ebrd-president-to-visit-uzbekistan.html", "2026-06-15T09:52:27Z"),
        (f"{NEWS}/2019/ebrd-returns-to-uzbekistan.html", "2026-12-14T09:00:00Z"),
        (f"{NEWS}/2018/ebrd-opens-tashkent-office.html", None),
        (f"{NEWS}/2026/ebrd-lends-to-poland.html", "2026-12-14T09:00:00Z"),
    ]
    xml = "<urlset>" + "".join(f"<url><loc>{u}</loc>{f'<lastmod>{d}</lastmod>' if d else ''}</url>" for u, d in entries) + "</urlset>"
    monkeypatch.setattr(sources.requests, "get", lambda *a, **k: types.SimpleNamespace(text=xml, raise_for_status=lambda: None))
    monkeypatch.setattr(sources.time, "sleep", lambda _s: None)
    monkeypatch.setattr(sources, "_is_recent", lambda date, _age: str(date) >= "2026-11-15")
    pages = {"pipe-plant": b'<meta property="og:title" content="EBRD lends US$ 25 million to Uzbekistan&#39;s pipe plant"/>'
                           b"<meta content='Funds \"modernise\" production' property='og:description'></head>"}

    def fetch(_session, url, **_k):
        opened.append(url)
        body = next((b for key, b in pages.items() if key in url), None)
        return types.SimpleNamespace(status_code=200 if body else 503, content=body or b"")
    monkeypatch.setattr(sources.public_fetch, "fetch", fetch)
    return opened


def test_an_archive_sitemap_yields_only_releases_dated_in_their_own_year(ebrd):
    found = sources.fetch_sitemap(REGISTRY["ebrd"], 10)
    assert [(x["published_at"], x["title"]) for x in found] == [
        # An unreadable page still leaves the headline from the address.
        ("2026-12-12", "EBRD Supports Uzbek Railways"),
        ("2026-12-10", "EBRD lends US$ 25 million to Uzbekistan's pipe plant")]
    assert found[1]["snippet"] == 'Funds "modernise" production'
    assert len(ebrd) == 2  # neither old, foreign nor undated releases are opened


def test_every_filtered_source_can_be_read():
    for source in REGISTRY.values():
        for key in ("item_filter", "tag_filter", "url_filter", "title_filter", "skip_triage_filter", "url_year"):
            if source.get(key):
                re.compile(source[key])
        if source.get("item_filter") or source.get("tag_filter"):
            assert source["type"] == "rss", source["id"]
        if source.get("enabled"):
            assert source["type"] in runner._FETCHERS, source["id"]


def test_sources_that_refuse_automated_readers_are_not_collected():
    assert "oecd" not in {s["id"] for s in sources.load_sources()}
