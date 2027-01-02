"""Storage + read helpers for the §3.11 news module.

Thin data layer over the same SQLite catalog the API already opens
(``reports_catalog.get_catalog_conn``); the ``news`` / ``news_nlp`` /
``news_entities`` tables live there and are created by ``_init_schema``. Kept in
its own module so the news code is cohesive and ``reports_catalog`` stays lean.

Legal invariant enforced here: we persist headline + our own ``summary_ru`` +
link + metadata only — never the source's article body.
"""
from __future__ import annotations

import functools
import json
import logging
import os
import re
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import news_lang
import news_regions
import reports_catalog as rc
import catalogue.storage as catalogue_storage
import catalogue.storage as catalogue_storage
from delisted import DELISTED_TICKERS
from news_entity_identity import IDENTITY_TICKERS, consistent_tickers

logger = logging.getLogger(__name__)

# Whitelisted so a pushed row can never smuggle arbitrary columns.
_NEWS_FIELDS = ("url", "source", "source_id", "lang", "title", "snippet", "summary_ru",
                "summary_en", "summary_uz", "image_url", "published_at", "coverage_weight")
# The UI languages a stored summary exists for. Russian is the pivot: it is what the
# classifier writes first and what every other language falls back to, so a missing
# translation costs a reader the wrong language, never a blank card.
SUMMARY_LANGS = ("ru", "en", "uz")
_NLP_FIELDS = ("relevant", "relevance_score", "type", "tone", "tone_score",
               "impact", "direction", "reason", "model")


def record_news_usage(record: dict[str, Any]) -> int:
    """Persist one collector usage record, idempotently by ``run_id``."""
    run_id = str(record.get("run_id") or "").strip()
    if not run_id:
        raise ValueError("news usage record requires run_id")
    fields = (
        "run_id", "mode", "started_at", "finished_at", "model", "calls",
        "prompt_tokens", "completion_tokens", "cached_input_tokens", "total_tokens",
        "subscription_tokens", "codex_before_pct", "codex_after_pct", "codex_delta_pct",
        "codex_resets_at", "fetched", "classified", "relevant", "pushed", "status",
    )
    values = [record.get(field) for field in fields]
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            conn.execute(
                f"""
                INSERT INTO news_usage_runs ({', '.join(fields)})
                VALUES ({', '.join('?' for _ in fields)})
                ON CONFLICT(run_id) DO UPDATE SET
                    mode=excluded.mode,
                    finished_at=excluded.finished_at,
                    model=excluded.model,
                    calls=excluded.calls,
                    prompt_tokens=excluded.prompt_tokens,
                    completion_tokens=excluded.completion_tokens,
                    cached_input_tokens=excluded.cached_input_tokens,
                    total_tokens=excluded.total_tokens,
                    subscription_tokens=excluded.subscription_tokens,
                    codex_before_pct=excluded.codex_before_pct,
                    codex_after_pct=excluded.codex_after_pct,
                    codex_delta_pct=excluded.codex_delta_pct,
                    codex_resets_at=excluded.codex_resets_at,
                    fetched=excluded.fetched,
                    classified=excluded.classified,
                    relevant=excluded.relevant,
                    pushed=excluded.pushed,
                    status=excluded.status
                """,
                values,
            )
        return 1
    finally:
        conn.close()

# --------------------------------------------------------------------------- #
# feed ranking (TZ §3.11: the page promises news SORTED by likely price impact,
# so the read path ranks — it does not just order by date)
# --------------------------------------------------------------------------- #
_IMPACT_WEIGHT = {"high": 1.0, "medium": 0.65, "low": 0.35, "none": 0.1}
# An issuer-specific filing or corporate event outranks generic macro copy on a platform
# whose users hold these ~93 issuers; the model's own `impact` carries the rest.
_TYPE_WEIGHT = {"financial_report": 1.0, "corporate_event": 1.0, "regulatory": 0.8,
                "market": 0.6}
# Sources whose relevance is established before the model sees them, so the noise floor must
# not drop their items: openinfo filings are news because the issuer filed them, and a rating
# agency's item only reaches us if the collector's url_filter already matched an issuer of ours
# or the sovereign. Rating actions are rare and market-moving — losing one to a 0.29 score would
# hurt far more than admitting the occasional dull affirmation. Sources read whole (napp,
# thediplomat) are NOT here: nothing has vouched for their items before the model reads them.
_AUTHORITATIVE_SOURCES = {"openinfo_facts", "moodys", "fitch", "spglobal"}
# Sources whose headline is not the publisher's sentence but a URL slug we un-hyphenated
# (``title_from: "slug"`` in the registry, because these publishers ship no readable feed).
# A slug has lost the case, the punctuation and — critically — the rating notch, since '+'
# and '-' do not survive it. Machine translation cannot recover any of that and does not
# degrade gracefully on it: measured 2026-07-29, "fitch affirms uzbekistan at bb outlook
# stable" comes back as "fitch подтвердило ПРОГНОЗ по Узбекистану на уровне bb стабильный" —
# Fitch affirmed the RATING, and the outlook being stable is a separate fact. On the same
# engine, real prose ("Central Asia Weighs Its Options as Great Power Competition
# Intensifies") translates cleanly. So the rule is not "don't translate English", it is
# "don't translate a headline the publisher never wrote": these items keep ``summary_ru``
# and their original wording, and the read path marks them ``translatable: False`` so no
# client can decide otherwise.
_SLUG_TITLE_SOURCES = {"moodys", "fitch"}
# Half-life of the recency decay: a story is worth half as much after this many hours.
_RANK_HALF_LIFE_H = float(os.getenv("NEWS_RANK_HALF_LIFE_H", "36"))
# Items the model marked relevant but scored below this are dropped as noise. Measured
# 2026-07-25 on real rows: genuinely relevant items scored 0.60-0.85, rejected ones
# 0.00-0.10, so this sits in an empty band. Set to 0 to disable the floor.
_MIN_RELEVANCE = float(os.getenv("NEWS_MIN_RELEVANCE", "0.3"))
# Jaccard similarity above which two items are treated as the same story from different
# outlets. Measured against the title AND our own summary_ru (see _dedupe_stories for why
# the summary is the stronger signal). 0 disables cross-source de-duplication.
# 0.55, from the 2026-08-11 audit of 200 served cards: every observed false pair (two
# «Узбекистан и X обсудили проекты» meetings, a deposit-tax vs a carbon-tax proposal) sat
# at ≤ 0.42, and the closest pair that is genuinely two stories — the ЦБ and the Институт
# фискального анализа each commenting on the same tax idea — scored 0.53. True duplicates
# run 0.55–1.0. The band 0.42–0.55 still holds real duplicates (a retold headline shares
# fewer words than a copied one); they are the price of never merging two real stories.
_DEDUP_SIMILARITY = float(os.getenv("NEWS_DEDUP_SIMILARITY", "0.55"))
# The band below the threshold where a retelling can still hide (headline rewritten, only
# the gist shared). Overlap alone cannot split this band — see _DEDUP_BAND's corroboration
# rule in _dedupe_stories. 0 disables the band.
_DEDUP_BAND = float(os.getenv("NEWS_DEDUP_BAND", "0.40"))
# 72h, not 48: the same CBU reserves release was carded by two outlets 66h apart (weekend
# in between), while genuinely recurring same-title items (spot's weekly «какие банки
# работают в выходные») sit ≥ 160h apart — the window has room on both sides.
_DEDUP_WINDOW_H = float(os.getenv("NEWS_DEDUP_WINDOW_H", "72"))
# Summary similarity is only trusted when both summaries carry at least this many
# significant words: two four-word summaries can collide on phrasing alone.
_DEDUP_MIN_SUMMARY_WORDS = 5
# The integer part of every figure an item states, title + summary: «64,34 млрд» and
# «$64,3 млрд» both say 64. Fragments after the decimal separator are NOT tokens — \d+
# alone would read «64,34» as a 64 and a 34, and the 34 could match anything.
_NUMBER_RE = re.compile(r"\d+(?:[.,]\d+)?")
# Below the band, a retelling can still be told apart by its figures alone, when it quotes
# TWO of them that are distinctive. Measured 2026-10-13: the Uzbekistan Airways fare cut
# carded by spot and kun overlapped only 0.30 — Russian inflects every retold word
# (внутренние/внутренних, авиабилеты/авиабилетов) — yet both stated «16 октября» and «20%»,
# and the cards sat side by side, one «негатив» and one «позитив». Over 535 served items
# this band merged exactly two pairs (that one and Uzum's 600 млрд / $50 млн bond
# placement), both true duplicates. Its false candidates shared only a year or a single
# digit, which is why those do not count as figures here. 0 disables the band.
_DEDUP_FIGURES_BAND = float(os.getenv("NEWS_DEDUP_FIGURES_BAND", "0.25"))
_DEDUP_MIN_SHARED_FIGURES = 2
_YEAR_RE = re.compile(r"(?:19|20)\d\d")
# A merged card's tone is the mean of its copies' scores; inside ±this it reads neutral.
# The same band the issuer card colours its 90-day tone by (NewsIssuerContext.jsx).
_TONE_NEUTRAL_BAND = 0.15
_TONE_LABEL_SCORE = {"positive": 0.5, "neutral": 0.0, "negative": -0.5}
# Rating actions are syndicated especially often, and the republished headline may be in a
# different language from the agency original.  Word-overlap cannot connect «Fitch повысило
# рейтинг» with “Fitch Upgrades …”, so keep one small event vocabulary for this factual,
# tightly-scoped case.  A match still requires the same agency, action, tagged issuer and
# publication window below; words such as “improved” alone deliberately do not count.
_RATING_AGENCIES = {
    "fitch": ("fitch",),
    "moodys": ("moody", "moodys"),
    "spglobal": ("spglobal", "standard poor", "s&p"),
}
_RATING_ACTIONS = {
    "upgrade": (
        "upgrade", "upgrades", "upgraded",
        "повысил", "повысила", "повысило", "повысили", "повышен", "повышена",
        "oshirdi", "oshirildi",
    ),
    "downgrade": (
        "downgrade", "downgrades", "downgraded",
        "понизил", "понизила", "понизило", "понизили", "понижен", "понижена",
        "pasaytirdi", "pasaytirildi",
    ),
    "affirm": (
        "affirm", "affirms", "affirmed",
        "подтвердил", "подтвердила", "подтвердило", "подтвердили", "подтвержден",
        "tasdiqladi", "tasdiqlandi",
    ),
}
# Short/function words carry no topical signal, so they must not inflate the overlap.
_STOPWORDS = {
    "в", "на", "и", "с", "по", "за", "из", "к", "у", "о", "об", "от", "до", "для", "не",
    "что", "как", "это", "при", "или", "но", "а", "же", "уже", "еще", "их", "его", "ее",
    "был", "была", "было", "были", "будет", "стал", "стала", "млн", "млрд", "тыс", "года",
    "год", "году", "the", "a", "an", "of", "in", "on", "to", "for", "and", "is", "was",
    "will", "has", "have", "by", "with", "at", "from", "va", "bilan", "uchun", "boldi",
}
_WORD_RE = re.compile(r"[\wЀ-ӿ]+", re.UNICODE)


def _is_web_url(url: str) -> bool:
    """Only http(s) links are stored: the URL becomes a link the reader clicks, and
    a scraped or model-written ``javascript:`` URL would run in their session."""
    try:
        parts = urlsplit(url)
    except ValueError:
        return False
    return parts.scheme.lower() in {"http", "https"} and bool(parts.netloc)


def _validated_tickers(item):
    tickers = sorted({str(t).strip().upper() for t in (item.get('tickers') or []) if str(t).strip()})
    # Filings carry an authoritative org→security join, not a model's guess.
    if item.get('source_id') in disclosure_source_ids():
        return tickers
    return consistent_tickers(item, tickers)


