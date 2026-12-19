"""The story page's long read: our own account of the article, never the article.

A feed teaser is one sentence; the article behind it is five paragraphs. The detail pass
closes that gap by reading the source's page ONCE, in memory, and asking the model to retell
it — so what reaches the database is our text, which is the whole basis on which this module
is allowed to aggregate at all (NEWS_MODULE.md, legal invariant).

What has to hold: the extraction finds real paragraphs and not the navigation around them; a
page that is a paywall or a menu produces nothing rather than an invented article; sources
with no article page are never fetched; and the feed, which shows none of this, does not carry
three languages of prose for 200 items.
"""
from __future__ import annotations

import catalogue.storage as catalogue_storage

import json
from pathlib import Path

import pytest

import news_classifier
import news_collector as nc
import collectors.news.articles as collectors_news_articles
import collectors.news.enrichment as collectors_news_enrichment
import collectors.news.backfill as collectors_news_backfill
import collectors.news.delivery as collectors_news_delivery
import news_store


REGISTRY = json.loads((Path(nc.__file__).resolve().parent / "news_sources.json")
                      .read_text(encoding="utf-8"))["sources"]


def _source(source_id: str) -> dict:
    return next(s for s in REGISTRY if s["id"] == source_id)


_ARTICLE = """
<html><head><title>x</title></head><body>
  <nav><a href="/">Home</a><a href="/news">News</a></nav>
  <header><p>Subscribe to our newsletter for the latest updates from the region today</p></header>
  <article>
    <p>Short teaser.</p>
    <p>The Minister of Agriculture of the Republic of Uzbekistan met with the Ambassador
       Extraordinary and Plenipotentiary of the Islamic Republic of Iran to Uzbekistan.</p>
    <p>According to the Ministry of Agriculture, the talks focused on expanding bilateral
       cooperation and implementing new joint projects in the agricultural sector.</p>
    <p>Particular attention was paid to developing cooperation in agricultural mechanization,
       agricultural science and innovation, and modern machinery.</p>
    <figure><figcaption>Photo: UzA — the delegation meeting in Tashkent this morning</figcaption></figure>
  </article>
  <aside><p>Read also: another story about something entirely different from this one</p></aside>
  <footer><p>All rights reserved. Reproduction of materials without permission is prohibited.</p></footer>
</body></html>
"""

_FITCH_ITEM = {
    "abstract": "A public abstract used only when no public paragraphs are available.",
    "paragraphs": [
        {"fieldID": 1001, "header": "Lead", "showHeader": False,
         "content": "<p>Fitch upgraded Ipak Yuli's Long-Term IDRs to B+ from B. The Outlooks are Stable.</p>"},
        {"fieldID": 1691, "header": "Key Rating Driver", "showHeader": False,
         "content": "<p><b>Moderate Impaired Loans:</b> Impaired loans decreased to 2.9% from 3.7%, with allowances covering 80%.</p>"},
        {"fieldID": 1578, "header": "Factors that Could Lead to a Downgrade", "showHeader": True,
         "content": "<p>A sustained core capital ratio below 12%, funding instability or liquidity drainage could lead to a downgrade.</p>"},
    ],
}


class _Resp:
    is_redirect = False

    def __init__(self, body: str = "", status: int = 200, payload=None):
        self.content = body.encode("utf-8")
        self.status_code = status
        self.encoding = "utf-8"
        self.headers = {}
        self._payload = payload

    def json(self):
        return self._payload if self._payload is not None else json.loads(self.content)

    def iter_content(self, size):
        yield self.content

    def close(self):
        pass


def _public_dns(monkeypatch):
    """Article hosts resolve to a public address; no live DNS in a unit test."""
    import socket
    monkeypatch.setattr(socket, "getaddrinfo",
                        lambda *a, **kw: [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 443))])


@pytest.fixture()
def served(monkeypatch):
    _public_dns(monkeypatch)

    def _serve(body: str, status: int = 200):
        monkeypatch.setattr(nc.requests.Session, "request",
                            lambda self, method, url, **kw: _Resp(body, status))
    return _serve


