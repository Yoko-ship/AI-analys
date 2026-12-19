"""News enrichment operations with explicit dependencies."""
from __future__ import annotations
from typing import Any

from news_classifier import write_brief_detail
from news_classifier import write_detail
from urllib.parse import urlparse
import collectors.news.articles as collectors_news_articles
import collectors.news.http as collectors_news_http
import collectors.news.settings as collectors_news_settings
import os
import requests
import time


# A ceiling, not the pace. The collector runs once a day, so this must cover every bodyless
# item the feed can hold (it serves at most 200) — a count sized for hourly runs left a 57-item
# outage backlog unreached for days (2026-12-19). What actually bounds a run is TIME:
# ``_RUN_BUDGET_S`` below.
_DETAIL_CAP = int(os.getenv("NEWS_DETAIL_CAP", "200"))


# How long, from the start of a collector run, the detail pass may keep STARTING items. The
# daily service is killed at 60 minutes (TimeoutStartSec in ci.yml); one item can take a page
# fetch plus two model attempts of 180 s each, so the pass stops starting work at 45 minutes
# and whatever is left is the next run's.
_RUN_BUDGET_S = float(os.getenv("NEWS_RUN_BUDGET_S", str(45 * 60)))


def detail_deadline(started: float) -> float:
    """The ``time.monotonic()`` instant after which the detail pass starts no new item."""
    return started + _RUN_BUDGET_S


_DETAIL_TAIL_SHARE = float(os.getenv("NEWS_DETAIL_TAIL_SHARE", "0.35"))


_LEAD_CHARS = 3000


# Pages opened at classification time for headline-only stories. Its own number: the
# long-read ceiling above covers a whole feed, a run's new headlines do not need that.
_LEAD_CAP = int(os.getenv("NEWS_LEAD_CAP", "40"))


def read_leads(items: list[dict[str, Any]], sources: dict[str, dict[str, Any]],
               *, max_fetch: int | None = None) -> dict[str, str]:
    """``{url: opening of the article}`` for stories whose listing gave only a headline.

    A model asked about a bare headline fills the gap: it reports the article's figures as
    undisclosed and guesses which issuer is meant. The text is only for the classifier to
    read; it is never stored or pushed.
    """
    if max_fetch is None:
        max_fetch = _LEAD_CAP
    todo = [it for it in items if not (it.get("snippet") or "").strip()
            and collectors_news_articles.has_article_page(it, sources)][:max(0, max_fetch)]
    leads: dict[str, str] = {}
    session = requests.Session()
    last_hit: dict[str, float] = {}
    for it in todo:
        src = sources.get(it.get("source_id")) or {}
        session.headers.update(collectors_news_http._source_headers(src))
        _wait_for_host(last_hit, it["url"], src)
        text = collectors_news_articles._article_text(session, it["url"])
        if text:
            leads[it["url"]] = text[:_LEAD_CHARS]
    session.close()
    if todo:
        collectors_news_settings.logger.info("lead pass: read the opening of %d of %d headline-only item(s)",
                                             len(leads), len(todo))
    return leads


def _wait_for_host(last_hit: dict[str, float], url: str, source: dict[str, Any]) -> None:
    """Keep the source's own pace between two pages of one host."""
    host = urlparse(url).netloc
    if host in last_hit:
        wait = float(source.get("crawl_delay_s", 2) or 0) - (time.monotonic() - last_hit[host])
        if wait > 0:
            time.sleep(min(wait, 30))
    last_hit[host] = time.monotonic()


def enrich_details(items: list[dict[str, Any]], sources: dict[str, dict[str, Any]],
                   *, max_fetch: int | None = None,
                   usage: Any = None, deadline: float | None = None) -> dict[str, dict[str, str]]:
    """``{url: {"ru":…,"en":…,"uz":…}}`` — our own long read, by whichever route an item has.

    Two routes, because "open the source's article page" only exists for some of them:

    * the source publishes a body — read it once, in memory, and have the model write our
      own account of it (:func:`news_classifier.write_detail`);
    * it does not — an openinfo filing or a headline-only source — lay out the material we
      already hold, the disclosure's own figures and our summary
      (:func:`news_classifier.write_brief_detail`), which adds no fact and may return
      nothing when there is nothing to lay out.

    Before this second route, a third of the feed could never have a body at all: 36 of the
    200 items on the live feed are openinfo filings, and a filing's figures are exactly the
    part a holder opens the page for.
    """
    if max_fetch is None:
        max_fetch = _DETAIL_CAP
    todo, brief = [], []
    for it in items:
        (todo if collectors_news_articles.has_article_page(it, sources) else brief).append(it)
    if max_fetch <= 0 or not (todo or brief):
        return {}
    out: dict[str, dict[str, str]] = {}
    # ONE budget across both routes, or a cap of 40 quietly means 80 model calls on a day
    # with filings AND articles. Half each when both have work, and whatever one route does
    # not spend is left to the other.
    brief = [it for it in brief if it.get("url")]        # the url is the write key
    brief_budget = max_fetch if not todo else max(1, max_fetch // 2)
    thin = 0
    out_of_time = False

    def _past_deadline() -> bool:
        return deadline is not None and time.monotonic() >= deadline

    for it in brief[:brief_budget]:
        if _past_deadline():
            out_of_time = True
            break
        detail = write_brief_detail(it, usage=usage)
        if detail.get("ru"):
            out[it["url"]] = detail
        else:
            thin += 1
    if brief:
        collectors_news_settings.logger.info("detail pass: %d item(s) with no article page; %d laid out from stored "
                    "material%s", len(brief), len(out),
                    f", {thin} too thin to state anything" if thin else "")
    max_fetch -= min(len(brief), brief_budget)
    if out_of_time or _past_deadline():
        collectors_news_settings.logger.info("detail pass: run time budget spent; %d article(s) left for "
                                             "the next run", len(todo))
        return out
    if not todo or max_fetch <= 0:
        return out
    if len(todo) > max_fetch:
        collectors_news_settings.logger.info("detail pass: %d candidate(s) with an article; reading %d this run "
                    "(NEWS_DETAIL_CAP), the rest on the next one", len(todo), max_fetch)
    session = requests.Session()
    last_hit: dict[str, float] = {}
    empty = wrote = fell_back = attempted = 0
    for it in todo[:max_fetch]:
        if _past_deadline():
            break
        attempted += 1
        src = sources.get(it.get("source_id")) or {}
        session.headers.update(collectors_news_http._source_headers(src))
        _wait_for_host(last_hit, it["url"], src)
        text = collectors_news_articles._article_text(session, it["url"])
        detail = write_detail(it, text, usage=usage) if text else {"ru": ""}
        # The page was there and gave us nothing readable — a paywall, an SPA shell, an
        # extraction miss. Falling back to the stored material is what stops such an item
        # from being retried forever and reaching the reader as a bare headline every time;
        # it costs the same one call the retry would have cost.
        if not detail.get("ru"):
            detail = write_brief_detail(it, usage=usage)
            fell_back += 1 if detail.get("ru") else 0
        if detail.get("ru"):
            out[it["url"]] = detail
            wrote += 1
        else:
            empty += 1
    session.close()
    collectors_news_settings.logger.info("detail pass: %d of %d article(s) produced a long read%s%s",
                wrote, attempted,
                f" ({fell_back} from stored material)" if fell_back else "",
                f", {empty} yielded nothing" if empty else "")
    if attempted < min(len(todo), max_fetch):
        collectors_news_settings.logger.info("detail pass: run time budget spent; %d article(s) left for "
                                             "the next run", min(len(todo), max_fetch) - attempted)
    return out