def repair_news_entity_links(*, apply=False):
    """Review, then remove contradictory historical ticker links with the ingest rule.

    Preserve articles, translations and classifications. Removing the stored link
    also removes its contribution to issuer news, recommendations and sentiment.
    """
    if not IDENTITY_TICKERS:
        return []
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            placeholders = ','.join('?' for _ in IDENTITY_TICKERS)
            rows = conn.execute(
                f'''SELECT n.id,n.title,n.snippet,n.source_id,e.ticker FROM news n
                    JOIN news_entities e ON e.news_id=n.id WHERE e.ticker IN ({placeholders})
                    ORDER BY n.id,e.ticker''', tuple(sorted(IDENTITY_TICKERS))).fetchall()
            changes = []
            for row in rows:
                item = {**dict(row), 'tickers': [row['ticker']]}
                if row['ticker'] not in _validated_tickers(item):
                    changes.append({'news_id': row['id'], 'ticker': row['ticker']})
                    if apply:
                        conn.execute('DELETE FROM news_entities WHERE news_id=? AND ticker=?',
                                     (row['id'], row['ticker']))
            return changes
    finally:
        conn.close()


# Writes made here and an editor's decisions: feed_state and decisions.
_writes = _decisions = 0


def _changes_the_feed(write):
    @functools.wraps(write)
    def run(*args, **kwargs):
        global _writes
        try:
            return write(*args, **kwargs)
        finally:
            _writes += 1
    return run


def feed_state() -> str:
    """Changes when a story is added, removed or edited. What another process
    edits without adding a story shows with the next remake (server.news.prepared)."""
    conn = catalogue_storage.get_catalog_conn()
    try:
        row = conn.execute("SELECT (SELECT COUNT(*) FROM news) AS n, (SELECT MAX(id) FROM news) AS last, "
                           "(SELECT COUNT(*) FROM news_nlp) AS judged, (SELECT MAX(classified_at) FROM news_nlp) AS at").fetchone()
    finally:
        conn.close()
    return f"{row['n']}|{row['last']}|{row['judged']}|{row['at']}|{_writes}|{datetime.now():%Y-%m-%d}"


def decisions() -> int:
    """Changes when an editor corrects a story: never shown late."""
    return _decisions


@_changes_the_feed
def _card_of_filing(conn, url: str, documents: list[dict[str, Any]]) -> str:
    """The address of the card this Openinfo filing already has, else ``url``.

    The keyless service numbers a filing one way and the keyed one, which stands in
    during its outages, another; the card's address carries that number. Without
    this the filing would get a second card when the first service comes back.
    """
    import corporate_events

    base, _, number = url.partition("?fact=")
    if not number or conn.execute("SELECT 1 FROM news WHERE url = ?", (url,)).fetchone():
        return url
    public = [re.search(r"/facts/(\d+)/(\d+)$", str(doc.get("source_url") or "")) for doc in documents]
    if number.isdigit():
        others = [f"f-{int(m[1]):02d}-{m[2]}" for m in public if m]
    else:
        corporate_events._schema(conn)
        rows = [conn.execute("SELECT document_json FROM corporate_event_documents WHERE source_url = ?",
                             (doc["source_url"],)).fetchone() for doc, m in zip(documents, public) if m]
        others = [json.loads(row["document_json"]).get("global_fact_id") for row in rows if row]
    for other in filter(None, others):
        known = f"{base}?fact={other}"
        if conn.execute("SELECT 1 FROM news WHERE url = ?", (known,)).fetchone():
            return known
    return url


def upsert_news(items: list[dict[str, Any]]) -> int:
    """Insert/refresh news items with their NLP output and ticker links.

    Each item carries the ``news`` columns plus the classifier output (``relevant``,
    ``type``, ``tone``, ``tone_score``, ``impact``, ``direction``, ``sectors``,
    ``reason``, ``model``) and a ``tickers`` list. Dedup is by ``url``.
    """
    if not items:
        return 0
    conn = catalogue_storage.get_catalog_conn()
    written = 0
    with conn:
        for it in items:
            url = (it.get("url") or "").strip()
            if not url or not (it.get("title") or "").strip():
                continue
            if not _is_web_url(url):
                logger.warning("news: skipping item with a non-web url %r", url[:120])
                continue
            if it.get("source_id") in disclosure_source_ids():
                url = _card_of_filing(conn, url, it.get("disclosure_documents") or [])
            cur = conn.execute(
                """
                INSERT INTO news (url, source, source_id, lang, title, snippet, summary_ru,
                                  summary_en, summary_uz,
                                  image_url, published_at, coverage_weight, collected_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
                ON CONFLICT(url) DO UPDATE SET
                    title           = excluded.title,
                    snippet         = excluded.snippet,
                    summary_ru      = excluded.summary_ru,
                    -- COALESCE, unlike summary_ru: a re-push that could not produce a
                    -- translation must not wipe one an earlier run (or the backfill)
                    -- already wrote.
                    summary_en      = COALESCE(NULLIF(excluded.summary_en, ''), news.summary_en),
                    summary_uz      = COALESCE(NULLIF(excluded.summary_uz, ''), news.summary_uz),
                    image_url       = COALESCE(excluded.image_url, news.image_url),
                    published_at    = COALESCE(excluded.published_at, news.published_at),
                    coverage_weight = excluded.coverage_weight
                """,
                (url, it.get("source", ""), it.get("source_id"), it.get("lang"),
                 it.get("title", "").strip(), it.get("snippet"), it.get("summary_ru"),
                 it.get("summary_en"), it.get("summary_uz"),
                 it.get("image_url"), it.get("published_at"), float(it.get("coverage_weight") or 0.5)),
            )
            row = conn.execute("SELECT id FROM news WHERE url = ?", (url,)).fetchone()
            if row is None:
                continue
            news_id = row["id"]
            if it.get("source_id") in disclosure_source_ids() and it.get("disclosure_documents"):
                import corporate_events
                corporate_events.save_documents(it["disclosure_documents"], conn=conn)
            regions = news_regions.known_codes(it.get("regions"))
            # A region the story's words do not name may be right, but somebody should look.
            review = None if regions is None else int(bool(set(regions) - news_regions.regions_named(it)))
            conn.execute(
                """
                INSERT INTO news_nlp (news_id, relevant, relevance_score, type, tone,
                                      tone_score, impact, direction, sectors_json, reason, model,
                                      topic, regions_json, regions_review, classified_at)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
                ON CONFLICT(news_id) DO UPDATE SET
                    relevant=excluded.relevant, relevance_score=excluded.relevance_score,
                    type=excluded.type, tone=excluded.tone, tone_score=excluded.tone_score,
                    impact=excluded.impact, direction=excluded.direction,
                    sectors_json=excluded.sectors_json, reason=excluded.reason,
                    model=excluded.model, topic=excluded.topic,
                    -- A run that did not decide the region keeps the one already decided.
                    -- The regions_edit* columns are the editor's and are not written here.
                    regions_json=COALESCE(excluded.regions_json, news_nlp.regions_json),
                    regions_review=COALESCE(excluded.regions_review, news_nlp.regions_review),
                    classified_at=datetime('now')
                """,
                (news_id, 1 if it.get("relevant") else 0, it.get("relevance_score"),
                 it.get("type"), it.get("tone"), it.get("tone_score"), it.get("impact"),
                 it.get("direction"), json.dumps(it.get("sectors") or [], ensure_ascii=False),
                 it.get("reason"), it.get("model"), it.get("topic"),
                 None if regions is None else json.dumps(regions), review),
            )
            conn.execute("DELETE FROM news_entities WHERE news_id = ?", (news_id,))
            for ticker in _validated_tickers(it):
                if ticker in DELISTED_TICKERS:
                    # The issuer has no page on the site any more, so the chip would
                    # link nowhere. The story itself is kept — only the tag is dropped.
                    continue
                conn.execute(
                    "INSERT INTO news_entities (news_id, ticker) VALUES (?,?) "
                    "ON CONFLICT DO NOTHING",
                    (news_id, ticker),
                )
            written += 1
    conn.close()
    return written


def existing_urls(urls: list[str]) -> set[str]:
    """Return the subset of ``urls`` already stored — so the collector skips
    re-classifying (and re-paying for) items it has already processed."""
    urls = [u for u in urls if u]
    if not urls:
        return set()
    conn = catalogue_storage.get_catalog_conn()
    found: set[str] = set()
    # Chunk to stay under SQLite's variable limit.
    for i in range(0, len(urls), 400):
        chunk = urls[i:i + 400]
        placeholders = ",".join("?" * len(chunk))
        rows = conn.execute(
            f"SELECT url FROM news WHERE url IN ({placeholders})", chunk
        ).fetchall()
        found.update(r["url"] for r in rows)
    conn.close()
    return found


def rows_without_image(*, limit: int = 40, days: int = 90) -> list[dict[str, Any]]:
    """Stored items that still have no preview image — backfill candidates.

    Feed-visible items first (``relevant``, then newest): the per-run fetch cap should
    be spent on the cards users actually see, not on items filtered out as off-topic.
    """
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """
        SELECT n.id, n.url, n.source_id FROM news n
        LEFT JOIN news_nlp p ON p.news_id = n.id
        WHERE (n.image_url IS NULL OR n.image_url = '')
          AND (n.published_at IS NULL OR n.published_at >= datetime('now', ?))
        ORDER BY COALESCE(p.relevant, 0) DESC, COALESCE(n.published_at, n.collected_at) DESC
        LIMIT ?
        """,
        (f"-{int(days)} days", max(1, min(limit, 500))),
    ).fetchall()
    conn.close()
    return [{"id": r["id"], "url": r["url"], "source_id": r["source_id"]} for r in rows]


def image_urls_for(urls: list[str]) -> dict[str, str]:
    """url → stored ``image_url`` for those we already have one for, so a backfill
    re-run pushes what is already known instead of re-fetching the page."""
    urls = [u for u in urls if u]
    if not urls:
        return {}
    conn = catalogue_storage.get_catalog_conn()
    found: dict[str, str] = {}
    for i in range(0, len(urls), 400):
        chunk = urls[i:i + 400]
        placeholders = ",".join("?" * len(chunk))
        rows = conn.execute(
            f"SELECT url, image_url FROM news "
            f"WHERE url IN ({placeholders}) AND image_url IS NOT NULL AND image_url <> ''",
            chunk,
        ).fetchall()
        found.update({r["url"]: r["image_url"] for r in rows})
    conn.close()
    return found


@_changes_the_feed
def set_image_urls(images: dict[str, str], *, replace: bool = False) -> int:
    """Fill in ``image_url`` for stored rows that have none; return rows changed.

    Image-only updates come through here, never ``upsert_news``: that path also writes
    ``news_nlp``, so an image-only record would reset the item's classification (and
    with ``relevant`` gone, drop it out of the feed).

    ``replace=True`` is the one case where an existing image is overwritten: the collector's
    upgrade pass, which swaps a feed's thumbnail for the full-size original behind it (uza.uz
    ships 320px in RSS and keeps 1024px one filename away). The caller has already verified
    the replacement exists and is an image, and the update is still a no-op when the row
    already holds it.
    """
    if not images:
        return 0
    conn = catalogue_storage.get_catalog_conn()
    changed = 0
    where = "" if replace else " AND (image_url IS NULL OR image_url = '')"
    with conn:
        for url, img in images.items():
            if not url or not img:
                continue
            cur = conn.execute(
                f"UPDATE news SET image_url = ? WHERE url = ?{where} "
                "AND COALESCE(image_url, '') <> ?",
                (img, url, img),
            )
            changed += cur.rowcount
    conn.close()
    return changed