@pytest.fixture()
def pacing_clock(monkeypatch):
    """Record crawl delays and advance time without waiting on mocked downloads."""
    class Clock:
        def __init__(self):
            self.now = 0.0
            self.sleeps = []

        def monotonic(self):
            return self.now

        def sleep(self, seconds):
            self.sleeps.append(seconds)
            self.now += seconds

    clock = Clock()
    # Replace this module's clock, leaving pytest and other modules' time alone.
    monkeypatch.setattr(collectors_news_enrichment, "time", clock)
    return clock


class TestExtraction:
    def test_it_takes_the_article_and_leaves_the_furniture(self, served):
        served(_ARTICLE)
        text = collectors_news_articles._article_text(nc.requests.Session(), "https://uza.uz/en/posts/x")

        assert "Minister of Agriculture" in text
        assert "agricultural mechanization" in text
        # Nav, newsletter pitch, photo caption, "read also" rail and the footer notice are
        # not the article — and the caption is the trap, since it is a <p>-length sentence.
        for noise in ("Subscribe to our newsletter", "Read also", "All rights reserved",
                      "Photo: UzA"):
            assert noise not in text
        # Paragraphs survive as paragraphs — the field's whole shape depends on it.
        assert text.count("\n\n") == 2

    def test_a_page_with_no_known_container_keeps_the_site_blurb_out(self, served):
        """napp.uz after its redesign: no <article>/<main>, the story in a classless pair of
        divs, and a site-wide 'about the agency' paragraph in the hero band of EVERY page.
        Taking every <p> on the page handed the model that blurb ahead of the story
        (/news/12437, 2026-12-19), and it answered with no long read at all."""
        served("""<html><body>
          <div class="relative bg-primary"><div class="container-full">
            <p>Национальное агентство перспективных проектов Республики Узбекистан — государственное
               учреждение, отвечающее за регулирование, лицензирование и надзор в сфере рынка капитала.</p>
          </div></div>
          <div class="mx-8 py-8"><div class="w-full"><div class="center-info"><div class="info-p">
            <p>Национальное агентство перспективных проектов зарегистрировало АО «TBC Bank» в качестве
               участника специального правового режима регулятивной песочницы на рынке капитала.</p>
            <p>В рамках режима банк протестирует новые инструменты для розничных инвесторов и
               отчитается о результатах перед регулятором по итогам пилотного периода.</p>
          </div></div></div></div>
        </body></html>""")
        text = collectors_news_articles._article_text(nc.requests.Session(), "https://napp.uz/ru/news/x")

        assert text.startswith("Национальное агентство перспективных проектов зарегистрировало")
        assert "TBC Bank" in text and "пилотного периода" in text
        assert "государственное" not in text

    def test_an_empty_first_container_does_not_hide_the_story(self, served):
        """uza.uz: its <article> is the 85-character title block, and the story sits in
        .news-content further down. Stopping at the first selector that MATCHED read an empty
        page, so every UzA long read was laid out from our one-line summary instead of the
        article (measured 2026-12-19 on /en/posts/…_961394)."""
        served("""<html><body>
          <article><h1>Uzbekistan's airports reach the 11 million passenger milestone</h1></article>
          <div class="news-content">
            <p>Uzbekistan's airports have served more than 11 million passengers since the start
               of the year, the first time the national network has crossed that mark.</p>
            <p>Tashkent International Airport accounted for the largest share of the traffic,
               followed by Samarkand and Bukhara, according to Uzbekistan Airports JSC.</p>
          </div>
        </body></html>""")
        text = collectors_news_articles._article_text(nc.requests.Session(), "https://uza.uz/en/posts/x")

        assert "11 million passengers" in text and "Samarkand and Bukhara" in text

    def test_a_short_stub_yields_nothing_rather_than_a_headline(self, served):
        served("<html><body><article><p>Sign in to continue.</p></article></body></html>")
        assert collectors_news_articles._article_text(nc.requests.Session(), "https://x.uz/a") == ""

    def test_a_non_200_is_not_an_article(self, served):
        served(_ARTICLE, status=403)
        assert collectors_news_articles._article_text(nc.requests.Session(), "https://x.uz/a") == ""

    def test_fitch_reads_public_api_paragraphs(self, monkeypatch):
        calls = []

        def _post(self, url, **kwargs):
            calls.append((url, kwargs))
            return _Resp(payload={"data": {"getResearchItem": _FITCH_ITEM}})

        monkeypatch.setattr(nc.requests.Session, "post", _post)
        monkeypatch.setattr(nc.requests.Session, "request",
                            lambda *a, **k: pytest.fail("do not fetch Fitch's empty HTML shell"))
        text = collectors_news_articles._article_text(
            nc.requests.Session(),
            "https://www.fitchratings.com/research/banks/ipak-yuli-15-09-2026",
        )

        assert calls[0][0] == collectors_news_articles._FITCH_API_URL
        assert calls[0][1]["json"]["variables"]["slug"] == "banks/ipak-yuli-15-09-2026"
        assert "Impaired loans decreased to 2.9%" in text
        assert "Factors that Could Lead to a Downgrade\n" in text

    def test_fitch_navigator_uses_only_public_abstract(self, monkeypatch):
        abstract = "This Ratings Navigator is a visual overview of the key quantitative and qualitative factors Fitch analyses to arrive at the bank's credit rating."
        monkeypatch.setattr(nc.requests.Session, "post", lambda *a, **k: _Resp(
            payload={"data": {"getResearchItem": {"abstract": abstract, "paragraphs": []}}}
        ))
        assert collectors_news_articles._article_text(
            nc.requests.Session(),
            "https://www.fitchratings.com/research/banks/ipak-yuli-ratings-navigator",
        ) == abstract


