"""A rating action must not be lost at the cheapest gate, or arrive without its capitals.

The first live run with Fitch enabled (2026-07-29) fetched 0 items — correctly, its research
sitemap held no Uzbek issuer that morning — and the same run showed what would happen when
one arrived. Fitch publishes a rating action under a bare, lower-cased entity slug
(``…/jsc-uzbek-metallurgical-plant-29-07-2026``), and nothing else: no snippet, no lastmod
worth trusting, no article page that opens.

Two consequences, both pinned here.

Relevance for these sources is settled *before* any model sees them — the ``url_filter``
kept the URL precisely because it names one of our issuers, which is what makes the source
authoritative in ``news_store._AUTHORITATIVE_SOURCES``. Asking the triage gate "could this
plausibly matter?" about the string 'jsc uzbek metallurgical plant' can only lose, and a
triage rejection **is stored**, so one wrong verdict buries the action permanently. Hence
``skip_triage``.

And a headline read out of a lower-cased slug would sit in the feed among properly cased
ones looking broken. Hence ``title_case``, which is opt-in: Moody's slugs carry their own
capitals and rewriting them could only do damage.
"""
from __future__ import annotations

import json
from pathlib import Path

import pytest

import news_collector as nc
import collectors.news.runner as collectors_news_runner
import collectors.news.settings as collectors_news_settings
import collectors.news.sources as collectors_news_sources


REGISTRY = json.loads((Path(nc.__file__).resolve().parent / "news_sources.json")
                      .read_text(encoding="utf-8"))["sources"]


def _source(source_id: str) -> dict:
    return next(s for s in REGISTRY if s["id"] == source_id)


def test_scheduled_imf_source_collects_dated_articles_from_the_news_listing(monkeypatch):
    source = _source("imf")
    assert source in collectors_news_sources.load_sources()
    assert source["origin"] == "international"
    article = "/en/news/articles/2026/10/01/pr26315-imf-executive-board-concludes-the-2026-comprehensive-surveillance-review"
    feature = "/en/news/articles/2026/08/19/cf-nepal-stabilizes-its-economy-and-sets-its-sights-higher"
    headline = "IMF Executive Board Concludes the 2026 Comprehensive Surveillance Review"
    class Listing:
        text = f"""
            <a href="/en/news">All News</a>
            <a href="https://www.imf.org{article}?utm_source=rss">October 2, 2026{headline}</a>
            <a href="{article}">{headline}</a>
            <a href="{feature}">Nepal Stabilizes Its Economy</a>
            """

        def raise_for_status(self):
            pass

    def get(url, **kwargs):
        assert url == "https://www.imf.org/en/news"
        return Listing()

    monkeypatch.setattr(nc.requests, "get", get)
    items = collectors_news_runner._FETCHERS[source["type"]](source, 2)
    assert [(item["url"], item["title"], item["published_at"], item["lang"]) for item in items] == [
        ("https://www.imf.org" + article, headline, "2026-10-02", "en"),
        ("https://www.imf.org" + feature, "Nepal Stabilizes Its Economy", "2026-08-19", "en"),
    ]