def rows_with_upgradable_image(*, days: int = 90, limit: int = 500) -> list[dict[str, Any]]:
    """Stored rows that have an image — candidates for the thumbnail-to-original swap.

    Which of them can actually be upgraded is the collector's business (the rules live in the
    source registry); this only supplies the rows and their current image.
    """
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """
        SELECT n.url, n.source_id, n.image_url FROM news n
        WHERE COALESCE(n.image_url, '') <> ''
          AND (n.published_at IS NULL OR n.published_at >= datetime('now', ?))
        ORDER BY COALESCE(n.published_at, n.collected_at) DESC
        LIMIT ?
        """,
        (f"-{int(days)} days", max(1, min(limit, 2000))),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def rows_missing_translations(*, limit: int = 60, days: int = 90) -> list[dict[str, Any]]:
    """Stored items that have a Russian summary but not an English or Uzbek one.

    These are rows collected before the classifier wrote all three. Feed-visible items first
    (``relevant``, then newest), for the same reason the image backfill orders that way: the
    per-run budget should be spent on cards users actually see.
    """
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """
        SELECT n.url, n.title, n.summary_ru, n.summary_en, n.summary_uz
        FROM news n LEFT JOIN news_nlp p ON p.news_id = n.id
        WHERE COALESCE(n.summary_ru, '') <> ''
          AND (COALESCE(n.summary_en, '') = '' OR COALESCE(n.summary_uz, '') = '')
          AND (n.published_at IS NULL OR n.published_at >= datetime('now', ?))
        ORDER BY COALESCE(p.relevant, 0) DESC, COALESCE(n.published_at, n.collected_at) DESC
        LIMIT ?
        """,
        (f"-{int(days)} days", max(1, min(limit, 500))),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


@_changes_the_feed
def set_translations(translations: dict[str, dict[str, str]]) -> int:
    """Fill ``summary_en`` / ``summary_uz`` on stored rows; return rows changed.

    A partial update for the same reason as :func:`set_image_urls`: ``upsert_news`` also
    writes ``news_nlp``, so a translation-only record would reset the item's classification
    and drop it out of the feed. Only writes where the column is still empty, so a re-run is
    free and can never overwrite a translation the classifier itself produced.
    """
    if not translations:
        return 0
    conn = catalogue_storage.get_catalog_conn()
    changed = 0
    with conn:
        for url, langs in translations.items():
            if not url or not isinstance(langs, dict):
                continue
            for code in ("en", "uz"):
                text = (langs.get(code) or "").strip()
                if not text:
                    continue
                cur = conn.execute(
                    f"UPDATE news SET summary_{code} = ? "
                    f"WHERE url = ? AND COALESCE(summary_{code}, '') = ''",
                    (text, url),
                )
                changed += cur.rowcount
    conn.close()
    return changed


def rows_without_detail(*, limit: int = 20, days: int = 30,
                        source_ids: list[str] | None = None,
                        include_existing: bool = False,
                        oldest_first: bool = False) -> list[dict[str, Any]]:
    """Feed-visible items for the detail pass's work list.

    Relevant rows only. ``source_ids`` narrows it to selected sources. ``include_existing``
    is reserved for an explicit source refresh after its extractor improves; normal daily
    runs still select empty detail columns only.

    ``oldest_first`` exists because newest-first ALONE starves the backlog. The pass has a
    per-run cap; while the cap is below the day's inflow, a newest-first work list picks
    today's items every run and yesterday's are pushed down for good. Measured on the live
    feed: 148 items eligible for a long read, 18 written, and all eighteen from the last two
    days — three weeks of stories that would never have been reached. The caller spends part
    of each run from this end so the tail drains.
    """
    conn = catalogue_storage.get_catalog_conn()
    q = ["SELECT n.url, n.title, n.source_id, n.snippet, n.summary_ru",
         "FROM news n JOIN news_nlp p ON p.news_id = n.id",
         "WHERE p.relevant = 1"]
    if not include_existing:
        q.append("AND COALESCE(n.detail_ru, '') = ''")
    q.append("AND (n.published_at IS NULL OR n.published_at >= datetime('now', ?))")
    params: list[Any] = [f"-{int(days)} days"]
    ours, ids = _only_our_market()
    q.append(ours)
    params.extend(ids)
    if source_ids:
        q.append(f"AND n.source_id IN ({','.join('?' * len(source_ids))})")
        params.extend(source_ids)
    q.append("ORDER BY COALESCE(n.published_at, n.collected_at) "
             + ("ASC" if oldest_first else "DESC") + " LIMIT ?")
    params.append(max(1, min(limit, 200)))
    rows = conn.execute(" ".join(q), params).fetchall()
    conn.close()
    return [dict(r) for r in rows]


@_changes_the_feed
def set_details(details: dict[str, dict[str, str]], *, replace: bool = False) -> int:
    """Write the long read on stored rows; return rows changed.

    Partial, like :func:`set_translations` and for the same reason: ``upsert_news`` rewrites
    ``news_nlp`` too, so a detail-only record would reset the classification and drop the item
    out of the feed. Normal calls only fill empty columns. ``replace`` is reserved for an
    explicit one-source migration after its extractor improves.
    """
    if not details:
        return 0
    conn = catalogue_storage.get_catalog_conn()
    changed = 0
    with conn:
        for url, langs in details.items():
            if not url or not isinstance(langs, dict):
                continue
            # A stored long read in the wrong alphabet is replaced as a whole, all three
            # languages together, like an empty one would be filled.
            replace_url = replace or _has_wrong_script_detail(conn, url)
            for code in SUMMARY_LANGS:
                text = (langs.get(code) or "").strip()
                if not text:
                    continue
                where = "WHERE url = ?" if replace_url else \
                    f"WHERE url = ? AND COALESCE(detail_{code}, '') = ''"
                cur = conn.execute(f"UPDATE news SET detail_{code} = ? {where}", (text, url))
                changed += cur.rowcount
    conn.close()
    return changed


def _has_wrong_script_detail(conn: Any, url: str) -> bool:
    row = conn.execute("SELECT detail_ru, detail_en, detail_uz FROM news WHERE url = ?",
                       (url,)).fetchone()
    if row is None:
        return False
    return any((row[i] or "").strip() and not _stored_detail(row[i], code)
               for i, code in enumerate(SUMMARY_LANGS))


def detail_for(item: dict[str, Any], lang: str) -> str:
    """The stored long read in ``lang``, falling back to Russian, then to "".

    Same pivot rule as :func:`summary_for`: Russian is what always exists, so a reader in
    another language gets the wrong language rather than an empty page.
    """
    if lang in SUMMARY_LANGS:
        text = _stored_detail(item.get(f"detail_{lang}"), lang)
        if text:
            return text
    return _stored_detail(item.get("detail_ru"), "ru")


def _stored_detail(text: Any, lang: str) -> str:
    """A stored long read, or "" when it is in the wrong alphabet.

    Rows written before news_classifier checked the script can hold Russian transliterated
    into Latin (/news story "Саратовская область и Узбекистан…", 2026-10-10). Treated as
    absent, they drop out of ``has_detail``, the next detail pass writes them again, and
    :func:`set_details` lets that write replace them.
    """
    text = str(text or "").strip()
    return text if news_lang.in_own_script(text, lang) else ""


@_changes_the_feed
def set_snippets(snippets: dict[str, str]) -> int:
    """Replace ``news.snippet`` on already-stored rows; return rows changed.

    The same reasoning as :func:`set_image_urls`, and the same reason it is not
    ``upsert_news``: that path also writes ``news_nlp``, so a snippet-only record would reset
    the item's classification and drop it out of the feed. Unlike images this DOES overwrite,
    because the whole point is to replace a bare "Существенный факт №21" with the filing's
    actual figures — but only ever with a longer text, so a re-run cannot shrink a row back.
    """
    if not snippets:
        return 0
    conn = catalogue_storage.get_catalog_conn()
    changed = 0
    with conn:
        for url, text in snippets.items():
            if not url or not text:
                continue
            cur = conn.execute(
                "UPDATE news SET snippet = ? "
                "WHERE url = ? AND LENGTH(COALESCE(snippet, '')) < LENGTH(?)",
                (text, url, text),
            )
            changed += cur.rowcount
    conn.close()
    return changed


def delete_failed_classifications(*, limit: int = 1000) -> dict[str, Any]:
    """Drop items whose classification failed, so the collector can retry them.

    A failed classification (no API key, quota, outage) is stored as ``relevant = 0``:
    invisible in the feed, yet its URL makes ``existing_urls`` treat the item as done —
    permanently blocking a re-classification. Deleting the row is the retry: the source
    feed serves the item again on the next run. Only rows whose reason is exactly
    ``classification_failed`` are touched; a genuine "not market-relevant" verdict carries
    a real reason string and is left alone.
    """
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """
        SELECT n.id, n.source_id FROM news n JOIN news_nlp p ON p.news_id = n.id
        WHERE p.reason = 'classification_failed' LIMIT ?
        """,
        (max(1, min(limit, 5000)),),
    ).fetchall()
    ids = [r["id"] for r in rows]
    by_source: dict[str, int] = {}
    for r in rows:
        key = r["source_id"] or "?"
        by_source[key] = by_source.get(key, 0) + 1
    # ON DELETE CASCADE is declared and foreign_keys is ON, but the children are removed
    # explicitly so this stays correct on any connection.
    with conn:
        for i in range(0, len(ids), 400):
            chunk = ids[i:i + 400]
            placeholders = ",".join("?" * len(chunk))
            conn.execute(f"DELETE FROM news_entities WHERE news_id IN ({placeholders})", chunk)
            conn.execute(f"DELETE FROM news_nlp WHERE news_id IN ({placeholders})", chunk)
            conn.execute(f"DELETE FROM news WHERE id IN ({placeholders})", chunk)
    conn.close()
    return {"deleted": len(ids), "by_source": by_source}


def delete_rejected_from_source(source_id: str, *, days: int = 60,
                                limit: int = 1000) -> dict[str, Any]:
    """Drop one source's REJECTED rows so the next run fetches and judges them again.

    A verdict is stored so we never pay to classify the same item twice, which also means a
    gate that was wrong stays wrong for as long as the row lives. When the gate itself
    changes — a source gains ``skip_triage_filter``, an authoritative source stops being
    overridable by the model — the items it already buried are exactly the ones the change
    was for, and nothing re-reads them on its own.

    Only ``relevant = 0`` rows are touched: a published card is never withdrawn by this, and
    an item that stays uninteresting simply gets the same verdict again next run (one
    classification, once). Bounded by ``days`` so it cannot walk the whole archive.
    """
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """
        SELECT n.id FROM news n JOIN news_nlp p ON p.news_id = n.id
        WHERE n.source_id = ? AND COALESCE(p.relevant, 0) = 0
          AND COALESCE(n.published_at, n.collected_at) >= datetime('now', ?)
        LIMIT ?
        """,
        (source_id, f"-{int(days)} days", max(1, min(limit, 5000))),
    ).fetchall()
    ids = [r["id"] for r in rows]
    with conn:
        for i in range(0, len(ids), 400):
            chunk = ids[i:i + 400]
            placeholders = ",".join("?" * len(chunk))
            conn.execute(f"DELETE FROM news_entities WHERE news_id IN ({placeholders})", chunk)
            conn.execute(f"DELETE FROM news_nlp WHERE news_id IN ({placeholders})", chunk)
            conn.execute(f"DELETE FROM news WHERE id IN ({placeholders})", chunk)
    conn.close()
    return {"source_id": source_id, "deleted": len(ids)}