class TestWhatIsNeverAsked:
    def test_a_source_with_no_article_page_is_never_fetched(self, monkeypatch):
        """The rating agencies ship a headline and an SPA shell; openinfo has no page at all."""
        called = []
        monkeypatch.setattr(collectors_news_articles, "_article_text",
                            lambda *a, **k: called.append(a[1]) or "")
        registry = {
            "fitch": {"id": "fitch", "content": "none", "article_body": False},
            "openinfo_facts": {"id": "openinfo_facts", "type": "openinfo"},
            "uza": {"id": "uza", "content": "snippet"},
        }
        items = [{"url": "https://fitchratings.com/a", "source_id": "fitch"},
                 {"url": "https://openinfo.uz/b?fact=1", "source_id": "openinfo_facts"},
                 {"url": "https://uza.uz/c", "source_id": "uza"}]

        collectors_news_enrichment.enrich_details(items, registry)

        assert called == ["https://uza.uz/c"]

    def test_a_listing_with_no_snippet_still_has_an_article_behind_it(self, monkeypatch):
        """`content` describes the LISTING, `article_body` the page — conflating them wrote
        off every napp.uz item, whose articles run to 1400 characters of prose."""
        called = []
        monkeypatch.setattr(collectors_news_articles, "_article_text", lambda *a, **k: called.append(a[1]) or "x" * 400)
        monkeypatch.setattr(collectors_news_enrichment, "write_detail", lambda *a, **k: {"ru": "p", "en": "p", "uz": "p"})

        collectors_news_enrichment.enrich_details([{"url": "https://napp.uz/ru/n/1", "source_id": "napp"}],
                          {"napp": {"id": "napp", "content": "none"}})

        assert called == ["https://napp.uz/ru/n/1"]

    def test_body_availability_is_explicit_in_the_registry(self):
        """Measured, not inferred — so the flag survives a change to `content`."""
        assert _source("fitch").get("article_body") is True
        for sid in ("moodys", "spglobal"):
            assert _source(sid).get("article_body") is False, sid
        assert _source("napp").get("article_body") is None
        # Eurasianet's feed links ARE its article pages, and they read: 3496 and 2190 chars of
        # prose on 2026-12-19. The bot challenge is for pages outside the feed, which the pass
        # never opens. The flag had left its stories as a summary and a link.
        assert _source("eurasianet").get("article_body") is None

    def test_an_unreadable_page_is_never_sent_as_an_article(self, monkeypatch):
        """No body means no article call — the fallback below is a different prompt."""
        monkeypatch.setattr(collectors_news_articles, "_article_text", lambda *a, **k: "")
        monkeypatch.setattr(collectors_news_enrichment, "write_detail",
                            lambda *a, **k: pytest.fail("model called on an empty article"))
        monkeypatch.setattr(collectors_news_enrichment, "write_brief_detail", lambda *a, **k: {"ru": "", "en": "", "uz": ""})

        assert collectors_news_enrichment.enrich_details([{"url": "https://uza.uz/c", "source_id": "uza"}],
                                 {"uza": {"id": "uza"}}) == {}

    def test_the_per_run_cap_is_honoured(self, monkeypatch, pacing_clock):
        seen = []
        monkeypatch.setattr(collectors_news_articles, "_article_text", lambda *a, **k: "x" * 400)
        monkeypatch.setattr(collectors_news_enrichment, "write_detail",
                            lambda it, text, **k: seen.append(it["url"]) or {"ru": "p", "en": "p", "uz": "p"})
        items = [{"url": f"https://uza.uz/{i}", "source_id": "uza"} for i in range(10)]

        out = collectors_news_enrichment.enrich_details(items, {"uza": {"id": "uza"}}, max_fetch=3)

        assert len(seen) == 3 and len(out) == 3
        assert pacing_clock.sleeps == [2.0, 2.0]