class TestSlugTitlesGetTheirCapitalsBack:
    @pytest.mark.parametrize("slug_title, expected", [
        # The one Fitch actually published on 2026-07-29 — 'jsc' is an acronym, not a word.
        ("jsc uzbek metallurgical plant", "JSC Uzbek Metallurgical Plant"),
        # Fitch's own house style: grade upper-cased, the joining words left alone.
        ("fitch affirms uzbekistan at bb outlook stable",
         "Fitch Affirms Uzbekistan at BB Outlook Stable"),
        ("fitch upgrades hamkorbank to bb+ outlook stable",
         "Fitch Upgrades Hamkorbank to BB+ Outlook Stable"),
        ("fitch rates ipoteka bank idr and esg", "Fitch Rates Ipoteka Bank IDR and ESG"),
    ])
    def test_a_lower_cased_slug_is_recased(self, slug_title, expected) -> None:
        assert collectors_news_sources._recase_title(slug_title, "title") == expected

    def test_a_bare_letter_is_a_rating_only_where_fitch_writes_one(self) -> None:
        # 'a' after 'to' is a grade; the article 'a' anywhere else is an ordinary word and
        # must survive as one, or every headline would grow a stray capital.
        assert collectors_news_sources._recase_title("fitch downgrades asaka bank to a", "title") == \
            "Fitch Downgrades Asaka Bank to A"
        assert collectors_news_sources._recase_title("uzbekistan opens a mining zone", "title") == \
            "Uzbekistan Opens a Mining Zone"

    def test_a_title_that_already_has_capitals_is_never_touched(self) -> None:
        moodys = "Moodys Ratings affirms Uzbekistan Ba3 rating outlook stable"
        assert collectors_news_sources._recase_title(moodys, "title") == moodys

    def test_a_source_that_does_not_ask_for_recasing_keeps_its_slug_verbatim(self) -> None:
        assert collectors_news_sources._recase_title("jsc uzbek metallurgical plant", None) == \
            "jsc uzbek metallurgical plant"

    def test_the_registry_entry_produces_a_cased_headline_end_to_end(self, monkeypatch) -> None:
        url = ("https://www.fitchratings.com/research/corporate-finance/"
               "jsc-uzbek-metallurgical-plant-29-07-2026")

        class _Resp:
            text = f"<urlset><url><loc>{url}</loc><lastmod>2026-07-29</lastmod></url></urlset>"

            def raise_for_status(self):
                return None

        monkeypatch.setattr(nc.requests, "get", lambda *a, **k: _Resp())
        items = collectors_news_sources.fetch_sitemap(_source("fitch"), 40)

        assert [i["title"] for i in items] == ["JSC Uzbek Metallurgical Plant"]
        assert items[0]["published_at"] == "2026-07-29"


class TestWhoSkipsTheTriageGate:
    def test_filings_and_url_filtered_agencies_bypass_it_separately(self) -> None:
        items = [
            {"id": 1, "always_relevant": True},                     # an issuer's own filing
            {"id": 2, "source_id": "fitch", "skip_triage": True},   # cleared the url_filter
            {"id": 3, "source_id": "spot", "skip_triage": False},   # a whole-site feed
            {"id": 4, "source_id": "kun"},                          # flag absent entirely
        ]
        filings, pre_gated, to_screen = collectors_news_runner._split_for_triage(items)

        assert [i["id"] for i in filings] == [1]
        assert [i["id"] for i in pre_gated] == [2]
        # Filings are classified by their own compact prompt, so they must NOT land in the
        # bucket that goes to the full classifier alongside the agencies.
        assert [i["id"] for i in to_screen] == [3, 4]

    def test_a_filing_never_lands_in_the_pre_gated_bucket(self) -> None:
        _, pre_gated, to_screen = collectors_news_runner._split_for_triage(
            [{"id": 1, "always_relevant": True, "skip_triage": True}])
        assert pre_gated == [] and to_screen == []

    @pytest.mark.parametrize("source_id", ["fitch", "moodys", "spglobal"])
    def test_the_agencies_declare_it_in_the_registry(self, source_id) -> None:
        assert _source(source_id).get("skip_triage") is True

    def test_only_a_filtered_source_may_declare_it(self) -> None:
        """The gate is skipped because a filter already named one of our issuers — over the
        URL for the two agencies with slugs, over the headline for S&P, whose <loc> is a bare
        numeric id. A source with neither filter has had nothing established, so skipping
        triage there would send a whole general-news feed to the full classifier at full
        price."""
        offenders = [s["id"] for s in REGISTRY
                     if s.get("skip_triage")
                     and not (s.get("url_filter") or s.get("title_filter"))]
        assert offenders == []