def summary_for(item: dict[str, Any], lang: str) -> str:
    """The stored summary in ``lang``, falling back to Russian, then to "".

    Russian is the pivot: it is what the classifier writes first, and a row collected before
    the other two columns existed has only that. Falling back keeps a card readable in the
    wrong language rather than empty, which is the better failure.
    """
    if lang in SUMMARY_LANGS:
        text = (item.get(f"summary_{lang}") or "").strip()
        if text:
            return text
    return (item.get("summary_ru") or "").strip()


def headline_for(item: dict[str, Any], lang: str) -> str | None:
    """A headline in ``lang`` for an item whose own headline is in another language — else None.

    Nothing is translated on this path. What we already have is the classifier's own
    one-or-two-sentence summary, written in all three UI languages in the same call that
    classified the item, which until now sat as small print underneath a headline the reader
    could not read. Promoting it to the headline costs no call and puts our own text on the
    card instead of the source's.

    An item counts as foreign when its own language is not the reader's — so on the English
    site a Russian headline needs this exactly as much as an English one does on the Russian
    site. Returns None when the item is already in the reader's language, or when we have no
    summary to promote (the caller then keeps the original rather than blanking the card).

    Deliberately NOT a phrase-table translation of the rating agencies' headlines, formulaic
    though those are ("fitch affirms uzbekistan at bb outlook stable" and a few dozen
    variants). Their headline reaches us through the URL slug, and a slug has already lost
    the notch — '+' and '-' do not survive it — so a template would print «BB» where the
    action actually said "BB-". A fabricated rating notch stated in confident Russian is a
    much worse failure than an English headline, so the original wording stays authoritative
    and the card shows it as attribution.
    """
    item_lang = item.get("lang")
    if not item_lang or item_lang == lang:
        return None
    return summary_for(item, lang) or None


def _row_to_item(r: Any) -> dict[str, Any]:
    keys = r.keys()
    item = {
        "id": r["id"], "url": r["url"], "source": r["source"], "source_id": r["source_id"],
        # Read from the text, not from the stored column: that column is only as good as the
        # source's declared language was on the day the row was written, so detecting here
        # also corrects rows collected before per-item detection existed.
        "lang": news_lang.detect_lang(r["title"], r["snippet"]) or r["lang"],
        "title": r["title"], "snippet": r["snippet"],
        "summary_ru": r["summary_ru"],
        # Absent on a row read back through an old SELECT list, and absent on rows collected
        # before the columns existed — both mean "no translation", not an error.
        "summary_en": r["summary_en"] if "summary_en" in keys else None,
        "summary_uz": r["summary_uz"] if "summary_uz" in keys else None,
        # Whether this item HAS a long read, not the text of it: three languages of
        # multi-paragraph prose is ~5KB per item, and the feed returns up to 200. The text
        # itself is added by get_news_item, which serves exactly one story.
        "has_detail": bool("detail_ru" in keys and _stored_detail(r["detail_ru"], "ru")),
        "image_url": r["image_url"], "published_at": r["published_at"],
        "type": r["type"], "tone": r["tone"], "tone_score": r["tone_score"],
        "impact": r["impact"], "direction": r["direction"],
        "sectors": json.loads(r["sectors_json"]) if r["sectors_json"] else [],
        "topic": r["topic"] if "topic" in keys else None,
        "relevance_score": r["relevance_score"] if "relevance_score" in keys else None,
        "coverage_weight": r["coverage_weight"] if "coverage_weight" in keys else None,
        "tickers": ([t for t in (r["tickers_csv"] or "").split(",") if t]
                    if "tickers_csv" in keys else []),
    }
    # One field per UI language rather than a `?lang=` parameter on the endpoint: the feed is
    # served to all three from one cached response, and the client already knows which
    # language it is rendering. `title_ru` keeps its name — it is what the frontend reads.
    item["title_ru"] = headline_for(item, "ru")
    item["title_en"] = headline_for(item, "en")
    item["title_uz"] = headline_for(item, "uz")
    # Whether a client may put this headline through a machine translator (the browser's
    # own, on-device one). A property of the HEADLINE, not of any one reader's language:
    # which direction needs translating depends on who is looking, and the client knows that
    # from `lang`. What the server settles is whether the text is the publisher's own prose
    # at all — see _SLUG_TITLE_SOURCES for why the rating agencies are excluded here rather
    # than in the UI.
    item["translatable"] = bool(item["lang"]) and item["source_id"] not in _SLUG_TITLE_SOURCES
    item["category"] = news_category(item)
    return item


def _parse_dt(value: Any) -> datetime | None:
    """Stored timestamps come in both 'YYYY-MM-DDTHH:MM:SS' (feeds, filings) and
    'YYYY-MM-DD HH:MM:SS' (collected_at) shapes; dates alone also occur."""
    if not value:
        return None
    text = str(value).replace("T", " ").strip()
    for fmt, width in (("%Y-%m-%d %H:%M:%S", 19), ("%Y-%m-%d", 10)):
        try:
            return datetime.strptime(text[:width], fmt)
        except ValueError:
            continue
    return None


def _title_words(title: str | None) -> set[str]:
    return {w for w in (m.group(0).lower() for m in _WORD_RE.finditer(title or ""))
            if len(w) > 3 and w not in _STOPWORDS}


def rank_score(item: dict[str, Any], now: datetime | None = None) -> float:
    """How prominently this item deserves to sit in the feed, in 0..1.

    Quality is the model's estimated price impact and its own relevance score, weighted by
    how authoritative the source is and whether the item names an issuer we cover; that is
    then decayed by age, because a stale high-impact story is still stale. Deterministic and
    pure, so the ordering is explainable and testable.
    """
    now = now or datetime.now()
    impact = _IMPACT_WEIGHT.get((item.get("impact") or "none"), 0.1)
    relevance = max(0.0, min(float(item.get("relevance_score") or 0.0), 1.0))
    source = max(0.0, min(float(item.get("coverage_weight") or 0.5), 1.0))
    type_w = _TYPE_WEIGHT.get((item.get("type") or "market"), 0.6)
    names_issuer = 1.0 if item.get("tickers") else 0.0
    quality = (0.38 * impact + 0.27 * relevance + 0.15 * source
               + 0.12 * type_w + 0.08 * names_issuer)
    published = _parse_dt(item.get("published_at"))
    age_h = max((now - published).total_seconds() / 3600.0, 0.0) if published else 24.0
    decay = 0.5 ** (age_h / _RANK_HALF_LIFE_H) if _RANK_HALF_LIFE_H > 0 else 1.0
    return round(quality * decay, 6)


def _drop_noise(items: list[dict[str, Any]], min_relevance: float) -> list[dict[str, Any]]:
    """Skip items the classifier passed as relevant but scored as barely so.

    Issuer filings are exempt: a disclosure is news because the issuer filed it, whatever
    score a model puts on 'change in the list of affiliated persons'.
    """
    if min_relevance <= 0:
        return items
    kept = []
    for it in items:
        if it.get("source_id") in _AUTHORITATIVE_SOURCES or _off_market(it):
            kept.append(it)
            continue
        if float(it.get("relevance_score") or 0.0) >= min_relevance:
            kept.append(it)
    if len(kept) != len(items):
        logger.info("news feed: dropped %d low-relevance item(s) below %.2f",
                    len(items) - len(kept), min_relevance)
    return kept


def _jaccard(a: set[str], b: set[str]) -> float:
    union = a | b
    return len(a & b) / len(union) if union else 0.0


def _number_tokens(it: dict[str, Any]) -> set[str]:
    """The integer parts of the figures an item states, title + summary."""
    text = f"{it.get('title') or ''} {it.get('summary_ru') or ''}"
    return {m.group(0).split(",")[0].split(".")[0] for m in _NUMBER_RE.finditer(text)}


def _rating_event_signature(it: dict[str, Any]) -> tuple[str, str, frozenset[str]] | None:
    """A language-independent identity for one issuer-specific rating action.

    This is intentionally narrower than general semantic de-duplication.  Rating stories
    have a named agency and a small, objective action vocabulary; requiring a shared tagged
    ticker prevents two same-day Fitch actions concerning different issuers from merging.
    """
    text = " ".join(str(it.get(field) or "") for field in (
        "source_id", "source", "title", "summary_ru", "summary_en", "summary_uz"
    )).lower().replace("’", "'").replace("ʻ", "'").replace("ʼ", "'")
    agency = next((key for key, markers in _RATING_AGENCIES.items()
                   if any(marker in text for marker in markers)), None)
    action = next((key for key, markers in _RATING_ACTIONS.items()
                   if any(re.search(rf"(?<!\w){re.escape(marker)}(?!\w)", text)
                          for marker in markers)), None)
    tickers = frozenset(str(ticker).strip().upper()
                        for ticker in (it.get("tickers") or []) if str(ticker).strip())
    if not agency or not action or not tickers:
        return None
    return agency, action, tickers


def _story_key(it: dict[str, Any]) -> tuple[Any, ...]:
    """What :func:`_same_story` compares, computed once per item."""
    s_words = _title_words(it.get("summary_ru"))
    if len(s_words) < _DEDUP_MIN_SUMMARY_WORDS:
        s_words = set()
    numbers = _number_tokens(it)
    figures = {n for n in numbers if len(n) > 1 and not _YEAR_RE.fullmatch(n)}
    return (_title_words(it.get("title")), s_words, numbers, figures,
            _parse_dt(it.get("published_at")), _rating_event_signature(it),
            (str(it.get("source_id") or ""), str(it.get("title") or "").strip().casefold()))


def _same_story(a: tuple[Any, ...], b: tuple[Any, ...], threshold: float) -> bool:
    """Whether two :func:`_story_key` s are one story; the rules are on _dedupe_stories."""
    a_t, a_s, a_nums, a_figs, a_when, a_rating, (a_source, a_title) = a
    b_t, b_s, b_nums, b_figs, b_when, b_rating, (b_source, b_title) = b
    if a_when and b_when and abs((a_when - b_when).total_seconds()) / 3600.0 > _DEDUP_WINDOW_H:
        return False
    # An agency published whole files the dollar, the euro and the yuan in one sentence each:
    # of its own stories only the same headline is the same story.
    if a_source == b_source and a_title != b_title and a_source in publish_all_source_ids():
        return False
    if a_rating and b_rating and a_rating[:2] == b_rating[:2] and a_rating[2] & b_rating[2]:
        return True
    # One publisher words its headlines to a template («Президент Узбекистана встретился с …»),
    # so between two of its own stories a similar headline proves nothing: it takes the same
    # headline or a similar summary.
    templated = a_source and a_source == b_source and a_title != b_title and a_s and b_s
    score = _jaccard(a_t, b_t) if a_t and b_t and not templated else 0.0
    if a_s and b_s:
        score = max(score, _jaccard(a_s, b_s))
    return (score >= threshold
            or (0 < _DEDUP_BAND <= score and bool(a_nums & b_nums))
            or (0 < _DEDUP_FIGURES_BAND <= score
                and len(a_figs & b_figs) >= _DEDUP_MIN_SHARED_FIGURES))


def _reconcile_tone(item: dict[str, Any], copies: list[dict[str, Any]]) -> dict[str, Any]:
    """The one tone a story shows, whichever of its copies is the card.

    Each copy was classified on its own, and one event can read «позитив» from one outlet's
    wording and «негатив» from another's. When the copies agree, the card keeps its own
    reading; when they disagree, it shows their mean score — so the badge no longer depends
    on which copy happened to rank first — and a direction they disagree on is «mixed».
    Returns a new dict; the rows passed in are not touched.
    """
    group = [item, *copies]
    if len({it.get("tone") for it in group}) < 2:
        return item
    scores = [float(it["tone_score"]) if isinstance(it.get("tone_score"), (int, float))
              else _TONE_LABEL_SCORE.get(str(it.get("tone")), 0.0) for it in group]
    mean = sum(scores) / len(scores)
    tone = ("positive" if mean > _TONE_NEUTRAL_BAND
            else "negative" if mean < -_TONE_NEUTRAL_BAND else "neutral")
    directions = {it.get("direction") for it in group}
    return {**item, "tone": tone, "tone_score": round(mean, 2),
            "direction": directions.pop() if len(directions) == 1 else "mixed"}