class TestTheModelContract:
    def test_a_page_with_no_body_is_not_sent_at_all(self):
        assert news_classifier.write_detail({"title": "x"}, "too short") == \
            {"ru": "", "en": "", "uz": ""}

    def test_all_three_languages_or_none(self):
        """Russian paragraphs under an English reader's headline is worse than no body."""

        class _Client:
            def complete_json(self, *a, **k):
                return {"detail_ru": "", "detail_en": "an English body", "detail_uz": ""}

        got = news_classifier.write_detail({"title": "x"}, "s" * 300, client=_Client())
        assert got == {"ru": "", "en": "", "uz": ""}

    def test_a_failed_call_leaves_the_page_as_it_was(self):
        class _Client:
            def complete_json(self, *a, **k):
                raise RuntimeError("provider down")

        assert news_classifier.write_detail({"title": "x"}, "s" * 300, client=_Client()) == \
            {"ru": "", "en": "", "uz": ""}

    def test_fitch_gets_the_richer_fact_preserving_contract(self):
        sent = {}

        class _Client:
            def complete_json(self, system, user, **kwargs):
                sent["system"], sent["max_tokens"] = system, kwargs["max_tokens"]
                return {"detail_ru": "p", "detail_en": "p", "detail_uz": "p"}

        news_classifier.write_detail(
            {"title": "Fitch Upgrades Ipak Yuli", "source_id": "fitch"},
            "Detailed rating action. " * 20,
            client=_Client(),
        )
        assert "downgrade and upgrade sensitivities" in sent["system"]
        assert sent["max_tokens"] == 2400