class TestWhenTheGateIsPerItem:
    """``skip_triage_filter`` — a source whose stream is mostly other countries' news."""

    def _diplomat(self, title, snippet="") -> bool:
        return collectors_news_runner._skip_triage(_source("thediplomat"),
                               {"title": title, "snippet": snippet, "url": ""})

    def test_the_uzbekistan_items_bypass_the_cheap_gate(self) -> None:
        # All three were fetched, judged by triage, and stored as irrelevant — measured on
        # the live window, 2026-08-07.
        assert self._diplomat("Uzbekistan's Nuclear Power Plant Project Advances")
        assert self._diplomat("Uzbekistan Launches Its First Tax-Free Crypto Mining Zone")
        assert self._diplomat("Progress on the China-Kyrgyzstan-Uzbekistan Railway, "
                              "Some Challenges Remain")

    def test_the_rest_of_central_asia_still_faces_it(self) -> None:
        assert not self._diplomat("Kazakh President Tokayev's 'Humble' Query for Peace")
        assert not self._diplomat("Mongolia's Fuel Crisis Is a Demand Problem")
        assert not self._diplomat("Far More Than Ruins: Life in Engilcheck, Kyrgyzstan")

    def test_a_source_level_flag_still_covers_every_item(self) -> None:
        assert collectors_news_runner._skip_triage(_source("fitch"), {"title": "jsc uzbek metallurgical plant"})
        assert collectors_news_runner._skip_triage({"skip_triage": True}, {"title": "anything at all"})

    def test_a_source_with_neither_knob_gates_everything(self) -> None:
        assert not collectors_news_runner._skip_triage(_source("spot"), {"title": "Uzbekistan launches something"})


class TestHiddenSourcesAreNotPublished:
    """Two ways off the site, one effect — the rows stay, the reader never sees them.

    ``paywall`` (2026-08-09, customer): trend.az answers a story URL with a shell whose only
    paragraph is «Get access to all paid news on Trend — just $1». Its cards were therefore
    the thinnest we publish — empty snippet, one-line summary, no long read possible — and
    the one action they offered was one the reader could not take.

    ``hidden`` (2026-08-11, customer): kursiv dropped for editorial reasons, with nothing
    wrong with its pages.
    """
    def test_trend_is_flagged_and_off(self):
        trend = _source("trend")

        assert trend["paywall"] is True
        assert trend["enabled"] is False

    def test_kursiv_is_flagged_and_off(self):
        kursiv = _source("kursiv")

        assert kursiv["hidden"] is True
        assert kursiv["enabled"] is False

    def test_the_store_reads_both_flags_from_the_registry(self):
        import news_store

        assert {"trend", "kursiv"} <= news_store.hidden_source_ids()

    def test_a_hidden_source_is_never_collected_even_if_re_enabled(self, monkeypatch, tmp_path):
        """Two flags, two jobs — but collecting what nobody is shown is pure waste."""
        registry = {"sources": [
            {"id": "walled", "enabled": True, "paywall": True},
            {"id": "dropped", "enabled": True, "hidden": True},
            {"id": "open", "enabled": True},
        ]}
        path = tmp_path / "news_sources.json"
        path.write_text(json.dumps(registry), encoding="utf-8")
        monkeypatch.setattr(collectors_news_settings, "SOURCES_FILE", path)

        assert [s["id"] for s in collectors_news_sources.load_sources()] == ["open"]
        # Naming it explicitly still works — that is how you re-check one.
        assert [s["id"] for s in collectors_news_sources.load_sources(only="walled")] == ["walled"]
        assert [s["id"] for s in collectors_news_sources.load_sources(only="dropped")] == ["dropped"]

    def test_items_from_a_hidden_source_are_dropped_from_a_list(self):
        import news_store

        items = [{"id": 1, "source_id": "trend"}, {"id": 2, "source_id": "spot"},
                 {"id": 3, "source_id": "kursiv"}]

        assert [i["id"] for i in news_store.drop_hidden(items)] == [2]