# Whose word on a story's region counts for more.
_DECIDED_BY = {"rules": 1, "ai": 2, "editor": 3}


def _reconcile_regions(item: dict[str, Any], copies: list[dict[str, Any]]) -> dict[str, Any]:
    """The regions of a merged story: an editor's word on any copy, else the classifier's.

    Items that carry no decision (every reader but the region feed, filings, the regulator)
    come back as they are.
    """
    mine = _DECIDED_BY.get(item.get("_decided_by"))
    if mine is None:
        return item
    best = max([item, *copies], key=lambda it: _DECIDED_BY.get(it.get("_decided_by"), 0))
    if _DECIDED_BY[best["_decided_by"]] <= mine:
        return item
    return {**item, "regions": best["regions"], "_decided_by": best["_decided_by"]}


def _dedupe_stories(items: list[dict[str, Any]], threshold: float) -> list[dict[str, Any]]:
    """Collapse the same story reported by several outlets, keeping the best-ranked copy.

    Two texts speak, and the higher similarity decides. Title similarity catches the copied
    headline. ``summary_ru`` similarity catches what a title can never show: the same story
    RETOLD — another outlet's own headline shares 40% of the words, and a story arriving in
    English or Uzbek shares none. Our summaries are all written in Russian by the same
    classifier, so two summaries of one fact converge on the same words whatever language
    the sources wrote in (measured 2026-08-11: uza's English geology headline vs uzdaily's
    Russian one — title overlap 0.0, summary overlap 1.0). The summary signal is only
    trusted when both summaries are long enough to be distinctive
    (``_DEDUP_MIN_SUMMARY_WORDS``).

    Below the clean threshold sits a band (``_DEDUP_BAND``..threshold) where overlap alone
    cannot decide: a rewritten headline of the SAME story and two stories cut from the same
    template («Узбекистан и <кто-то> обсудили проекты») overlap identically there —
    measured, both kinds sit at 0.40-0.53. What separates them in every audited pair is the
    FIGURE: two tellings of one fact quote the same number (резервы «$64,3 млрд» / «64,34
    млрд долларов», ставка «14%» twice, «27 скважин» twice), while two same-shaped stories
    never do — different meetings, different sums. So in the band a shared number token is
    required, and without one both items stay. Lower still (``_DEDUP_FIGURES_BAND``),
    two shared distinctive figures — not a year, not a single digit — are required.

    Compared only between items published within ``NEWS_DEDUP_WINDOW_H`` of each other —
    the same wording months apart is a different story (a weekly banks-open-Sunday note,
    say), not a duplicate.

    Issuer disclosures are exempt on BOTH sides: a filing is the statutory record, and the
    same issuer files «Сделка с аффилированным лицом» week after week — identical titles,
    identical summaries, DISTINCT facts. Similarity between filings means nothing, so
    merging them would silently drop a real disclosure. Items are expected pre-sorted best
    first, so the survivor is the one that already ranked highest — and it speaks for the
    copies it absorbed: see :func:`_reconcile_tone`.
    """
    if threshold <= 0 or len(items) < 2:
        return items
    disclosures = disclosure_source_ids()
    # Filed by date in spans of the window, so a story meets only those it could match:
    # its own span, the two beside it and the undated ones. Comparing every pair of a
    # quarter's news took over a second.
    span = max(_DEDUP_WINDOW_H, 1.0) * 3600.0
    kept: dict[int | None, list[tuple[tuple[Any, ...], int]]] = {}
    out: list[dict[str, Any]] = []
    copies: dict[int, list[dict[str, Any]]] = {}
    for it in items:
        if str(it.get("source_id") or "") in disclosures:
            out.append(it)
            continue
        key = _story_key(it)
        bucket = int((key[4] - datetime(1970, 1, 1)).total_seconds() // span) if key[4] else None
        near = kept.values() if bucket is None else (
            kept.get(b, ()) for b in (None, bucket - 1, bucket, bucket + 1))
        match = min((next((pos for prev, pos in group if _same_story(key, prev, threshold)), len(out))
                     for group in near), default=len(out))
        if match == len(out):
            kept.setdefault(bucket, []).append((key, len(out)))
            out.append(it)
        else:
            copies.setdefault(match, []).append(it)
    if copies:
        for pos, dupes in copies.items():
            out[pos] = _reconcile_regions(_reconcile_tone(out[pos], dupes), dupes)
        logger.info("news feed: merged %d duplicate cross-source story/stories",
                    sum(len(d) for d in copies.values()))
    return out


def _dedupe_around_story(
    items: list[dict[str, Any]],
    anchor: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Return unique neighbouring stories, also comparing them with the open story.

    The feed already calls :func:`_dedupe_stories`, but the two short lists on an article
    page historically did not. Consequently one rating action syndicated by three
    publishers could occupy all three "other news" slots. Putting the open article first
    makes it the identity anchor: every retelling is removed while the candidates retain
    their original (usually newest-first) order. Disclosure rows keep the exemption in
    ``_dedupe_stories`` because repeated filings are separate statutory facts.
    """
    if not anchor:
        return _dedupe_stories(items, _DEDUP_SIMILARITY)
    anchor_id = anchor.get("id")
    unique = _dedupe_stories([anchor, *items], _DEDUP_SIMILARITY)
    return [item for item in unique if item.get("id") != anchor_id]


# --------------------------------------------------------------------------- #
# international / local balance
# --------------------------------------------------------------------------- #
# The English-language wires (the rating agencies, The Diplomat, Trend, TCA, UzA English)
# publish a handful of market items a day between them; the local outlets publish forty.
# Rank alone therefore hands the whole page to the local side — and worse for exactly the
# items this exists for, since an international story rarely names a ticker and the score
# rewards that. So the two streams are ranked separately and interleaved to a target share.
# 0 turns the balance off entirely and restores the plain ranked order.
_INTERNATIONAL_SHARE = max(0.0, min(float(os.getenv("NEWS_INTERNATIONAL_SHARE", "0.5")), 1.0))
_ORIGINS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "news_sources.json")
_international_ids: set[str] | None = None
_hidden_ids: set[str] | None = None
_disclosure_ids: set[str] | None = None
_publish_all_ids: set[str] | None = None
_collected: list[tuple[str, str]] | None = None
# Registry types the collector has no reader for yet (``fetch_pending`` in collectors/news/runner.py).
_UNREAD_TYPES = frozenset({"html", "telegram"})

# A story classified as regulation is publishable only when it comes from the
# regulator itself, from the statutory OpenInfo disclosure feed or from the
# president's own site.  Other outlets still remain valid sources for market and
# corporate stories; this is a per-class editorial rule, not a source-wide block.
REGULATORY_SOURCE_IDS = frozenset({"napp", "openinfo_facts", "president"})
# The president's stories are visits and meetings held somewhere, so they keep a region.
_PLACELESS_SOURCE_IDS = REGULATORY_SOURCE_IDS - {"president"}


def hidden_source_ids() -> set[str]:
    """Source ids the registry takes off the site (cached, fail-soft).

    Two flags, one effect. ``paywall: true`` — a source whose article page asks the reader for
    money gives us a headline, a sentence and a link that leads to a payment demand. It can
    never carry a long read either, so the card is permanently the thinnest kind we publish
    and the one action it offers is one the reader cannot take (2026-08-09, trend.az: «Get
    access to all paid news on Trend — just $1»). ``hidden: true`` — the customer dropped the
    outlet for editorial reasons, with nothing wrong with its pages (2026-08-11, kursiv).

    Read time, not collection time: the rows stay, so flipping the flag back brings the
    source's history with it instead of leaving a month-shaped hole.
    """
    global _hidden_ids
    if _hidden_ids is None:
        try:
            with open(_ORIGINS_FILE, encoding="utf-8") as fh:
                data = json.load(fh)
            _hidden_ids = {s["id"] for s in data.get("sources", [])
                           if s.get("id") and (s.get("paywall") is True
                                               or s.get("hidden") is True)}
        except (OSError, ValueError, KeyError):
            logger.warning("could not read hidden sources from %s — nothing suppressed",
                           _ORIGINS_FILE)
            _hidden_ids = set()
    return _hidden_ids


def international_source_ids() -> set[str]:
    """Source ids the registry marks ``origin: "international"`` (cached, fail-soft)."""
    global _international_ids
    if _international_ids is None:
        try:
            with open(_ORIGINS_FILE, encoding="utf-8") as fh:
                data = json.load(fh)
            _international_ids = {s["id"] for s in data.get("sources", [])
                                  if s.get("id") and s.get("origin") == "international"}
        except (OSError, ValueError, KeyError):
            logger.warning("could not read source origins from %s — feed balance is off",
                           _ORIGINS_FILE)
            _international_ids = set()
    return _international_ids


def publish_all_source_ids() -> set[str]:
    """Sources whose every story is on the news page (``publish_all`` in the registry; cached, fail-soft)."""
    global _publish_all_ids
    if _publish_all_ids is None:
        try:
            with open(_ORIGINS_FILE, encoding="utf-8") as fh:
                _publish_all_ids = {s["id"] for s in json.load(fh).get("sources", []) if s.get("publish_all") is True}
        except (OSError, ValueError, KeyError):
            logger.warning("could not read sources published whole from %s", _ORIGINS_FILE)
            _publish_all_ids = set()
    return _publish_all_ids


def collected_publishers(section: str | None = None) -> list[str]:
    """Names of the sources we collect for a reading section (cached, fail-soft to none).

    The page lists them all: when it listed only those with a story in the period, a quiet
    week read as if the other sources had been removed (customer, 2026-12-31).
    """
    global _collected
    if _collected is None:
        try:
            with open(_ORIGINS_FILE, encoding="utf-8") as fh:
                _collected = [(s["id"], s["name"]) for s in json.load(fh).get("sources", [])
                              if s.get("enabled") is True and s["type"] not in _UNREAD_TYPES]
        except (OSError, ValueError, KeyError):
            logger.warning("could not read collected sources from %s", _ORIGINS_FILE)
            _collected = []
    hidden, filings = hidden_source_ids(), disclosure_source_ids()
    names = {name for source_id, name in _collected if source_id not in hidden
             and (section is None or (source_id in filings) == (section == "corporate"))}
    return sorted(names, key=lambda s: (s.casefold(), s))


def _off_market(item: dict[str, Any]) -> bool:
    """A story shown only because its source is published whole: the collector scored it 0."""
    return not float(item.get("relevance_score") or 0.0) and str(item.get("source_id") or "") in publish_all_source_ids()


# How many days the news page lists such stories. Seventy a day for a whole period would pass
# PERIOD_LIMIT within a month, so the page would lose stories it counts, and would make the
# 90-day feed three times slower (measured 2026-12-22 on 6,200 rows: 3.7 s).
_OFF_MARKET_DAYS = 7


def _only_our_market(*, but_since: str | None = None) -> tuple[str, list[str]]:
    """SQL (over ``n`` and ``p``) that leaves the stories of :func:`_off_market` out, or only
    those older than ``but_since``.

    The news page lists the latest of them by day among the rest. Everywhere else takes the
    newest few stories, and an agency with seventy a day would leave no room there for our market.
    """
    ids = sorted(publish_all_source_ids())
    if not ids:
        return "", []
    recent = " OR COALESCE(n.published_at, n.collected_at) >= ?" if but_since else ""
    return (f" AND (COALESCE(p.relevance_score, 0) > 0 OR COALESCE(n.source_id, '') NOT IN ({','.join('?' * len(ids))}){recent})",
            [*ids, *([but_since] if but_since else [])])


def drop_hidden(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Take editorially disallowed sources out of a list of items.

    Used on the short read paths — related stories, an issuer's news, the sentiment inputs —
    where the row count is small and a Python filter is clearer than threading positional
    parameters through four differently-shaped queries. The feed filters in SQL instead,
    because there a dropped row costs a slot in the rank window.
    """
    hidden = hidden_source_ids()
    return [
        it for it in items
        if str(it.get("source_id") or "") not in hidden
        and (
            str(it.get("type") or "") != "regulatory"
            or str(it.get("source_id") or "") in REGULATORY_SOURCE_IDS
        )
    ]


def _balance_origins(items: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    """Interleave the international and local streams to ``_INTERNATIONAL_SHARE``.

    Each side keeps its own ranking, so this decides *how many* of each get shown, never
    which ones. Whichever side runs out is filled from the other — a quiet week for the
    agencies must not shorten the page, and it must not hold a slot open with a stale card.
    """
    if _INTERNATIONAL_SHARE <= 0 or not items:
        return items[:limit]
    intl_ids = international_source_ids()
    if not intl_ids:
        return items[:limit]
    intl = [it for it in items if it.get("source_id") in intl_ids]
    local = [it for it in items if it.get("source_id") not in intl_ids]
    if not intl or not local:
        return items[:limit]

    out: list[dict[str, Any]] = []
    i = j = 0
    while len(out) < limit and (i < len(intl) or j < len(local)):
        # Take from the side that would still be under its share after this slot is filled.
        want_intl = i < _INTERNATIONAL_SHARE * (i + j + 1)
        if want_intl and i < len(intl):
            out.append(intl[i]); i += 1
        elif j < len(local):
            out.append(local[j]); j += 1
        elif i < len(intl):
            out.append(intl[i]); i += 1
    return out


# The two reading modes the news section offers, over the four classes the
# classifier already assigns (news_classifier.NewsType). Between them they cover
# all four, so no item is reachable from neither tab:
#
#   экономика     — the market as a whole: rates, macro, regulation
#   корпоративные — one issuer: its events and its reporting
NEWS_GROUPS: dict[str, tuple[str, ...]] = {
    "economy": ("market", "regulatory"),
    "corporate": ("corporate_event", "financial_report"),
}


# The news section's tabs (customer, 2026-10-08), each item under exactly one:
#
#   reports     — financial_report, from any source (filings, results, ratings)
#   corporate   — every other issuer disclosure from openinfo
#   politics    — regulatory decisions, and the classifier's «politics»
#   economy / markets / companies / technology / other — the classifier's
#                 `topic` for press items
#
# Rows classified before `topic` existed carry NULL; the rules below file them
# from what was stored (type, sectors, headline) until they age out of the
# 30-day window. They are a stand-in, not a second opinion: a stored topic wins.
NEWS_CATEGORIES = ("economy", "corporate", "reports", "markets", "companies",
                   "politics", "technology", "other")
_TOPICS = frozenset({"economy", "markets", "companies", "politics", "technology", "other"})
_TECH_SECTOR_RE = re.compile(
    r"tech|telecom|fintech|e-?commerce|digital|software|internet|crypto|\bit\b|data cent", re.I)
_MARKETS_TEXT_RE = re.compile(
    r"бирж|котиров|акци[йия]|облигац|валют|курс (сума|доллар|валют|евро|рубл)|золот|нефт[ьи] |"
    r"\bIPO\b|stock exchange|\bbonds?\b|currency|exchange rate|gold price|oil price|\bUZSE\b", re.I)


def news_category(item: dict[str, Any]) -> str:
    """The one news tab an item belongs to (see NEWS_CATEGORIES)."""
    kind = str(item.get("type") or "")
    if kind == "financial_report":
        return "reports"
    if str(item.get("source_id") or "") in disclosure_source_ids():
        return "corporate"
    if kind == "regulatory":
        return "politics"
    topic = str(item.get("topic") or "").strip().lower()
    if topic in _TOPICS:
        return topic
    if any(_TECH_SECTOR_RE.search(str(s)) for s in item.get("sectors") or []):
        return "technology"
    if kind == "corporate_event":
        return "companies"
    text = " ".join(str(item.get(k) or "") for k in ("title", "summary_ru", "summary_en"))
    if kind == "market":
        return "markets" if _MARKETS_TEXT_RE.search(text) else "economy"
    return "other"


def disclosure_source_ids() -> set[str]:
    """Source ids that are an issuer's own disclosure, not a paper's write-up.

    ``type: "openinfo"`` in the registry — the statutory filing feed. «Корпоративные» is
    served from these alone (customer, 2026-08-11): a filing is the primary record, dated
    and complete, and it names its issuer in the field the instrument split reads, while a
    press retelling of the same filing arrives later, names the company loosely and puts a
    second card under the same fact.

    Fail-soft to the empty set, which the caller reads as *no restriction*: a registry we
    cannot parse must leave the tab full, never empty it.
    """
    global _disclosure_ids
    if _disclosure_ids is None:
        try:
            with open(_ORIGINS_FILE, encoding="utf-8") as fh:
                data = json.load(fh)
            _disclosure_ids = {s["id"] for s in data.get("sources", [])
                               if s.get("id") and s.get("type") == "openinfo"}
        except (OSError, ValueError, KeyError):
            logger.warning("could not read disclosure sources from %s — «корпоративные» "
                           "keeps every source", _ORIGINS_FILE)
            _disclosure_ids = set()
    return _disclosure_ids


def resolve_news_types(news_type: Any) -> list[str]:
    """The classifier types a feed request means.

    Accepts a group name ("economy"), a single class ("regulatory"), a
    comma-separated list, or a list — so the tab bar can ask for a group and the
    API keeps taking a bare type as it always did.
    """
    if not news_type:
        return []
    raw = news_type if isinstance(news_type, (list, tuple, set)) else str(news_type).split(",")
    out: list[str] = []
    for name in raw:
        key = str(name).strip().lower()
        if not key:
            continue
        for value in NEWS_GROUPS.get(key, (key,)):
            if value not in out:
                out.append(value)
    return out


def untyped_named_tickers(items: list[dict[str, Any]],
                          ticker_types: dict[str, str] | None) -> list[str]:
    """Tickers an item NAMES that the catalog cannot type.

    These are the only items an instrument filter loses without meaning to: an
    item that names nothing is not about an instrument, and one typed as the
    other kind was excluded on purpose. A ticker the catalog does not know is a
    third case — the filter has no answer, and a filter with no answer must not
    answer «no» in silence. Reported so the page can say where the item went.
    """
    types = ticker_types or {}
    out: list[str] = []
    for it in items:
        named = [str(t).upper() for t in (it.get("tickers") or []) if str(t).strip()]
        if named and not any(types.get(t) in ("stock", "bond") for t in named):
            for t in named:
                if t not in out:
                    out.append(t)
    return sorted(out)


def filter_by_instrument(items: list[dict[str, Any]], instrument: str | None,
                         ticker_types: dict[str, str] | None) -> list[dict[str, Any]]:
    """Keep the items that name at least one security of `instrument`'s kind.

    Corporate news splits cleanly along the instrument a reader holds: a coupon
    payment, a new tranche or a redemption concerns bondholders and nobody else,
    while a dividend or a board change concerns shareholders. The classifier has
    no opinion about this — both are «corporate_event» — so the split comes from
    the securities the filing NAMES, which the catalog already types.
    A filing that names both classes of one issuer belongs to both readers and
    is returned to both; that is not a duplicate, it is the same fact being
    relevant twice.

    An item with no issuer at all (macro copy that slipped into the group) is
    dropped by any instrument filter: "news about bonds" is a claim about the
    item, and silence is not that claim.
    """
    kind = str(instrument or "").strip().lower()
    if kind not in ("stock", "bond"):
        return items
    types = ticker_types or {}
    out = []
    for it in items:
        for tk in it.get("tickers") or []:
            if types.get(str(tk).upper()) == kind:
                out.append(it)
                break
    return out


def region_period(days: int, now: datetime | None = None) -> dict[str, str]:
    """The last ``days`` whole days in Tashkent, today included, as the page names them."""
    today = (now or datetime.now(timezone.utc)).astimezone(ZoneInfo("Asia/Tashkent")).date()
    return {"start": (today - timedelta(days=days - 1)).isoformat(), "end": today.isoformat()}


# What the map shows of a region's latest story: enough for a headline in any language.
_HEADLINE_FIELDS = ("id", "title", "title_ru", "title_en", "title_uz", "lang", "translatable", "published_at")
_REGION_TICKERS = 6


_REGION_COLUMNS = "p.regions_json, p.regions_editor_json"


def _has_no_region(item: dict[str, Any]) -> bool:
    """A filing or a decree names an address, not the place of an event."""
    source = str(item.get("source_id") or "")
    return source in _PLACELESS_SOURCE_IDS or source in disclosure_source_ids()


def _story_regions(item: dict[str, Any], row: Any) -> tuple[list[str], str | None]:
    """The regions a story counts for and who decided: an editor, the classifier or the names in it."""
    if _has_no_region(item):
        return [], None
    for column, who in (("regions_editor_json", "editor"), ("regions_json", "ai")):
        if row[column]:
            decided = news_regions.known_codes(json.loads(row[column]))
            if decided is not None:
                return decided, who
    return news_regions.regions_for(item), "rules"


_REVIEW_DAYS, _REVIEW_LIMIT = 90, 100
_REVIEW_SELECT = f"""
    SELECT n.*, p.type, p.tone, p.tone_score, p.impact, p.direction, p.sectors_json, p.topic,
           p.regions_review, p.regions_edited_at, {_REGION_COLUMNS}
    FROM news n JOIN news_nlp p ON p.news_id = n.id
"""


def _review_item(row: Any) -> dict[str, Any]:
    """One story as the administrator checks it."""
    item = _row_to_item(row)
    regions, who = _story_regions(item, row)
    return {**{key: item.get(key) for key in (*_HEADLINE_FIELDS, "url", "source")},
            "regions": regions, "decided_by": who, "edited_at": row["regions_edited_at"],
            "review": bool(row["regions_review"]) and not row["regions_editor_json"]}


def region_review(query: str = "") -> list[dict[str, Any]]:
    """Recent stories whose region the classifier named without support in the text; with a
    query, any recent story that has the words in its headline."""
    sql = _REVIEW_SELECT + "WHERE p.relevant = 1 AND COALESCE(n.published_at, n.collected_at) >= ?"
    if not query.strip():
        sql += " AND p.regions_review = 1 AND p.regions_editor_json IS NULL"
    conn = catalogue_storage.get_catalog_conn()
    try:
        rows = conn.execute(sql + " ORDER BY COALESCE(n.published_at, n.collected_at) DESC",
                            (region_period(_REVIEW_DAYS)["start"],)).fetchall()
    finally:
        conn.close()
    words = query.casefold().split()
    items = [_review_item(row) for row in rows if not _has_no_region(dict(row))]
    # Matched here: SQLite folds the case of Latin letters only.
    return [it for it in items if all(
        word in " ".join(str(it[key] or "") for key in ("title", "title_ru", "title_en", "title_uz")).casefold()
        for word in words)][:_REVIEW_LIMIT]


def set_story_regions(news_id: int, regions: list[str] | None, *, editor: str) -> dict[str, Any] | None:
    """Keep an editor's regions for one story; ``None`` takes the correction back.

    Returns the story with ``before``, the regions it had, or ``None`` when there is no such
    story or its source never has a region.
    """
    decided = None if regions is None else news_regions.known_codes(regions)
    if regions is not None and (decided is None or len(decided) != len(set(regions))):
        raise ValueError("unknown region")
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            row = conn.execute(_REVIEW_SELECT + "WHERE n.id = ?", (news_id,)).fetchone()
            if row is None or _has_no_region(dict(row)):
                return None
            before = _review_item(row)["regions"]
            conn.execute(
                f"""UPDATE news_nlp SET regions_editor_json = ?, regions_edited_by = ?,
                        regions_edited_at = {"NULL" if decided is None else "datetime('now')"}
                    WHERE news_id = ?""",
                (None if decided is None else json.dumps(decided), None if decided is None else editor, news_id))
            row = conn.execute(_REVIEW_SELECT + "WHERE n.id = ?", (news_id,)).fetchone()
        global _decisions
        _decisions += 1  # after the commit: a list made before it must not pass for one made after
        return {**_review_item(row), "before": before}
    finally:
        conn.close()


def _describe_regions(stories: list[dict[str, Any]], region: str | None) -> dict[str, Any]:
    """What the page's header, the map, its list and the region bar say, from every story of the period."""
    counts = dict.fromkeys(news_regions.REGIONS, 0)
    newest: dict[str, dict[str, Any]] = {}
    tickers: Counter[str] = Counter()
    for it in stories:
        for code in it["regions"]:
            counts[code] += 1
            if code not in newest or str(it.get("published_at") or "") > str(newest[code].get("published_at") or ""):
                newest[code] = it
        if region is None or region in it["regions"]:
            tickers.update(dict.fromkeys(it.get("tickers") or [], 1))
    tones = Counter(it.get("tone") for it in stories)
    return {
        "total": len(stories), "regions": counts, "placed": sum(bool(it["regions"]) for it in stories),
        "tones": {tone: tones[tone] for tone in ("positive", "negative")},
        "latest": {code: {key: it.get(key) for key in _HEADLINE_FIELDS} for code, it in newest.items()},
        "tickers": [{"ticker": ticker, "count": count} for ticker, count in
                    sorted(tickers.items(), key=lambda row: (-row[1], row[0]))[:_REGION_TICKERS]]}


# A feed read by region already reads its whole period (90 days at most), so it may return all of it.
PAGE_LIMIT, PERIOD_LIMIT = 200, 2000


def get_news_feed(
    *, limit: int = 60, days: int = 30, only_relevant: bool = True,
    news_type: Any = None, order: str = "rank",
    min_relevance: float | None = None,
    instrument: str | None = None, ticker_types: dict[str, str] | None = None,
    notes: dict[str, Any] | None = None, category: str | None = None,
    section: str | None = None, publishers: list[str] | None = None,
    include_publishers: bool = False, region: str | None = None, include_regions: bool = False,
) -> list[dict[str, Any]]:
    """Public editorial feed: relevant, classified items, **ranked by likely impact**.

    ``order="rank"`` (default) scores every candidate with :func:`rank_score`, drops
    low-relevance noise, merges the same story reported by several outlets, and returns the
    best first — which is what the page claims to show. ``order="recent"`` keeps the plain
    newest-first ordering (the sidebar's "latest" list).

    Ranking happens over a window wider than ``limit`` so a strong item just outside the
    newest N can still surface; each returned item carries its ``rank`` for transparency.

    ``region`` keeps the stories about one region (:mod:`news_regions`). ``include_regions``
    adds ``regions`` to each item and to ``notes``: ``period`` (the whole days read, see
    :func:`region_period`), ``regions`` (stories per region, zeros included), ``total``,
    ``placed`` (stories with a region), ``tones``, ``latest`` (each region's newest headline)
    and ``tickers`` (the most mentioned ones, of the region when one is chosen). All cover the whole period after the noise floor and the merging,
    whatever ``limit`` and ``region`` are; the page without a region is still chosen from
    the newest rows, as it is without the counts. Only such a feed may ask for more than
    ``PAGE_LIMIT`` stories: up to ``PERIOD_LIMIT``, which returns every story it counted.
    """
    by_region = include_regions or region is not None
    if region is not None and region not in news_regions.REGIONS:
        raise ValueError("unknown region")
    if by_region and notes is not None:
        notes.update(_describe_regions([], region), period=region_period(days) if days else None)
    section = str(section or "").strip().lower() or None
    if section not in (None, "general", "corporate"):
        raise ValueError("section must be general or corporate")
    limit = max(1, min(limit, PERIOD_LIMIT if by_region else PAGE_LIMIT))
    fetch = limit
    category = str(category or "").strip().lower() or None
    if category not in NEWS_CATEGORIES:
        category = None
        # Rank over more rows than we return, or a high-impact filing from yesterday could
        # never outrank today's currency-rate note simply for being one row too far down.
        fetch = max(limit, min(max(limit * 3, 60), 300))
    if category:
        # A tab is filed in Python (news_category), so read the whole window: a
        # small tab must not lose its items to the newest rows of a large one.
        fetch = 1000
    select = [
        "SELECT n.*, p.type, p.tone, p.tone_score, p.impact, p.direction, p.sectors_json, p.topic,",
        "       p.relevant, p.relevance_score,",
        "       (SELECT GROUP_CONCAT(e.ticker) FROM news_entities e",
        "         WHERE e.news_id = n.id) AS tickers_csv" + (f", {_REGION_COLUMNS}" if by_region else ""),
    ]
    q = [
        "FROM news n JOIN news_nlp p ON p.news_id = n.id",
        "WHERE 1=1",
    ]
    params: list[Any] = []
    if only_relevant:
        q.append("AND p.relevant = 1")
    wanted = resolve_news_types(news_type)
    if wanted:
        q.append(f"AND p.type IN ({','.join('?' * len(wanted))})")
        params.extend(wanted)
    if days and by_region:
        # Whole days, so the period on the page is the period that was counted.
        q.append("AND COALESCE(n.published_at, n.collected_at) >= ?")
        params.append(region_period(days)["start"])
    elif days:
        q.append("AND (n.published_at IS NULL OR n.published_at >= datetime('now', ?))")
        params.append(f"-{int(days)} days")
    # In SQL rather than after the fetch: a hidden source would otherwise eat rows out of
    # the rank window and shorten the page by however many it contributed. Appended last on
    # purpose — the clauses above own the leading positional parameters, and a test reads
    # them by position.
    hidden = sorted(hidden_source_ids())
    if hidden:
        q.append(f"AND COALESCE(n.source_id, '') NOT IN ({','.join('?' * len(hidden))})")
        params.extend(hidden)
    ours, ours_params = _only_our_market(but_since=region_period(_OFF_MARKET_DAYS)["start"] if by_region else None)
    q.append(ours)
    params.extend(ours_params)
    # Regulatory news is primary-source only (customer, 2026-09-01). Apply the
    # rule even when no type is requested, so «Все» cannot reintroduce a press
    # retelling that the dedicated «Регулятор» tab correctly omits. Market and
    # corporate rows from those same outlets continue to pass unchanged.
    regulatory_sources = sorted(REGULATORY_SOURCE_IDS)
    q.append(f"AND (p.type <> ? OR COALESCE(n.source_id, '') IN "
             f"({','.join('?' * len(regulatory_sources))}))")
    params.append("regulatory")
    params.extend(regulatory_sources)
    # «Корпоративные» is served from the filings alone (customer, 2026-08-11). Written per
    # TYPE rather than as a flat AND over the whole query, so a request that mixes the
    # groups («economy,corporate_event») still gets its economy items from every source —
    # and so «Все», which asks for no type at all, stays the mixed feed it says it is.
    corporate = [t for t in wanted if t in NEWS_GROUPS["corporate"]]
    disclosure = sorted(disclosure_source_ids())
    # The two reading sections split by source, independently of the model's
    # topic or event type. A press story about a company stays general news;
    # the issuer's own financial reports belong with its other disclosures.
    # Filter before LIMIT so a busy filing day cannot crowd out press stories.
    if section and disclosure:
        operator = "NOT IN" if section == "general" else "IN"
        q.append(f"AND COALESCE(n.source_id, '') {operator} ({','.join('?' * len(disclosure))})")
        params.extend(disclosure)
    elif section == "corporate":
        q.append("AND 0 = 1")
    if corporate and disclosure:
        q.append(f"AND (p.type NOT IN ({','.join('?' * len(corporate))})"
                 f" OR COALESCE(n.source_id, '') IN ({','.join('?' * len(disclosure))}))")
        params.extend(corporate)
        params.extend(disclosure)
    # A discovery feed can carry several publishers under one collector ID.
    byline = "COALESCE(NULLIF(TRIM(n.source), ''), NULLIF(TRIM(n.source_id), ''))"
    conn = catalogue_storage.get_catalog_conn()
    try:
        if include_publishers and notes is not None:
            source_query = [f"SELECT {byline} AS publisher, COUNT(*) AS stories, MAX(n.published_at) AS newest", *q, f"AND {byline} IS NOT NULL"]
            source_params = list(params)
            threshold = _MIN_RELEVANCE if min_relevance is None else min_relevance
            if order == "rank" and threshold > 0:
                exempt, whole = sorted(_AUTHORITATIVE_SOURCES), sorted(publish_all_source_ids())
                # The same stories _drop_noise keeps.
                source_query.append(f"AND (COALESCE(p.relevance_score, 0) >= ? OR n.source_id IN "
                                    f"({','.join('?' * len(exempt))})")
                source_params.extend([threshold, *exempt])
                if whole:
                    source_query.append(f"OR COALESCE(p.relevance_score, 0) = 0 AND n.source_id IN ({','.join('?' * len(whole))})")
                    source_params.extend(whole)
                source_query.append(")")
            source_query.append(f"GROUP BY {byline}")
            rows = conn.execute(" ".join(source_query), source_params).fetchall()
            found = {r["publisher"]: r["stories"] for r in rows}
            # Of every publisher and region: a narrowed feed must not take its own newest story for news.
            notes["newest"] = max((str(r["newest"]).replace(" ", "T") for r in rows if r["newest"]), default=None)
            notes["publishers"] = sorted(found, key=lambda s: (s.casefold(), s))
            notes["publisher_counts"] = found
            notes["sources"] = collected_publishers(section)
        if publishers is not None:
            chosen = sorted({name.strip() for name in publishers if name.strip()})
            if not chosen:
                return []
            q.append(f"AND {byline} IN ({','.join('?' * len(chosen))})")
            params.extend(chosen)
        q.append("ORDER BY COALESCE(n.published_at, n.collected_at) DESC")
        if not by_region:
            q.append("LIMIT ?")
            params.append(fetch)
        rows = conn.execute(" ".join([*select, *q]), params).fetchall()
    finally:
        conn.close()
    items = [_row_to_item(r) for r in rows]
    if by_region:
        for it, row in zip(items, rows):
            it["regions"], it["_decided_by"] = _story_regions(it, row)
    newest = {it["id"] for it in items[:fetch]} if by_region and region is None else None
    if category:
        items = [it for it in items if it["category"] == category]
    # Before ranking, not after: the rank window exists so a strong item just
    # outside the newest N can still surface, and filtering afterwards would
    # spend that window on stories the reader asked not to see.
    if str(instrument or "").strip().lower() in ("stock", "bond"):
        # `notes` is an out-parameter, deliberately: what the filter could not
        # type is a property of the corpus the caller has to be able to state,
        # and recomputing it there would mean reading the same rows twice.
        if notes is not None:
            notes["untyped_tickers"] = untyped_named_tickers(items, ticker_types)
        items = filter_by_instrument(items, instrument, ticker_types)
    floor = _MIN_RELEVANCE if min_relevance is None else min_relevance
    if by_region:
        stories = _ranked_stories(items, floor)
        if notes is not None:
            notes.update(_describe_regions(stories, region))
        if region is not None:
            found = [it for it in stories if region in it["regions"]]
            if order != "rank":
                return _undecorated(sorted(found, key=lambda it: str(it.get("published_at") or ""), reverse=True)[:limit])
            return _undecorated(_balance_origins(found, limit))
        items = [it for it in items if it["id"] in newest]
    if order != "rank":
        return _undecorated(items[:limit])
    return _undecorated(_balance_origins(_ranked_stories(items, floor), limit))


def _undecorated(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Who decided a region is the editors' business, not the reader's."""
    for it in items:
        it.pop("_decided_by", None)
    return items


def _ranked_stories(items: list[dict[str, Any]], min_relevance: float) -> list[dict[str, Any]]:
    """Without the noise, best first, each story once."""
    now = datetime.now()
    items = _drop_noise(items, min_relevance)
    for it in items:
        it["rank"] = rank_score(it, now)
    items.sort(key=lambda it: (-it["rank"], str(it.get("published_at") or "")))
    return _dedupe_stories(items, _DEDUP_SIMILARITY)


def get_news_item(news_id: int) -> dict[str, Any] | None:
    """One stored item with everything the article page shows — or ``None``.

    Read-only over what the collector already wrote: headline, our own ``summary_ru``,
    the classifier's tone / impact / direction, the issuers it names and the link out.
    Opening an article therefore costs nothing — no model is called on this path, and no
    source article body is served, because we never store one (see the module docstring).

    ``reason`` is deliberately not returned: the classifier prompt declares it an internal
    note, so it stays internal.
    """
    try:
        news_id = int(news_id)
    except (TypeError, ValueError):
        return None
    conn = catalogue_storage.get_catalog_conn()
    row = conn.execute(
        """
        SELECT n.*, p.type, p.tone, p.tone_score, p.impact, p.direction, p.sectors_json, p.topic,
               p.relevant, p.relevance_score, p.model, p.classified_at,
               (SELECT GROUP_CONCAT(e.ticker) FROM news_entities e
                 WHERE e.news_id = n.id) AS tickers_csv
        FROM news n JOIN news_nlp p ON p.news_id = n.id
        WHERE n.id = ?
        """,
        (news_id,),
    ).fetchone()
    conn.close()
    if row is None:
        return None
    # The story page too, not only the feed: a card taken off the list whose URL still opens
    # is not removed, it is unlinked — and the customer's example was the story page itself.
    if str(row["source_id"] or "") in hidden_source_ids() or (
            str(row["type"] or "") == "regulatory"
            and str(row["source_id"] or "") not in REGULATORY_SOURCE_IDS):
        return None
    item = _row_to_item(row)
    keys = row.keys()
    item.update({
        "relevant": bool(row["relevant"]),
        "model": row["model"],
        "classified_at": row["classified_at"],
        "collected_at": row["collected_at"],
        # The long read, only on the page that shows it (see _row_to_item).
        "detail_ru": _stored_detail(row["detail_ru"], "ru") if "detail_ru" in keys else None,
        "detail_en": _stored_detail(row["detail_en"], "en") if "detail_en" in keys else None,
        "detail_uz": _stored_detail(row["detail_uz"], "uz") if "detail_uz" in keys else None,
    })
    item = _reconcile_tone(item, _story_copies(item))
    item["rank"] = rank_score(item)
    return item


def _story_copies(item: dict[str, Any]) -> list[dict[str, Any]]:
    """The other stored tellings of ``item``'s story — the copies the feed merges into one
    card — so the story page can show the tone that card shows."""
    if str(item.get("source_id") or "") in disclosure_source_ids():
        return []
    when = _parse_dt(item.get("published_at"))
    if when is None:
        return []
    span = timedelta(hours=_DEDUP_WINDOW_H)
    # Whole-day bounds compared as text: stored timestamps are written with a 'T' or a
    # space, and a date-only bound orders both. _same_story applies the exact window.
    since = (when - span).strftime("%Y-%m-%d")
    until = (when + span + timedelta(days=1)).strftime("%Y-%m-%d")
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """
        SELECT n.*, p.type, p.tone, p.tone_score, p.impact, p.direction, p.sectors_json, p.topic,
               p.relevance_score,
               (SELECT GROUP_CONCAT(e.ticker) FROM news_entities e
                 WHERE e.news_id = n.id) AS tickers_csv
        FROM news n JOIN news_nlp p ON p.news_id = n.id
        WHERE n.id <> ? AND p.relevant = 1 AND n.published_at >= ? AND n.published_at < ?
        LIMIT 500
        """,
        (item["id"], since, until),
    ).fetchall()
    conn.close()
    disclosures = disclosure_source_ids()
    candidates = _drop_noise(drop_hidden([_row_to_item(r) for r in rows]), _MIN_RELEVANCE)
    key = _story_key(item)
    return [c for c in candidates
            if str(c.get("source_id") or "") not in disclosures
            and _same_story(key, _story_key(c), _DEDUP_SIMILARITY)]


def get_related_news(news_id: int, *, limit: int = 6, days: int = 180) -> list[dict[str, Any]]:
    """Neighbouring stories for the article page, best link first.

    Items sharing an issuer come first — on a platform organised by issuer that is the
    strongest connection — then the rest of the same news class fills the block. Plain SQL
    over stored rows: no similarity model, no extra classification.
    """
    try:
        news_id = int(news_id)
    except (TypeError, ValueError):
        return []
    cap = max(1, min(limit, 20))
    # A syndicated event can consume several SQL rows. Read past the visible window so
    # de-duplication can still fill it with genuinely different stories.
    fetch_cap = min(100, max(cap * 4, cap + 1))
    window = f"-{int(days)} days"
    conn = catalogue_storage.get_catalog_conn()
    base = conn.execute(
        """
        SELECT n.id, n.source_id, n.title, n.summary_ru, n.published_at, p.type, p.relevance_score,
               (SELECT GROUP_CONCAT(e.ticker) FROM news_entities e
                         WHERE e.news_id = n.id) AS tickers_csv
        FROM news n JOIN news_nlp p ON p.news_id = n.id WHERE n.id = ?
        """,
        (news_id,),
    ).fetchone()
    if base is None:
        conn.close()
        return []
    select = (
        "SELECT n.*, p.type, p.tone, p.tone_score, p.impact, p.direction, p.sectors_json, p.topic,"
        "       p.relevance_score,"
        "       (SELECT GROUP_CONCAT(e.ticker) FROM news_entities e"
        "         WHERE e.news_id = n.id) AS tickers_csv"
        " FROM news n JOIN news_nlp p ON p.news_id = n.id"
    )
    recent = ("AND (n.published_at IS NULL OR n.published_at >= datetime('now', ?))"
              " ORDER BY COALESCE(n.published_at, n.collected_at) DESC LIMIT ?")
    picked: dict[int, dict[str, Any]] = {}

    tickers = [t for t in (base["tickers_csv"] or "").split(",") if t]
    if tickers:
        placeholders = ",".join("?" * len(tickers))
        # A story naming two of these issuers must still be one row. Semi-joining on
        # `IN (SELECT …)` says that directly; the JOIN + `GROUP BY n.id` it replaces
        # only worked because SQLite tolerates selected columns that are not grouped.
        rows = conn.execute(
            f"{select} WHERE n.id IN (SELECT x.news_id FROM news_entities x"
            f"                         WHERE x.ticker IN ({placeholders}))"
            f" AND n.id <> ? AND p.relevant = 1 {recent}",
            (*tickers, news_id, window, fetch_cap),
        ).fetchall()
        for r in rows:
            picked[r["id"]] = _row_to_item(r)

    # Always add a same-class reserve after the issuer-first rows. Raw row count is not a
    # useful stopping signal here: the first 24 rows can all be copies of one syndicated
    # event and collapse to a single story below.
    # A story off our market has no such reserve: a Moscow flight and a Tashkent bank are both
    # «market», and that is all they share.
    if base["type"] and not _off_market(dict(base)):
        ours, ids = _only_our_market()
        rows = conn.execute(
            f"{select} WHERE p.type = ? AND n.id <> ? AND p.relevant = 1{ours} {recent}",
            (base["type"], news_id, *ids, window, fetch_cap),
        ).fetchall()
        for r in rows:
            if len(picked) >= fetch_cap * 2:
                break
            picked.setdefault(r["id"], _row_to_item(r))
    conn.close()
    anchor = {
        "id": base["id"],
        "source_id": base["source_id"],
        "title": base["title"],
        "summary_ru": base["summary_ru"],
        "published_at": base["published_at"],
    }
    visible = drop_hidden(list(picked.values()))
    return _dedupe_around_story(visible, anchor)[:cap]


def get_news_for_ticker(
    ticker: str,
    *,
    limit: int = 30,
    days: int = 90,
    exclude_news_id: int | None = None,
) -> list[dict[str, Any]]:
    cap = max(1, min(limit, 100))
    fetch_cap = min(100, max(cap * 4, cap + 1))
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """
        SELECT n.*, p.type, p.tone, p.tone_score, p.impact, p.direction, p.sectors_json, p.topic,
               p.relevant,
               (SELECT GROUP_CONCAT(x.ticker) FROM news_entities x
                 WHERE x.news_id = n.id) AS tickers_csv
        FROM news n
        JOIN news_entities e ON e.news_id = n.id
        JOIN news_nlp p       ON p.news_id = n.id
        WHERE e.ticker = ? AND p.relevant = 1
          AND (n.published_at IS NULL OR n.published_at >= datetime('now', ?))
        ORDER BY COALESCE(n.published_at, n.collected_at) DESC LIMIT ?
        """,
        (ticker.strip().upper(), f"-{int(days)} days", fetch_cap),
    ).fetchall()
    conn.close()
    items = drop_hidden([_row_to_item(r) for r in rows])
    anchor = get_news_item(exclude_news_id) if exclude_news_id is not None else None
    return _dedupe_around_story(items, anchor)[:cap]


def get_news_sentiment(ticker: str, *, days: int = 30) -> dict[str, Any]:
    """Coverage-weighted background tone for an issuer — the §3.4 info-dimension входная точка.

    Returns a weighted mean tone_score plus counts. A statistical aggregate, not a verdict.
    """
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """
        SELECT p.type, p.tone, p.tone_score, n.coverage_weight, n.source_id
        FROM news n
        JOIN news_entities e ON e.news_id = n.id
        JOIN news_nlp p       ON p.news_id = n.id
        WHERE e.ticker = ? AND p.relevant = 1 AND p.tone_score IS NOT NULL
          AND (n.published_at IS NULL OR n.published_at >= datetime('now', ?))
        """,
        (ticker.strip().upper(), f"-{int(days)} days"),
    ).fetchall()
    conn.close()
    # A story we refuse to publish must not move a number we do publish.
    hidden = hidden_source_ids()
    rows = [r for r in rows
            if str(r["source_id"] or "") not in hidden
            and (str(r["type"] or "") != "regulatory"
                 or str(r["source_id"] or "") in REGULATORY_SOURCE_IDS)]
    if not rows:
        return {"ticker": ticker.upper(), "count": 0, "weighted_tone": None,
                "positive": 0, "neutral": 0, "negative": 0}
    wsum = sum((r["coverage_weight"] or 0.5) for r in rows)
    weighted = sum((r["tone_score"] or 0.0) * (r["coverage_weight"] or 0.5) for r in rows) / (wsum or 1.0)
    counts = {"positive": 0, "neutral": 0, "negative": 0}
    for r in rows:
        counts[r["tone"]] = counts.get(r["tone"], 0) + 1
    return {"ticker": ticker.upper(), "count": len(rows), "weighted_tone": round(weighted, 3), **counts}