class TestTheRightAlphabet:
    """/news story "Саратовская область и Узбекистан…" (2026-10-10): the model returned the
    Russian long read transliterated into Latin — "Saratovskaya oblast' Rossii…" — and the
    story page printed it under a Cyrillic headline."""

    _LATIN_RU = "Saratovskaya oblast' Rossii i Uzbekistan planiruют rasshiryat' sotrudnichestvo."
    _RU = "Саратовская область России и Узбекистан планируют расширять сотрудничество."

    def test_a_transliterated_russian_body_is_dropped(self):
        class _Client:
            def complete_json(self, *a, **k):
                return {"detail_ru": TestTheRightAlphabet._LATIN_RU,
                        "detail_en": "Saratov region and Uzbekistan plan closer ties.",
                        "detail_uz": "Saratov viloyati va O'zbekiston hamkorlikni kengaytiradi."}

        assert news_classifier.write_detail({"title": "x"}, "s" * 300, client=_Client()) == \
            {"ru": "", "en": "", "uz": ""}

    def test_cyrillic_uzbek_is_dropped_too(self):
        class _Client:
            def complete_json(self, *a, **k):
                return {"detail_ru": TestTheRightAlphabet._RU, "detail_en": "Ties grow.",
                        "detail_uz": "Саратов вилояти ва Ўзбекистон ҳамкорликни кенгайтиради."}

        assert news_classifier.write_brief_detail(
            {"title": "x", "summary_ru": "s" * 300}, client=_Client())["ru"] == ""

    def test_russian_with_latin_names_is_fine(self):
        class _Client:
            def complete_json(self, *a, **k):
                return {"detail_ru": "Uzbekistan Airways и China Southern запустили код-шеринг.",
                        "detail_en": "Uzbekistan Airways and China Southern launched a codeshare.",
                        "detail_uz": "Uzbekistan Airways va China Southern kodsheringni boshladi."}

        assert news_classifier.write_detail({"title": "x"}, "s" * 300, client=_Client())["ru"]

    def test_a_stored_wrong_script_body_reads_as_none_and_is_rewritten(self, tmp_path, monkeypatch):
        row = {"id": 1, "url": "u", "source": "s", "source_id": "uza", "lang": "ru",
               "title": "t", "snippet": "", "summary_ru": "s", "summary_en": "", "summary_uz": "",
               "detail_ru": self._LATIN_RU, "detail_en": "", "detail_uz": "",
               "image_url": None, "published_at": "2026-10-10", "type": "market",
               "tone": "neutral", "tone_score": 0.0, "impact": "low", "direction": "unclear",
               "sectors_json": None, "relevance_score": 0.6, "coverage_weight": 0.7,
               "tickers_csv": ""}
        assert news_store._row_to_item(_Row(row))["has_detail"] is False
        assert news_store.detail_for(row, "en") == ""

        import sqlite3
        db = tmp_path / "n.db"
        conn = sqlite3.connect(db)
        conn.execute("CREATE TABLE news (url TEXT, detail_ru TEXT, detail_en TEXT, detail_uz TEXT)")
        conn.execute("INSERT INTO news VALUES ('u', ?, 'old en', 'old uz')", (self._LATIN_RU,))
        conn.execute("INSERT INTO news VALUES ('ok', 'Старый текст.', 'old en', 'old uz')")
        conn.commit()
        conn.close()
        monkeypatch.setattr(catalogue_storage, "get_catalog_conn", lambda: sqlite3.connect(db))

        fresh = {"ru": self._RU, "en": "new en", "uz": "new uz"}
        news_store.set_details({"u": fresh, "ok": fresh})

        conn = sqlite3.connect(db)
        got = dict((r[0], r[1:]) for r in conn.execute("SELECT * FROM news"))
        conn.close()
        assert got["u"] == (self._RU, "new en", "new uz")
        # A correct stored body is still never overwritten by a normal run.
        assert got["ok"] == ("Старый текст.", "old en", "old uz")


class TestTheFeedDoesNotCarryIt:
    def test_the_list_reports_only_whether_a_long_read_exists(self):
        row = {"id": 1, "url": "u", "source": "s", "source_id": "uza", "lang": "en",
               "title": "t", "snippet": "", "summary_ru": "s", "summary_en": "", "summary_uz": "",
               "detail_ru": "абзац один\n\nабзац два", "detail_en": "", "detail_uz": "",
               "image_url": None, "published_at": "2026-08-07", "type": "market",
               "tone": "neutral", "tone_score": 0.0, "impact": "low", "direction": "unclear",
               "sectors_json": None, "relevance_score": 0.6, "coverage_weight": 0.7,
               "tickers_csv": ""}

        item = news_store._row_to_item(_Row(row))

        assert item["has_detail"] is True
        # 200 items × three languages of prose is a megabyte the list never renders.
        assert "detail_ru" not in item and "detail_en" not in item


class _Row(dict):
    """A stand-in for a sqlite3.Row: keys() plus __getitem__."""

    def keys(self):  # noqa: D102
        return list(super().keys())


class TestEveryItemCanHaveABody:
    """A third of the feed had no route to a long read at all.

    Measured on the live feed before this: 200 items, 18 with a body. 36 of them are openinfo
    filings, which have no article page anywhere — the portal 404s every per-fact URL — so no
    amount of crawling would ever have given them one. Those are written from the material we
    already hold, which for a filing is its own figures.
    """
    def test_a_filing_is_written_from_its_own_figures(self, monkeypatch):
        seen = []
        monkeypatch.setattr(collectors_news_articles, "_article_text",
                            lambda *a, **k: pytest.fail("an openinfo filing has no page"))
        monkeypatch.setattr(collectors_news_enrichment, "write_brief_detail",
                            lambda it, **k: seen.append(it["url"]) or {"ru": "p", "en": "p", "uz": "p"})
        items = [{"url": "https://openinfo.uz/b?fact=1", "source_id": "openinfo_facts",
                  "snippet": "Начислены доходы: 612,1253 сум на облигацию."}]

        out = collectors_news_enrichment.enrich_details(items, {"openinfo_facts": {"type": "openinfo"}})

        assert seen == ["https://openinfo.uz/b?fact=1"]
        assert out["https://openinfo.uz/b?fact=1"]["ru"] == "p"

    def test_a_page_that_would_not_read_falls_back_instead_of_giving_up(self, monkeypatch):
        """Otherwise the item is retried every run and stays bare every run."""
        monkeypatch.setattr(collectors_news_articles, "_article_text", lambda *a, **k: "")
        monkeypatch.setattr(collectors_news_enrichment, "write_brief_detail",
                            lambda it, **k: {"ru": "p", "en": "p", "uz": "p"})

        out = collectors_news_enrichment.enrich_details([{"url": "https://timesca.com/x", "source_id": "timesca",
                                  "summary_ru": "x" * 300}], {"timesca": {"id": "timesca"}})

        assert out["https://timesca.com/x"]["ru"] == "p"

    def test_nothing_to_lay_out_stays_empty(self):
        """A headline about nobody: no material, no issuer, nothing to state."""
        assert news_classifier.write_brief_detail({"title": "Fitch Affirms X at BB-"}) == {
            "ru": "", "en": "", "uz": ""}

    def test_a_headline_that_names_our_issuers_is_still_worth_two_paragraphs(self, monkeypatch):
        """/news/762: Fitch publishes a title and no body ANYWHERE — 1.1MB of shell that does
        not contain even its own headline — but the item names five listed insurers. What was
        published and whom it concerns are facts we hold; the research is not."""
        sent = {}

        class _Client:
            def complete_json(self, system, user, **kw):
                sent["system"], sent["user"] = system, user
                return {"detail_ru": "п", "detail_en": "p", "detail_uz": "p"}

        out = news_classifier.write_brief_detail(
            {"title": "Uzbek Insurers Benefit From Stronger Operating Environment",
             "summary_ru": "Fitch указывает на пользу для узбекских страховщиков.",
             "tickers": ["ALSM", "KASU", "UZINP"]},
            client=_Client())

        assert out["ru"] == "п"
        assert "ALSM" in sent["user"]

    def test_the_prompt_forbids_summarising_research_it_was_not_given(self):
        """The one way a headline-only page could become a lie."""
        assert "you do not know its reasoning" in news_classifier._BRIEF_SYSTEM
        assert "this reflects" in news_classifier._BRIEF_SYSTEM

    def test_the_material_is_deduplicated_before_the_model_sees_it(self):
        """snippet and summary are often the same sentence; twice is how two facts
        become four paragraphs."""
        same = "Эмитент заключил крупную сделку на 50 млрд сумов." * 4

        assert news_classifier.brief_material({"summary_ru": same, "snippet": same}) == same

    def test_text_about_another_story_is_not_retold_as_this_one(self):
        """A page whose first block of prose is a 'related stories' rail must not come back
        as a long read under this headline."""
        assert "different story" in news_classifier._DETAIL_SYSTEM

    def test_the_brief_prompt_forbids_adding_facts(self):
        """The whole safety of a page written without a source behind it."""
        assert "ABSOLUTELY NO NEW FACTS" in news_classifier._BRIEF_SYSTEM
        assert "return empty strings" in news_classifier._BRIEF_SYSTEM


class TestTheBacklogDrains:
    """Newest-first with a cap under the day's inflow never converges.

    The pass took 12 a day while the feed took 16-36; the shortfall landed on the same items
    every run, so three weeks of stories were unreachable — 18 long reads on the live feed and
    every one of them from the last two days.
    """
    def test_the_cap_clears_a_normal_day(self):
        assert collectors_news_enrichment._DETAIL_CAP >= 30

    def test_part_of_every_run_is_reserved_for_the_oldest(self):
        assert 0 < collectors_news_enrichment._DETAIL_TAIL_SHARE < 1

    def test_the_work_list_can_be_read_from_the_old_end(self, monkeypatch):
        seen = {}

        class _Conn:
            def execute(self, sql, params):
                seen["sql"] = sql
                return self

            def fetchall(self):
                return []

            def close(self):
                return None

        monkeypatch.setattr(catalogue_storage, "get_catalog_conn", lambda: _Conn())

        news_store.rows_without_detail(oldest_first=True)
        assert "ASC LIMIT" in seen["sql"]

        news_store.rows_without_detail()
        assert "DESC LIMIT" in seen["sql"]

    def test_source_refresh_includes_existing_details(self, monkeypatch):
        seen = {}

        class _Conn:
            def execute(self, sql, params):
                seen["sql"], seen["params"] = sql, params
                return self

            def fetchall(self):
                return []

            def close(self):
                return None

        monkeypatch.setattr(news_store.catalogue_storage, "get_catalog_conn", lambda: _Conn())
        news_store.rows_without_detail(source_ids=["fitch"], include_existing=True)
        assert "COALESCE(n.detail_ru" not in seen["sql"]
        assert "fitch" in seen["params"]

    def test_refresh_requires_an_explicit_source(self):
        with pytest.raises(ValueError, match="source_id"):
            collectors_news_backfill.backfill_details(limit=1, push=False, replace=True)

    def test_one_budget_covers_both_routes(self, monkeypatch, pacing_clock):
        """A cap of N must not mean N fetched articles PLUS N written filings."""
        calls = {"brief": 0, "article": 0}
        monkeypatch.setattr(collectors_news_articles, "_article_text", lambda *a, **k: "x" * 400)
        monkeypatch.setattr(collectors_news_enrichment, "write_brief_detail",
                            lambda it, **k: calls.__setitem__("brief", calls["brief"] + 1)
                            or {"ru": "p", "en": "p", "uz": "p"})
        monkeypatch.setattr(collectors_news_enrichment, "write_detail",
                            lambda it, text, **k: calls.__setitem__("article", calls["article"] + 1)
                            or {"ru": "p", "en": "p", "uz": "p"})
        items = ([{"url": f"https://openinfo.uz/{i}", "source_id": "openinfo_facts",
                   "snippet": "s" * 300} for i in range(10)]
                 + [{"url": f"https://uza.uz/{i}", "source_id": "uza"} for i in range(10)])

        collectors_news_enrichment.enrich_details(items, {"openinfo_facts": {"type": "openinfo"}, "uza": {"id": "uza"}},
                          max_fetch=6)

        assert calls["brief"] + calls["article"] == 6
        assert calls["brief"] and calls["article"]      # neither route starves the other
        assert pacing_clock.sleeps == [2.0, 2.0]

    def test_an_unused_half_is_left_to_the_other_route(self, monkeypatch):
        calls = {"brief": 0}
        monkeypatch.setattr(collectors_news_enrichment, "write_brief_detail",
                            lambda it, **k: calls.__setitem__("brief", calls["brief"] + 1)
                            or {"ru": "p", "en": "p", "uz": "p"})
        items = [{"url": f"https://openinfo.uz/{i}", "source_id": "openinfo_facts",
                  "snippet": "s" * 300} for i in range(10)]

        collectors_news_enrichment.enrich_details(items, {"openinfo_facts": {"type": "openinfo"}}, max_fetch=6)

        assert calls["brief"] == 6


class TestAnOutageBacklogDrainsInOneRun:
    """The collector runs once a day; a count cap sized for hourly runs never caught up.

    Measured on the live feed, 2026-12-19: after the 5-16 December sign-in outage, 57 of the
    200 feed items still had no long read three runs later — among them the uzdaily story on
    the 65th place in the competitiveness index (/news/11895), whose page reads fine and whose
    long read the model writes on the first try. It sat at rank 132 while each run took the 40
    best-ranked bodyless items, and a day brings 20-35 new ones, so the outage block was never
    reached. The pass now works through every candidate it has and stops on TIME, not count.
    """

    def _feed(self, n):
        return [{"url": f"https://www.uzdaily.uz/ru/story-{i}", "source_id": "uzdaily",
                 "title": f"story {i}", "has_detail": False} for i in range(n)]

    def test_every_bodyless_feed_item_is_attempted_in_one_run(self, monkeypatch, pacing_clock):
        feed = self._feed(57)
        monkeypatch.setattr(collectors_news_backfill, "_prod_detail_candidates",
                            lambda days, **k: [dict(it) for it in feed])
        monkeypatch.setattr(collectors_news_backfill.news_store, "rows_without_detail",
                            lambda **k: [])
        monkeypatch.setattr(collectors_news_backfill, "_source_registry",
                            lambda: {"uzdaily": _source("uzdaily")})
        monkeypatch.setattr(collectors_news_articles, "_article_text", lambda *a, **k: "x" * 400)
        written = []
        monkeypatch.setattr(collectors_news_enrichment, "write_detail",
                            lambda it, text, **k: written.append(it["url"]) or {"ru": "p", "en": "p", "uz": "p"})
        monkeypatch.setattr(collectors_news_backfill.news_store, "set_details", lambda d, **k: len(d))
        monkeypatch.setattr(collectors_news_delivery, "push_details", lambda d, **k: len(d))

        result = collectors_news_backfill.backfill_details(days=30, push=True)

        assert result["written"] == 57
        assert set(written) == {it["url"] for it in feed}
        # Still paced like any crawl of one host: uzdaily asks for 10 s between pages.
        assert pacing_clock.sleeps == [10.0] * 56

    def test_the_pass_stops_starting_items_at_its_deadline(self, monkeypatch, pacing_clock):
        """A daily service has a hard timeout; the remainder waits for the next run."""
        monkeypatch.setattr(collectors_news_articles, "_article_text", lambda *a, **k: "x" * 400)

        def _write(it, text, **k):
            pacing_clock.now += 30.0          # one model call
            return {"ru": "p", "en": "p", "uz": "p"}

        monkeypatch.setattr(collectors_news_enrichment, "write_detail", _write)
        items = [{"url": f"https://uza.uz/{i}", "source_id": "uza"} for i in range(10)]

        out = collectors_news_enrichment.enrich_details(items, {"uza": {"id": "uza"}},
                                                        max_fetch=10, deadline=100.0)

        # Starts at 0, 32, 64, 96 (2 s pacing + 30 s call); the fifth would start at 128.
        assert list(out) == [f"https://uza.uz/{i}" for i in range(4)]

    def test_the_brief_route_honours_the_deadline_too(self, monkeypatch, pacing_clock):
        def _brief(it, **k):
            pacing_clock.now += 30.0
            return {"ru": "p", "en": "p", "uz": "p"}

        monkeypatch.setattr(collectors_news_enrichment, "write_brief_detail", _brief)
        items = [{"url": f"https://openinfo.uz/{i}", "source_id": "openinfo_facts",
                  "snippet": "s" * 300} for i in range(10)]

        out = collectors_news_enrichment.enrich_details(items, {"openinfo_facts": {"type": "openinfo"}},
                                                        max_fetch=10, deadline=50.0)

        assert len(out) == 2

    def test_the_daily_run_gives_the_pass_a_deadline_inside_the_service_timeout(self):
        # uzstock-news-collector.service: TimeoutStartSec=60min. One item can take a page
        # fetch plus two model attempts of 180 s each, so the pass must stop well before.
        budget = collectors_news_enrichment._RUN_BUDGET_S
        worst_item = 20 + 2 * 180
        assert 30 * 60 <= budget and budget + worst_item <= 55 * 60
        assert collectors_news_enrichment.detail_deadline(1000.0) == 1000.0 + budget
