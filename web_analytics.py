"""web_analytics.py — the site's own visit record, and the queries the admin
panel's product half reads.

Before this module nothing in the project recorded that a human opened the
site: the API had no request log, and every public page — the board, company
pages, news — left no trace (see ADMIN_PANEL_RESEARCH.md §0). The frontend now
sends one small beacon per page view to ``/api/track``; this module stores it
and answers the questions the panel asks: how many came, from where, on what,
and what they looked at.

Design constraints, in order:

* **Tracking must never slow a page.** ``record_pageview`` only appends to an
  in-memory buffer; a daemon thread flushes it to Postgres in one batched
  ``executemany`` every few seconds (row-at-a-time writes are the cost model —
  see postgres-round-trip-cost). A failed flush drops the batch and logs; the
  site never notices.
* **No raw IPs.** The address is salted-hashed before it enters the buffer and
  the raw form is never stored (ЗРУ-547 data-localisation caution). The hash
  exists only to tell visitors apart server-side if the client id is absent.
* **Zero and unknown are different facts.** Every aggregate returns ``None``
  where it cannot measure, and the panel renders «—».

The day boundary for "today/DAU" is Asia/Tashkent (UTC+5), because that is the
audience's day, not the server's.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
from analytics_controls import CONTROLS, public_path

import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

logger = logging.getLogger(__name__)

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
# Salt for the IP hash. Falls back to the admin secret so the hash is stable
# across restarts without introducing a new required variable.
_IP_SALT = os.getenv("ANALYTICS_IP_SALT", "") or os.getenv("ADMIN_API_SECRET", "")

TASHKENT = timezone(timedelta(hours=5))

# Idle minutes after which the client rotates its session id; kept here only
# for documentation — the client owns the rotation.
SESSION_IDLE_MINUTES = 30

_FLUSH_SECONDS = float(os.getenv("ANALYTICS_FLUSH_SECONDS", "5"))
_MAX_BUFFER = 4000  # beyond this new events are dropped, counted, and logged

# ---------------------------------------------------------------------------
# Connection
# ---------------------------------------------------------------------------

def _conn():
    from psycopg import connect
    from psycopg.rows import dict_row

    conn = connect(DATABASE_URL)
    conn.row_factory = dict_row
    return conn


def init_db() -> bool:
    """Create the events table. Additive and idempotent; safe on every boot."""
    if not DATABASE_URL:
        logger.warning("DATABASE_URL is not configured; web analytics is disabled")
        return False
    with _conn() as conn:
        from product_events import initialize
        initialize(conn)
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS web_events (
                id          BIGSERIAL PRIMARY KEY,
                ts          TIMESTAMPTZ NOT NULL,
                visitor_id  TEXT NOT NULL,
                session_id  TEXT NOT NULL,
                user_id     BIGINT,
                event       TEXT NOT NULL DEFAULT 'pageview',
                path        TEXT NOT NULL,
                view        TEXT,
                ticker      TEXT,
                referrer    TEXT,
                lang        TEXT,
                device      TEXT,
                screen_w    INTEGER,
                browser     TEXT,
                os          TEXT,
                country     TEXT,
                ip_hash     TEXT
            )
            """
        )
        # Added for «откуда / почему уходят»: the place resolved from the IP,
        # the visit's campaign tags, and per-page engaged time and scroll
        # depth carried by the ``leave`` event. ``internal`` marks the team's
        # own browsers so they can be kept out of the audience.
        for column, kind in (("region", "TEXT"), ("city", "TEXT"),
                             ("utm_source", "TEXT"), ("utm_medium", "TEXT"), ("utm_campaign", "TEXT"),
                             ("engaged_ms", "INTEGER"), ("scroll_pct", "SMALLINT"),
                             ("internal", "BOOLEAN NOT NULL DEFAULT FALSE"),
                             ("tracking_version", "SMALLINT NOT NULL DEFAULT 0"),
                             ("control_id", "TEXT"), ("control_value", "TEXT"), ("target_path", "TEXT")):
            conn.execute(f"ALTER TABLE web_events ADD COLUMN IF NOT EXISTS {column} {kind}")  # noqa: S608 - fixed names
        conn.execute("CREATE INDEX IF NOT EXISTS idx_web_events_ts ON web_events(ts)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_web_events_visitor_ts ON web_events(visitor_id, ts)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_web_events_session ON web_events(session_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_web_events_dot_visit ON web_events(visitor_id, session_id) "
                     "WHERE utm_source = 'dot'")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_web_events_user ON web_events(user_id) WHERE user_id IS NOT NULL"
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_web_events_internal ON web_events(visitor_id) WHERE internal")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_web_events_ticker_ts ON web_events(ticker, ts) WHERE ticker IS NOT NULL"
        )
        # Administrative mutations need a durable, attributable trail.  This is
        # deliberately separate from application logs: deploys rotate those,
        # while an account deletion must remain reconstructable afterwards.
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS web_admin_audit_log (
                id              BIGSERIAL PRIMARY KEY,
                created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                actor_user_id   BIGINT,
                actor_email     TEXT NOT NULL,
                action          TEXT NOT NULL,
                target_type     TEXT NOT NULL,
                target_id       TEXT,
                target_label    TEXT,
                outcome         TEXT NOT NULL,
                request_id      TEXT NOT NULL,
                ip_hash         TEXT,
                details         JSONB NOT NULL DEFAULT '{}'::jsonb
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_web_admin_audit_created "
            "ON web_admin_audit_log(created_at DESC)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_web_admin_audit_actor "
            "ON web_admin_audit_log(actor_user_id, created_at DESC)"
        )
    return True


# ---------------------------------------------------------------------------
# Parsing helpers (pure functions — tested without a database)
# ---------------------------------------------------------------------------

_BOT_RE = re.compile(
    r"bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link"
    r"|pinterest|whatsapp|telegrambot|vkshare|okhttp|headless|phantom|lighthouse"
    r"|python-requests|python-urllib|aiohttp|httpx|curl/|wget/|go-http-client"
    r"|apache-httpclient|feedfetcher|preview|monitor|uptime|scan",
    re.IGNORECASE,
)


def is_bot(user_agent: str) -> bool:
    ua = (user_agent or "").strip()
    if not ua:
        return True  # a browser always sends one; an empty UA is a script
    return bool(_BOT_RE.search(ua))


def parse_user_agent(user_agent: str) -> dict[str, str]:
    """Family-level UA parse. Families are all the panel charts; versions are noise."""
    ua = user_agent or ""

    if "Windows NT" in ua:
        os_name = "Windows"
    elif "iPhone" in ua or "iPad" in ua or "iPod" in ua:
        os_name = "iOS"
    elif "Mac OS X" in ua or "Macintosh" in ua:
        os_name = "macOS"
    elif "Android" in ua:
        os_name = "Android"
    elif "Linux" in ua:
        os_name = "Linux"
    else:
        os_name = "Other"

    # Order matters: Chrome's token appears inside almost every derivative UA.
    if "Edg/" in ua or "EdgA/" in ua or "EdgiOS/" in ua:
        browser = "Edge"
    elif "YaBrowser/" in ua:
        browser = "Yandex"
    elif "OPR/" in ua or "Opera" in ua:
        browser = "Opera"
    elif "SamsungBrowser/" in ua:
        browser = "Samsung"
    elif "Firefox/" in ua or "FxiOS/" in ua:
        browser = "Firefox"
    elif "CriOS/" in ua or "Chrome/" in ua:
        browser = "Chrome"
    elif "Safari/" in ua:
        browser = "Safari"
    else:
        browser = "Other"

    if "iPad" in ua or ("Android" in ua and "Mobile" not in ua):
        device = "tablet"
    elif "iPhone" in ua or "iPod" in ua or "Mobi" in ua or "Android" in ua:
        device = "mobile"
    else:
        device = "desktop"

    return {"os": os_name, "browser": browser, "device": device}


_SEARCH_HOSTS = ("google.", "yandex.", "bing.com", "duckduckgo.com", "go.mail.ru", "search.")
_SOCIAL_HOSTS = ("t.me", "telegram.", "facebook.", "fb.com", "instagram.", "twitter.",
                 "x.com", "linkedin.", "ok.ru", "vk.com", "youtube.", "youtu.be")


def referrer_host(referrer: str) -> str:
    """The bare host of a referrer URL, lowercased, without www."""
    text = (referrer or "").strip().lower()
    if not text:
        return ""
    text = re.sub(r"^[a-z][a-z0-9+.-]*://", "", text)
    host = text.split("/", 1)[0].split(":", 1)[0]
    return host[4:] if host.startswith("www.") else host


def classify_referrer(referrer: str, own_hosts: tuple[str, ...] = ()) -> str:
    """direct / search / social / internal / referral — the acquisition split."""
    host = referrer_host(referrer)
    if not host:
        return "direct"
    if host in own_hosts:
        return "internal"
    if any(host == h or host.endswith("." + h.rstrip(".")) or host.startswith(h) for h in _SEARCH_HOSTS):
        return "search"
    # Meta's apps open links through l.instagram.com and lm.facebook.com, so a
    # network's name also counts behind a subdomain. Not for search engines:
    # mail.google.com is not a search.
    if any(host == h or host.endswith("." + h.rstrip(".")) or host.startswith(h) or (h.endswith(".") and f".{h}" in host)
           for h in _SOCIAL_HOSTS):
        return "social"
    return "referral"


def hash_ip(ip: str) -> Optional[str]:
    ip = (ip or "").strip()
    if not ip:
        return None
    digest = hashlib.sha256(f"{_IP_SALT}|{ip}".encode("utf-8")).hexdigest()
    return digest[:16]


def _place(ip: str) -> Optional[dict[str, Optional[str]]]:
    """Country/region/city from the offline database; None when unknown."""
    try:
        import geoip

        return geoip.lookup(ip)
    except Exception:
        return None


_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
_TICKER_RE = re.compile(r"^[A-Z0-9]{2,16}$")
_EVENT_RE = re.compile(r"^[a-z][a-z0-9_]{0,31}$")


def sanitize_payload(data: dict[str, Any]) -> Optional[dict[str, Any]]:
    """Validate and clamp what the beacon sent. None means: not storable.

    The beacon is unauthenticated public input; everything is treated as
    hostile. Ids must look like ids, the path must be a site path, and every
    free-text field is clamped hard.
    """
    if not isinstance(data, dict):
        return None
    vid = str(data.get("vid") or "").strip()
    sid = str(data.get("sid") or "").strip()
    if not _ID_RE.match(vid) or not _ID_RE.match(sid):
        return None

    path = str(data.get("path") or "").strip()
    if not path.startswith("/") or len(path) > 200 or "\n" in path:
        return None

    event = str(data.get("event") or "pageview").strip()
    if not _EVENT_RE.match(event):
        return None

    control = value = target = None
    if event == "ui_click":
        control = data.get("ctl")
        if not isinstance(control, str) or control not in CONTROLS:
            return None
        path = public_path(path)
        if path is None:
            return None
        value = data.get("val")
        if not isinstance(value, str) or value not in CONTROLS[control]["values"]:
            value = None
        target = public_path(data.get("dest"))

    ticker = str(data.get("ticker") or "").strip().upper()
    if ticker and not _TICKER_RE.match(ticker):
        ticker = ""

    view = str(data.get("view") or "").strip()[:32]
    lang = str(data.get("lang") or "").strip().lower()[:5]
    if lang not in {"ru", "uz", "en"}:
        lang = ""
    referrer = str(data.get("ref") or "").strip()[:300]

    uid = data.get("uid")
    try:
        uid = int(uid) if uid is not None else None
        if uid is not None and not (0 < uid < 10**12):
            uid = None
    except (TypeError, ValueError):
        uid = None

    width = _bounded_int(data.get("w"), 1, 19999)
    # ``leave`` carries how long the page was actually looked at (visible tab
    # only) and how far down it was read; capped so one forgotten tab cannot
    # dominate an average.
    engaged_ms = _bounded_int(data.get("ms"), 0, _MAX_ENGAGED_MS) if event == "leave" else None
    scroll_pct = _bounded_int(data.get("sp"), 0, 100) if event == "leave" else None

    return {
        "vid": vid, "sid": sid, "uid": uid, "event": event, "path": path,
        "view": view or None, "ticker": ticker or None, "referrer": referrer or None,
        "lang": lang or None, "screen_w": width,
        "utm_source": _utm(data.get("us"), lower=True),
        "utm_medium": _utm(data.get("um"), lower=True),
        "utm_campaign": _utm(data.get("uc")),
        "engaged_ms": engaged_ms, "scroll_pct": scroll_pct,
        "internal": data.get("int") in (1, True, "1"),
        "tracking_version": int(data["tv"]) if data.get("tv") in (1, "1", 2, "2") else 0,
        "control_id": control, "control_value": value, "target_path": target,
    }


_MAX_ENGAGED_MS = 30 * 60 * 1000
_UTM_JUNK_RE = re.compile(r"[^\w .+/:-]", re.UNICODE)


def _bounded_int(value: Any, low: int, high: int) -> Optional[int]:
    try:
        number = int(value) if value is not None and value != "" else None
    except (TypeError, ValueError):
        return None
    if number is None:
        return None
    return number if low <= number <= high else None


def _utm(value: Any, *, lower: bool = False) -> Optional[str]:
    text = _UTM_JUNK_RE.sub("", str(value or "")).strip()[:64]
    return (text.lower() if lower else text) or None


# ---------------------------------------------------------------------------
# The write path: buffer + flusher thread
# ---------------------------------------------------------------------------

_buffer: list[tuple] = []
_buffer_lock = threading.Lock()
_dropped = 0
_flusher_started = False
_flusher_lock = threading.Lock()


def _ensure_flusher() -> None:
    global _flusher_started
    if _flusher_started:
        return
    with _flusher_lock:
        if _flusher_started:
            return
        thread = threading.Thread(target=_flush_loop, name="web-analytics-flush", daemon=True)
        thread.start()
        _flusher_started = True


def _flush_loop() -> None:
    while True:
        time.sleep(_FLUSH_SECONDS)
        try:
            flush()
        except Exception:
            logger.exception("web analytics flush failed")


def flush() -> int:
    """Write everything buffered in one batch. Returns rows written."""
    global _dropped
    with _buffer_lock:
        batch = _buffer[:]
        _buffer.clear()
        dropped, _dropped = _dropped, 0
    if dropped:
        logger.warning("web analytics dropped %d events (buffer full)", dropped)
    if not batch or not DATABASE_URL:
        return 0
    try:
        with _conn() as conn:
            with conn.cursor() as cur:
                cur.executemany(
                    """
                    INSERT INTO web_events
                        (ts, visitor_id, session_id, user_id, event, path, view, ticker,
                         referrer, lang, device, screen_w, browser, os, country, ip_hash,
                         region, city, utm_source, utm_medium, utm_campaign,
                         engaged_ms, scroll_pct, internal, tracking_version, control_id, control_value, target_path)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                            %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    batch,
                )
        return len(batch)
    except Exception:
        logger.exception("web analytics: failed to write %d events, batch dropped", len(batch))
        return 0


def record_pageview(data: dict[str, Any], *, user_agent: str = "", ip: str = "",
                    country: str | None = None, internal: bool = False) -> bool:
    """Buffer one event from the beacon. Fast path — no network I/O, no exceptions out.

    ``internal`` is the server's own verdict (an administrator's session); the
    beacon can also flag a browser the team asked not to be counted.
    """
    global _dropped
    if not DATABASE_URL:
        return False
    if is_bot(user_agent):
        return False
    clean = sanitize_payload(data)
    if clean is None:
        return False
    ua = parse_user_agent(user_agent)
    place = _place(ip)
    # A proxy's country header, when one exists, outranks the offline database.
    country_code = (country or "").strip().upper()[:2] or (place or {}).get("country")
    row = (
        datetime.now(timezone.utc),
        clean["vid"], clean["sid"], clean["uid"], clean["event"], clean["path"],
        clean["view"], clean["ticker"], clean["referrer"], clean["lang"],
        ua["device"], clean["screen_w"], ua["browser"], ua["os"],
        country_code, hash_ip(ip),
        (place or {}).get("region"), (place or {}).get("city"),
        clean["utm_source"], clean["utm_medium"], clean["utm_campaign"],
        clean["engaged_ms"], clean["scroll_pct"], bool(internal or clean["internal"]),
        clean["tracking_version"], clean["control_id"], clean["control_value"], clean["target_path"],
    )
    with _buffer_lock:
        if len(_buffer) >= _MAX_BUFFER:
            _dropped += 1
            return False
        _buffer.append(row)
    _ensure_flusher()
    return True


# ---------------------------------------------------------------------------
# Aggregation helpers
# ---------------------------------------------------------------------------

def _day_start(now: datetime, days_back: int = 0) -> datetime:
    local = now.astimezone(TASHKENT)
    start = local.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days_back)
    return start.astimezone(timezone.utc)


def _scalar(conn, sql: str, params: tuple = ()) -> Any:
    row = conn.execute(sql, params).fetchone()
    if row is None:
        return None
    return next(iter(row.values()), None)


def _uniq_visitors(conn, since: datetime, until: datetime | None = None) -> Optional[int]:
    if until is None:
        value = _scalar(conn, "SELECT COUNT(DISTINCT visitor_id) FROM ev WHERE ts >= %s", (since,))
    else:
        value = _scalar(conn, "SELECT COUNT(DISTINCT visitor_id) FROM ev WHERE ts >= %s AND ts < %s",
                        (since, until))
    return int(value) if value is not None else None


# ---------------------------------------------------------------------------
# The audience scope: everyone except the team
# ---------------------------------------------------------------------------

def _admin_user_ids(conn) -> list[int]:
    try:
        from identity.users import is_admin_email

        with conn.transaction():
            rows = conn.execute("SELECT id, email FROM web_users").fetchall()
    except Exception:
        return []
    return [int(r["id"]) for r in rows if is_admin_email(r["email"])]


def _scope(conn, until: datetime | None = None) -> list[str]:
    """Create the temp view ``ev``: ``web_events`` without the team's browsers.

    A browser is the team's when it was ever signed in to an administrator's
    account, or when someone pressed «Не считать этот браузер» in it. Whole
    browsers are dropped — every event they sent, before and after — so the
    audience numbers describe other people. Networks are deliberately NOT
    excluded: mobile carriers put thousands of real readers behind one address.
    ``ev_all`` is the same set over all time — "first seen" must look past a
    window. With ``until``, ``ev`` also ends there, so a single day reads as
    ``ts >= day_start`` in every query without each one restating the bound.
    Returns the excluded visitor ids.
    """
    from psycopg import sql

    rows = conn.execute(
        "SELECT DISTINCT visitor_id FROM web_events WHERE internal OR user_id = ANY(%s)",
        (_admin_user_ids(conn),),
    ).fetchall()
    excluded = [r["visitor_id"] for r in rows]
    conn.execute(sql.SQL(
        """CREATE OR REPLACE TEMP VIEW ev_all AS
           SELECT e.* FROM web_events e
           WHERE NOT (e.visitor_id = ANY({}::text[]))
             AND NOT EXISTS (
                 SELECT 1 FROM web_events dot WHERE dot.utm_source = 'dot'
                 AND dot.visitor_id = e.visitor_id AND dot.session_id = e.session_id
             )"""
    ).format(sql.Literal(excluded)))
    if until is None:
        conn.execute("CREATE OR REPLACE TEMP VIEW ev AS SELECT * FROM ev_all")
    else:
        conn.execute(sql.SQL("CREATE OR REPLACE TEMP VIEW ev AS SELECT * FROM ev_all WHERE ts < {}")
                     .format(sql.Literal(until)))
    return excluded


def _window(days: int, day: str | None) -> tuple[int, datetime, datetime | None, str | None]:
    """(days, since, until, day): the last N Tashkent days, or one named day.

    A day that is malformed or in the future falls back to the range — the
    panel never shows an empty screen for a typo in the address.
    """
    now = datetime.now(timezone.utc)
    if day:
        try:
            start = datetime.strptime(str(day)[:10], "%Y-%m-%d").replace(tzinfo=TASHKENT)
        except ValueError:
            start = None
        if start is not None and start.astimezone(timezone.utc) <= now:
            return 1, start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc), \
                start.date().isoformat()
    days = max(1, min(int(days or 30), 365))
    return days, _day_start(now, days - 1), None, None


def _available() -> bool:
    return bool(DATABASE_URL)


# ---------------------------------------------------------------------------
# §1 Обзор — the morning numbers
# ---------------------------------------------------------------------------

def overview() -> dict[str, Any]:
    """People first: visitors, DAU/WAU/MAU, stickiness, live-now, product use."""
    if not _available():
        return {"ok": False, "reason": "no database"}
    now = datetime.now(timezone.utc)
    today = _day_start(now)
    with _conn() as conn:
        _scope(conn)
        d7 = now - timedelta(days=7)
        d14 = now - timedelta(days=14)
        d30 = now - timedelta(days=30)
        d60 = now - timedelta(days=60)

        visitors = {
            "today": _uniq_visitors(conn, today),
            "yesterday": _uniq_visitors(conn, _day_start(now, 1), today),
            "d7": _uniq_visitors(conn, d7),
            "prev7": _uniq_visitors(conn, d14, d7),
            "d30": _uniq_visitors(conn, d30),
            "prev30": _uniq_visitors(conn, d60, d30),
        }
        pageviews_today = _scalar(conn, "SELECT COUNT(*) FROM ev WHERE ts >= %s AND event = 'pageview'",
                                  (today,))
        live_now = _scalar(conn, "SELECT COUNT(DISTINCT visitor_id) FROM ev WHERE ts >= %s",
                           (now - timedelta(minutes=5),))

        # Stickiness on the average DAU of the last 7 full days, not today's
        # partial one — today at 9 a.m. would understate it every morning.
        avg_dau = _scalar(
            conn,
            """
            SELECT AVG(dau) FROM (
                SELECT (ts AT TIME ZONE 'Asia/Tashkent')::date AS day, COUNT(DISTINCT visitor_id) AS dau
                FROM ev WHERE ts >= %s AND ts < %s
                GROUP BY 1
            ) days
            """,
            (_day_start(now, 7), today),
        )
        mau = visitors["d30"]
        stickiness = (float(avg_dau) / mau) if (avg_dau and mau) else None

        signed_in = {
            "today": _scalar(conn, "SELECT COUNT(DISTINCT user_id) FROM ev WHERE ts >= %s AND user_id IS NOT NULL", (today,)),
            "d7": _scalar(conn, "SELECT COUNT(DISTINCT user_id) FROM ev WHERE ts >= %s AND user_id IS NOT NULL", (d7,)),
        }

        registrations = {
            "today": _scalar(conn, "SELECT COUNT(*) FROM web_users WHERE created_at >= %s", (today,)),
            "d7": _scalar(conn, "SELECT COUNT(*) FROM web_users WHERE created_at >= %s", (d7,)),
            "d30": _scalar(conn, "SELECT COUNT(*) FROM web_users WHERE created_at >= %s", (d30,)),
            "total": _scalar(conn, "SELECT COUNT(*) FROM web_users"),
        }
        analyses = {
            "today": _scalar(conn, "SELECT COUNT(*) FROM web_analysis_history WHERE created_at >= %s", (today,)),
            "d7": _scalar(conn, "SELECT COUNT(*) FROM web_analysis_history WHERE created_at >= %s", (d7,)),
        }

        # 14-day daily visitors strip for the header chart.
        daily = conn.execute(
            """
            SELECT (ts AT TIME ZONE 'Asia/Tashkent')::date AS day,
                   COUNT(DISTINCT visitor_id) AS visitors,
                   COUNT(*) FILTER (WHERE event = 'pageview') AS pageviews
            FROM ev WHERE ts >= %s
            GROUP BY 1 ORDER BY 1
            """,
            (_day_start(now, 13),),
        ).fetchall()

    return {
        "ok": True,
        "generated_at": now.isoformat(timespec="seconds"),
        "visitors": {k: (int(v) if v is not None else None) for k, v in visitors.items()},
        "pageviews_today": int(pageviews_today) if pageviews_today is not None else None,
        "live_now": int(live_now) if live_now is not None else None,
        "stickiness": round(stickiness, 4) if stickiness is not None else None,
        "avg_dau_7d": round(float(avg_dau), 1) if avg_dau is not None else None,
        "mau": mau,
        "signed_in": {k: (int(v) if v is not None else None) for k, v in signed_in.items()},
        "registrations": {k: (int(v) if v is not None else None) for k, v in registrations.items()},
        "analyses": {k: (int(v) if v is not None else None) for k, v in analyses.items()},
        "daily": [{"day": str(r["day"]), "visitors": int(r["visitors"]), "pageviews": int(r["pageviews"])}
                  for r in daily],
    }


# ---------------------------------------------------------------------------
# §2 Аудитория
# ---------------------------------------------------------------------------

_OWN_HOSTS = ("uzstock.uz",)
_TELEGRAM_HOSTS = ("t.me", "telegram.me", "telegram.org", "web.telegram.org")
_PAID_MEDIUMS = {"cpc", "ppc", "paid", "ads", "banner", "display"}


def _is_social_source(source: str) -> bool:
    """A network named by its site («instagram.com»), its name or Meta's short tag."""
    return source in {"ig", "fb"} or any(classify_referrer(f"https://{name}/") == "social"
                                         for name in (source, f"{source}.com"))


def channel_for(host: str, utm_source: str | None = None, utm_medium: str | None = None) -> str:
    """telegram / search / social / ads / email / campaign / referral / direct.

    Campaign tags outrank the referrer: a link posted with ``utm_source=telegram``
    is Telegram even though Telegram's in-app browser sends no referrer at all.
    Telegram is split out of «social» because for this audience it is the
    largest single source.
    """
    source = (utm_source or "").strip().lower()
    medium = (utm_medium or "").strip().lower()
    if source or medium:
        if "telegram" in source or source in {"tg", "t.me"}:
            return "telegram"
        if medium in _PAID_MEDIUMS:
            return "ads"
        if medium == "email" or "mail" in source:
            return "email"
        if any(s in source for s in ("google", "yandex", "bing")):
            return "search"
        # Before "organic": our own posts are tagged instagram/organic, and that
        # is the network they were posted on, not a search engine.
        if medium == "social" or _is_social_source(source):
            return "social"
        if medium == "organic":
            return "search"
        return "campaign"
    host = referrer_host(f"https://{host}/") if host else ""
    if not host or any(host == h or host.endswith("." + h) for h in _OWN_HOSTS):
        return "direct"
    # Android apps refer as android-app://<package>: Telegram's own app is
    # org.telegram.messenger, the Google app is googlequicksearchbox.
    if (host in _TELEGRAM_HOSTS or host.startswith("telegram.") or host.endswith(".t.me")
            or host.startswith("org.telegram")):
        return "telegram"
    if "googlequicksearchbox" in host:
        return "search"
    kind = classify_referrer(f"https://{host}/")
    return kind if kind in {"search", "social"} else "referral"


# ---------------------------------------------------------------------------
# Our own posts: visits by campaign tag, and whole weeks by where they came from
# ---------------------------------------------------------------------------

POST_CAMPAIGN = "smm-"  # the content plan's links: utm_campaign=smm-<post code>

# One row per visit that STARTED in the window, described by its first page. The
# extra day before it keeps a visit that crossed midnight from starting twice.
_FIRST_PAGES = """
    SELECT (ts AT TIME ZONE 'Asia/Tashkent')::date AS day, referrer, utm_source, utm_medium, utm_campaign
    FROM (
        SELECT DISTINCT ON (visitor_id, session_id) ts, referrer, utm_source, utm_medium, utm_campaign
        FROM ev WHERE ts >= %(since)s - INTERVAL '1 day' AND ts < %(until)s AND event = 'pageview'
        ORDER BY visitor_id, session_id, ts, id
    ) visit WHERE ts >= %(since)s
"""


def _midnight(day: date) -> datetime:
    return datetime(day.year, day.month, day.day, tzinfo=TASHKENT).astimezone(timezone.utc)


def campaign_visits(prefix: str, since: date) -> Optional[dict[str, dict[str, int]]]:
    """{campaign: {Tashkent day: visits}} for tags starting with ``prefix``; None if not measured."""
    if not _available():
        return None
    with _conn() as conn:
        _scope(conn)
        rows = conn.execute(
            f"SELECT utm_campaign, day, COUNT(*) AS visits FROM ({_FIRST_PAGES}) first_page "  # noqa: S608 - constant
            "WHERE starts_with(utm_campaign, %(prefix)s) GROUP BY 1, 2",
            {"since": _midnight(since), "until": datetime.now(timezone.utc), "prefix": prefix},
        ).fetchall()
    found: dict[str, dict[str, int]] = {}
    for row in rows:
        found.setdefault(row["utm_campaign"], {})[str(row["day"])] = int(row["visits"])
    return found


def _post_source(host: str, source: str | None, medium: str | None) -> str:
    """The channel, with adverts apart first and the two Meta networks told apart."""
    if (medium or "").strip().lower() in _PAID_MEDIUMS:
        return "ads"
    channel = channel_for(host, source, medium)
    if channel != "social":
        return channel
    name = (source or "").strip().lower() or host
    if name == "ig" or "instagram" in name:
        return "instagram"
    return "facebook" if name in {"fb", "fb.com"} or "facebook" in name else "social"


def week_traffic(weeks: list[date]) -> dict[date, Optional[dict[str, Any]]]:
    """Visits by source and the average daily audience of each week in ``weeks``.

    A week is named by its first day. One without a single recorded event is
    None, not zero: the counter was not there. ``days`` says how many of its days
    were recorded, and the average is over those, as in ``overview``.
    """
    if not _available() or not weeks:
        return {start: None for start in weeks}
    window = {"since": _midnight(min(weeks)), "until": _midnight(max(weeks) + timedelta(days=7)),
              "own": POST_CAMPAIGN}
    with _conn() as conn:
        _scope(conn)
        people = conn.execute(
            "SELECT (ts AT TIME ZONE 'Asia/Tashkent')::date AS day, COUNT(DISTINCT visitor_id) AS visitors "
            "FROM ev WHERE ts >= %(since)s AND ts < %(until)s GROUP BY 1", window).fetchall()
        visits = conn.execute(
            f"""SELECT day, split_part(split_part(split_part(regexp_replace(lower(COALESCE(referrer, '')),
                       '^[a-z][a-z0-9+.-]*://', ''), '/', 1), ':', 1), '?', 1) AS host,
                       utm_source, utm_medium, COALESCE(starts_with(utm_campaign, %(own)s), FALSE) AS own, COUNT(*) AS visits
                FROM ({_FIRST_PAGES}) first_page GROUP BY 1, 2, 3, 4, 5""", window).fetchall()  # noqa: S608 - constant
    result: dict[date, Optional[dict[str, Any]]] = {}
    for start in weeks:
        end = start + timedelta(days=7)
        daily = [int(row["visitors"]) for row in people if start <= row["day"] < end]
        sources: dict[str, int] = {}
        own = 0
        for row in visits:
            if start <= row["day"] < end:
                name, count = _post_source(row["host"] or "", row["utm_source"], row["utm_medium"]), int(row["visits"])
                sources[name] = sources.get(name, 0) + count
                own += count if row["own"] else 0
        result[start] = {"visits": sum(sources.values()), "sources": sources, "from_posts": own,
                         "dau": round(sum(daily) / len(daily), 1), "days": len(daily)} if daily else None
    return result


def _rate(part: int, whole: int) -> Optional[float]:
    return round(part / whole, 4) if whole else None


def _avg_seconds(total_ms: int, measured: int) -> Optional[float]:
    return round(total_ms / measured / 1000, 1) if measured else None


def _acquisition(conn, since: datetime) -> dict[str, Any]:
    """Where visits start: channel, campaign and landing page, each with how
    the visit went — bounced after one page, and the time actually spent.

    One row per (landing, referrer host, campaign) comes back and is folded
    here; ``measured`` counts only visits whose pages reported engaged time
    (the ``leave`` event), so visits from before it existed do not drag the
    average to zero.
    """
    rows = conn.execute(
        """
        WITH s AS (
            SELECT session_id,
                   COUNT(*) FILTER (WHERE event = 'pageview') AS views,
                   SUM(engaged_ms) FILTER (WHERE event = 'leave') AS engaged_ms
            FROM ev WHERE ts >= %s GROUP BY session_id
        ), f AS (
            SELECT DISTINCT ON (session_id) session_id, path, view, referrer,
                   utm_source, utm_medium, utm_campaign
            FROM ev WHERE ts >= %s AND event = 'pageview'
            ORDER BY session_id, ts
        )
        SELECT f.path, MAX(f.view) AS view,
               -- the referring page without scheme, query or fragment: a
               -- search query or a tracking id in the query is not ours to keep
               split_part(split_part(regexp_replace(lower(COALESCE(f.referrer, '')),
                                                    '^[a-z][a-z0-9+.-]*://', ''), '?', 1), '#', 1) AS ref_page,
               f.utm_source, f.utm_medium, f.utm_campaign,
               COUNT(*) AS sessions,
               COUNT(*) FILTER (WHERE s.views <= 1) AS bounced,
               COUNT(s.engaged_ms) AS measured,
               COALESCE(SUM(s.engaged_ms), 0) AS engaged_ms
        FROM f JOIN s USING (session_id)
        GROUP BY f.path, 3, f.utm_source, f.utm_medium, f.utm_campaign
        """,
        (since, since),
    ).fetchall()

    def bucket() -> dict[str, int]:
        return {"sessions": 0, "bounced": 0, "measured": 0, "engaged_ms": 0}

    def add(target: dict[str, int], row: Any) -> None:
        for key in ("sessions", "bounced", "measured", "engaged_ms"):
            target[key] += int(row[key] or 0)

    def shape(stats: dict[str, int]) -> dict[str, Any]:
        return {"sessions": stats["sessions"],
                "bounce_rate": _rate(stats["bounced"], stats["sessions"]),
                "avg_seconds": _avg_seconds(stats["engaged_ms"], stats["measured"])}

    channels: dict[str, dict[str, int]] = {}
    campaigns: dict[tuple, dict[str, int]] = {}
    landings: dict[str, dict[str, Any]] = {}
    sites: dict[str, dict[str, Any]] = {}
    total = bucket()
    for row in rows:
        ref_page = row["ref_page"] or ""
        raw_host = ref_page.split("/", 1)[0].split(":", 1)[0]
        channel = channel_for(raw_host, row["utm_source"], row["utm_medium"])
        add(total, row)
        add(channels.setdefault(channel, bucket()), row)
        host = referrer_host(f"https://{raw_host}/") if raw_host else ""
        if host and channel != "direct":
            site = sites.setdefault(host, {**bucket(), "channel": channel, "pages": {}})
            add(site, row)
            # Most browsers send only the site, not the page; when the page
            # does arrive (and it is not a search engine's), keep which one.
            page = ref_page.split("/", 1)[1] if "/" in ref_page else ""
            if page.strip("/") and channel != "search":
                site["pages"]["/" + page] = site["pages"].get("/" + page, 0) + int(row["sessions"] or 0)
        if row["utm_source"] or row["utm_medium"] or row["utm_campaign"]:
            key = (row["utm_source"] or "", row["utm_medium"] or "", row["utm_campaign"] or "")
            add(campaigns.setdefault(key, bucket()), row)
        landing = landings.setdefault(row["path"], {**bucket(), "view": row["view"]})
        add(landing, row)

    def top(items, limit):
        return sorted(items, key=lambda item: -item[1]["sessions"])[:limit]

    return {
        "channels": [{"channel": name, **shape(stats)} for name, stats in top(channels.items(), 12)],
        "campaigns": [{"source": k[0] or None, "medium": k[1] or None, "campaign": k[2] or None, **shape(stats)}
                      for k, stats in top(campaigns.items(), 15)],
        "landings": [{"path": path, "view": stats["view"], **shape(stats)}
                     for path, stats in top(landings.items(), 15)],
        "sites": [{"host": host, "channel": stats["channel"], **shape(stats),
                   "pages": [{"path": page, "sessions": n}
                             for page, n in sorted(stats["pages"].items(), key=lambda kv: -kv[1])[:5]]}
                  for host, stats in top(sites.items(), 40)],
        "engaged_session_seconds": _avg_seconds(total["engaged_ms"], total["measured"]),
    }


_SECURITY_VIEWS = ("company", "chart", "bond")


def _journey_funnel(conn, since: datetime, until: datetime | None = None) -> list[dict[str, Any]]:
    """Visitor → opened a security → signed in → ran an AI analysis.

    Every step counts the same people (browsers), so each bar is a share of
    the one before. The account funnel on «Пользователи» counts accounts
    instead; the two answer different questions.
    """
    row = conn.execute(
        """
        SELECT COUNT(DISTINCT visitor_id) AS visitors,
               COUNT(DISTINCT visitor_id) FILTER (WHERE event = 'pageview' AND view = ANY(%s)) AS security,
               COUNT(DISTINCT visitor_id) FILTER (WHERE user_id IS NOT NULL) AS signed_in
        FROM ev WHERE ts >= %s
        """,
        (list(_SECURITY_VIEWS), since),
    ).fetchone()
    try:
        with conn.transaction():
            analysed = _scalar(
                conn,
                """
                SELECT COUNT(DISTINCT e.visitor_id) FROM ev e
                WHERE e.ts >= %s AND e.user_id IN (
                    SELECT user_id FROM web_analysis_history
                    WHERE created_at >= %s AND created_at < COALESCE(%s, 'infinity'::timestamptz))
                """,
                (since, since, until),
            )
    except Exception:
        analysed = None
    return [
        {"key": "visited", "count": int(row["visitors"] or 0)},
        {"key": "security", "count": int(row["security"] or 0)},
        {"key": "signed_in", "count": int(row["signed_in"] or 0)},
        {"key": "analysed", "count": int(analysed) if analysed is not None else None},
    ]


def _quality(conn, since: datetime, until: datetime | None, excluded: list[str]) -> dict[str, Any]:
    """How far «посетители» can be read as people.

    A visitor is a browser. One person in several browsers or incognito
    windows shows up as several; the address they share shows it. Networks
    with many visitors are listed, not removed: an office or a carrier puts
    real people behind one address too.
    """
    totals = conn.execute(
        "SELECT COUNT(DISTINCT visitor_id) AS visitors, COUNT(DISTINCT ip_hash) AS networks "
        "FROM ev WHERE ts >= %s",
        (since,),
    ).fetchone()
    crowded = conn.execute(
        """
        SELECT ip_hash, COUNT(DISTINCT visitor_id) AS visitors,
               COUNT(DISTINCT COALESCE(browser, '') || '/' || COALESCE(os, '') || '/' || COALESCE(device, '')) AS clients,
               MAX(city) AS city, MAX(country) AS country
        FROM ev WHERE ts >= %s AND ip_hash IS NOT NULL
        GROUP BY ip_hash HAVING COUNT(DISTINCT visitor_id) >= 3
        ORDER BY visitors DESC LIMIT 8
        """,
        (since,),
    ).fetchall()
    team = _scalar(
        conn,
        "SELECT COUNT(DISTINCT visitor_id) FROM web_events "
        "WHERE ts >= %s AND ts < COALESCE(%s, 'infinity'::timestamptz) AND visitor_id = ANY(%s::text[])",
        (since, until, excluded),
    )
    return {
        "visitors": int(totals["visitors"] or 0),
        "networks": int(totals["networks"] or 0),
        "team_excluded": int(team or 0),
        "crowded_networks": [
            {"network": r["ip_hash"][:6], "visitors": int(r["visitors"]), "clients": int(r["clients"]),
             "city": r["city"], "country": r["country"]}
            for r in crowded
        ],
    }


def _daily_report(conn, since: datetime, until: datetime | None) -> dict[str, dict[str, Any]]:
    """Per Tashkent day: new visitors, bounce, engaged time and the day's
    leading channel and site — the «по дням» table. Visits are dated by
    the moment they started."""
    sessions = conn.execute(
        """
        WITH s AS (
            SELECT session_id, MIN(ts) AS started,
                   COUNT(*) FILTER (WHERE event = 'pageview') AS views,
                   SUM(engaged_ms) FILTER (WHERE event = 'leave') AS engaged_ms
            FROM ev WHERE ts >= %s GROUP BY session_id
        ), f AS (
            SELECT DISTINCT ON (session_id) session_id, referrer, utm_source, utm_medium
            FROM ev WHERE ts >= %s AND event = 'pageview'
            ORDER BY session_id, ts
        )
        SELECT (s.started AT TIME ZONE 'Asia/Tashkent')::date AS day,
               split_part(split_part(split_part(regexp_replace(lower(COALESCE(f.referrer, '')),
                   '^[a-z][a-z0-9+.-]*://', ''), '/', 1), ':', 1), '?', 1) AS host,
               f.utm_source, f.utm_medium,
               COUNT(*) AS sessions,
               COUNT(*) FILTER (WHERE s.views <= 1) AS bounced,
               COUNT(s.engaged_ms) AS measured,
               COALESCE(SUM(s.engaged_ms), 0) AS engaged_ms
        FROM s LEFT JOIN f USING (session_id)
        GROUP BY 1, 2, 3, 4
        """,
        (since, since),
    ).fetchall()
    newcomers = conn.execute(
        """
        SELECT (first_seen AT TIME ZONE 'Asia/Tashkent')::date AS day, COUNT(*) AS n FROM (
            SELECT visitor_id, MIN(ts) AS first_seen FROM ev_all GROUP BY visitor_id
        ) v
        WHERE first_seen >= %s AND first_seen < COALESCE(%s, 'infinity'::timestamptz)
        GROUP BY 1
        """,
        (since, until),
    ).fetchall()

    days: dict[str, dict[str, Any]] = {}
    for row in sessions:
        d = days.setdefault(str(row["day"]), {"sessions": 0, "bounced": 0, "measured": 0,
                                              "engaged_ms": 0, "channels": {}, "sites": {}})
        n = int(row["sessions"] or 0)
        for key in ("sessions", "bounced", "measured", "engaged_ms"):
            d[key] += int(row[key] or 0)
        channel = channel_for(row["host"] or "", row["utm_source"], row["utm_medium"])
        d["channels"][channel] = d["channels"].get(channel, 0) + n
        host = referrer_host(f"https://{row['host']}/") if row["host"] else ""
        if host and channel != "direct":
            d["sites"][host] = d["sites"].get(host, 0) + n
    new_by_day = {str(r["day"]): int(r["n"]) for r in newcomers}

    def leader(counts: dict[str, int]) -> Optional[dict[str, Any]]:
        if not counts:
            return None
        name, n = max(counts.items(), key=lambda kv: (kv[1], kv[0]))
        return {"name": name, "sessions": n}

    return {
        day: {"new_visitors": new_by_day.get(day, 0),
              "bounce_rate": _rate(d["bounced"], d["sessions"]),
              "avg_seconds": _avg_seconds(d["engaged_ms"], d["measured"]),
              "top_channel": leader(d["channels"]),
              "top_site": leader(d["sites"])}
        for day, d in days.items()
    }


def audience(days: int = 30, day: str | None = None) -> dict[str, Any]:
    if not _available():
        return {"ok": False, "reason": "no database"}
    days, since, until, day = _window(days, day)
    with _conn() as conn:
        excluded = _scope(conn, until)
        daily = conn.execute(
            """
            SELECT (ts AT TIME ZONE 'Asia/Tashkent')::date AS day,
                   COUNT(DISTINCT visitor_id) AS visitors,
                   COUNT(DISTINCT session_id) AS sessions,
                   COUNT(*) FILTER (WHERE event = 'pageview') AS pageviews
            FROM ev WHERE ts >= %s
            GROUP BY 1 ORDER BY 1
            """,
            (since,),
        ).fetchall()

        totals = conn.execute(
            """
            SELECT COUNT(DISTINCT visitor_id) AS visitors,
                   COUNT(DISTINCT session_id) AS sessions,
                   COUNT(*) FILTER (WHERE event = 'pageview') AS pageviews
            FROM ev WHERE ts >= %s
            """,
            (since,),
        ).fetchone()

        session_stats = conn.execute(
            """
            SELECT COUNT(*) AS sessions,
                   COUNT(*) FILTER (WHERE views = 1) AS bounced,
                   AVG(views)::NUMERIC(10,2) AS pages_per_session,
                   AVG(seconds) FILTER (WHERE seconds > 0)::NUMERIC(10,1) AS avg_seconds
            FROM (
                SELECT session_id,
                       COUNT(*) FILTER (WHERE event = 'pageview') AS views,
                       EXTRACT(EPOCH FROM MAX(ts) - MIN(ts)) AS seconds
                FROM ev WHERE ts >= %s
                GROUP BY session_id
            ) s
            """,
            (since,),
        ).fetchone()

        new_visitors = _scalar(
            conn,
            """
            SELECT COUNT(*) FROM (
                SELECT visitor_id, MIN(ts) AS first_seen
                FROM ev_all GROUP BY visitor_id
            ) v WHERE first_seen >= %s AND first_seen < COALESCE(%s, 'infinity'::timestamptz)
            """,
            (since, until),
        )
        by_day = _daily_report(conn, since, until)
        hourly = conn.execute(
            """
            SELECT EXTRACT(HOUR FROM ts AT TIME ZONE 'Asia/Tashkent')::INT AS hour,
                   COUNT(DISTINCT visitor_id) AS visitors,
                   COUNT(*) FILTER (WHERE event = 'pageview') AS pageviews
            FROM ev WHERE ts >= %s
            GROUP BY 1 ORDER BY 1
            """,
            (since,),
        ).fetchall() if day else []

        referrers = conn.execute(
            """
            SELECT COALESCE(NULLIF(split_part(split_part(
                       regexp_replace(COALESCE(referrer, ''), '^[a-z]+://', ''), '/', 1), ':', 1), ''),
                   '(direct)') AS host,
                   COUNT(DISTINCT session_id) AS sessions
            FROM ev
            WHERE ts >= %s AND event = 'pageview'
            GROUP BY 1 ORDER BY sessions DESC LIMIT 15
            """,
            (since,),
        ).fetchall()

        def breakdown(column: str, limit: int = 8):
            rows = conn.execute(
                f"""
                SELECT COALESCE(NULLIF({column}, ''), '(unknown)') AS name,
                       COUNT(DISTINCT visitor_id) AS visitors
                FROM ev WHERE ts >= %s
                GROUP BY 1 ORDER BY visitors DESC LIMIT {int(limit)}
                """,  # noqa: S608 - column names are fixed call sites below
                (since,),
            ).fetchall()
            return [{"name": r["name"], "visitors": int(r["visitors"])} for r in rows]

        screens = conn.execute(
            """
            SELECT CASE
                     WHEN screen_w IS NULL THEN '(unknown)'
                     WHEN screen_w < 380 THEN '<380'
                     WHEN screen_w < 420 THEN '380–419'
                     WHEN screen_w < 768 THEN '420–767'
                     WHEN screen_w < 1280 THEN '768–1279'
                     ELSE '1280+'
                   END AS bucket,
                   COUNT(DISTINCT visitor_id) AS visitors
            FROM ev WHERE ts >= %s
            GROUP BY 1 ORDER BY visitors DESC
            """,
            (since,),
        ).fetchall()

        # Materialise the closure-based breakdowns while the connection is
        # still open — the return statement below runs after the `with` block
        # has closed it.
        devices = breakdown("device")
        browsers = breakdown("browser")
        oses = breakdown("os")
        languages = breakdown("lang")
        countries = breakdown("country", 12)
        cities = conn.execute(
            """
            SELECT city, MAX(country) AS country, COUNT(DISTINCT visitor_id) AS visitors
            FROM ev WHERE ts >= %s AND city IS NOT NULL
            GROUP BY city, country ORDER BY visitors DESC LIMIT 15
            """,
            (since,),
        ).fetchall()
        cities = [{"name": r["city"], "country": r["country"], "visitors": int(r["visitors"])} for r in cities]
        acquisition = _acquisition(conn, since)
        journey = _journey_funnel(conn, since, until)
        quality = _quality(conn, since, until, excluded)

    total_visitors = int(totals["visitors"]) if totals and totals["visitors"] is not None else None
    sessions_total = int(session_stats["sessions"]) if session_stats and session_stats["sessions"] else 0
    bounced = int(session_stats["bounced"] or 0) if session_stats else 0

    ref_rows = []
    for r in referrers:
        host = r["host"]
        kind = "direct" if host == "(direct)" else classify_referrer(f"https://{host}/")
        ref_rows.append({"host": host, "sessions": int(r["sessions"]), "kind": kind})

    daily_rows = []
    for r in daily:
        extra = by_day.get(str(r["day"]), {})
        daily_rows.append({"day": str(r["day"]), "visitors": int(r["visitors"]),
                           "sessions": int(r["sessions"]), "pageviews": int(r["pageviews"]), **extra})
    hours = {int(r["hour"]): r for r in hourly}

    return {
        "ok": True,
        "days": days,
        "day": day,
        "daily": daily_rows,
        "hourly": [{"hour": h, "visitors": int(hours[h]["visitors"]) if h in hours else 0,
                    "pageviews": int(hours[h]["pageviews"]) if h in hours else 0}
                   for h in range(24)] if day else [],
        "totals": {
            "visitors": total_visitors,
            "sessions": int(totals["sessions"]) if totals and totals["sessions"] is not None else None,
            "pageviews": int(totals["pageviews"]) if totals and totals["pageviews"] is not None else None,
            "new_visitors": int(new_visitors) if new_visitors is not None else None,
            "returning_visitors": (total_visitors - int(new_visitors))
                if (total_visitors is not None and new_visitors is not None) else None,
            "pages_per_session": float(session_stats["pages_per_session"])
                if session_stats and session_stats["pages_per_session"] is not None else None,
            "avg_session_seconds": float(session_stats["avg_seconds"])
                if session_stats and session_stats["avg_seconds"] is not None else None,
            "bounce_rate": round(bounced / sessions_total, 4) if sessions_total else None,
            "engaged_session_seconds": acquisition["engaged_session_seconds"],
        },
        "referrers": ref_rows,
        "devices": devices,
        "browsers": browsers,
        "os": oses,
        "languages": languages,
        "countries": countries,
        "screens": [{"name": r["bucket"], "visitors": int(r["visitors"])} for r in screens],
        "cities": cities,
        **acquisition,
        "journey": journey,
        "quality": quality,
    }


# ---------------------------------------------------------------------------
# §3 Вовлечённость
# ---------------------------------------------------------------------------

def engagement(days: int = 30, day: str | None = None) -> dict[str, Any]:
    if not _available():
        return {"ok": False, "reason": "no database"}
    days, since, until, day = _window(days, day)
    with _conn() as conn:
        _scope(conn, until)
        views = conn.execute(
            """
            SELECT COALESCE(NULLIF(view, ''), '(other)') AS view,
                   COUNT(*) AS pageviews,
                   COUNT(DISTINCT visitor_id) AS visitors
            FROM ev WHERE ts >= %s AND event = 'pageview'
            GROUP BY 1 ORDER BY pageviews DESC LIMIT 20
            """,
            (since,),
        ).fetchall()

        tickers = conn.execute(
            """
            SELECT ticker,
                   COUNT(*) AS pageviews,
                   COUNT(DISTINCT visitor_id) AS visitors
            FROM ev
            WHERE ts >= %s AND event = 'pageview' AND ticker IS NOT NULL
            GROUP BY 1 ORDER BY pageviews DESC LIMIT 25
            """,
            (since,),
        ).fetchall()

        news = conn.execute(
            """
            SELECT path, COUNT(*) AS pageviews, COUNT(DISTINCT visitor_id) AS visitors
            FROM ev
            WHERE ts >= %s AND event = 'pageview' AND path LIKE '/news/%%'
            GROUP BY 1 ORDER BY pageviews DESC LIMIT 15
            """,
            (since,),
        ).fetchall()

        events = conn.execute(
            """
            SELECT event, COUNT(*) AS count, COUNT(DISTINCT visitor_id) AS visitors
            FROM ev WHERE ts >= %s AND event NOT IN ('pageview', 'leave')
            GROUP BY 1 ORDER BY count DESC LIMIT 20
            """,
            (since,),
        ).fetchall()

        # Why they leave. A page's reading is one (visit, path) pair summed
        # over its ``leave`` events — a tab hidden and shown again reports
        # twice, as deltas. Only pages that reported count, so the averages
        # do not include the time before this measurement existed.
        reading = conn.execute(
            """
            SELECT COALESCE(NULLIF(view, ''), '(other)') AS view,
                   COUNT(*) AS measured,
                   AVG(ms)::FLOAT AS avg_ms,
                   AVG(scroll)::FLOAT AS avg_scroll,
                   AVG((ms < 10000)::INT)::FLOAT AS quick_share
            FROM (
                SELECT session_id, path, MAX(view) AS view,
                       SUM(engaged_ms) AS ms, MAX(scroll_pct) AS scroll
                FROM ev WHERE ts >= %s AND event = 'leave'
                GROUP BY session_id, path
            ) pages
            GROUP BY 1 ORDER BY measured DESC LIMIT 20
            """,
            (since,),
        ).fetchall()

        # The page each visit ended on, against how often that page is seen:
        # a page most visits end on is where readers give up.
        exits = conn.execute(
            """
            WITH last AS (
                SELECT DISTINCT ON (session_id) session_id, path, view
                FROM ev WHERE ts >= %s AND event = 'pageview'
                ORDER BY session_id, ts DESC
            ), seen AS (
                SELECT path, COUNT(*) AS pageviews
                FROM ev WHERE ts >= %s AND event = 'pageview'
                GROUP BY path
            )
            SELECT last.path, MAX(last.view) AS view, COUNT(*) AS exits, MAX(seen.pageviews) AS pageviews
            FROM last JOIN seen USING (path)
            GROUP BY last.path ORDER BY exits DESC LIMIT 15
            """,
            (since, since),
        ).fetchall()

    return {
        "ok": True,
        "days": days,
        "day": day,
        "views": [{"view": r["view"], "pageviews": int(r["pageviews"]), "visitors": int(r["visitors"])}
                  for r in views],
        "tickers": [{"ticker": r["ticker"], "pageviews": int(r["pageviews"]), "visitors": int(r["visitors"])}
                    for r in tickers],
        "news": [{"path": r["path"], "pageviews": int(r["pageviews"]), "visitors": int(r["visitors"])}
                 for r in news],
        "events": [{"event": r["event"], "count": int(r["count"]), "visitors": int(r["visitors"])}
                   for r in events],
        "reading": [{"view": r["view"], "measured": int(r["measured"]),
                     "avg_seconds": round(r["avg_ms"] / 1000, 1) if r["avg_ms"] is not None else None,
                     "avg_scroll": round(r["avg_scroll"]) if r["avg_scroll"] is not None else None,
                     "quick_share": round(r["quick_share"], 4) if r["quick_share"] is not None else None}
                    for r in reading],
        "exits": [{"path": r["path"], "view": r["view"], "exits": int(r["exits"]),
                   "exit_rate": _rate(int(r["exits"]), int(r["pageviews"] or 0))}
                  for r in exits],
    }


# ---------------------------------------------------------------------------
# §4 AI-анализ — usage and the bill
# ---------------------------------------------------------------------------

def analysis_usage(days: int = 30) -> dict[str, Any]:
    if not _available():
        return {"ok": False, "reason": "no database"}
    days = max(1, min(int(days or 30), 365))
    now = datetime.now(timezone.utc)
    since = _day_start(now, days - 1)
    month_start = now.astimezone(TASHKENT).replace(day=1, hour=0, minute=0, second=0,
                                                   microsecond=0).astimezone(timezone.utc)
    with _conn() as conn:
        daily = conn.execute(
            """
            SELECT (created_at AT TIME ZONE 'Asia/Tashkent')::date AS day,
                   COUNT(*) AS analyses,
                   COUNT(DISTINCT user_id) AS users,
                   COUNT(*) FILTER (WHERE from_cache) AS cached,
                   COALESCE(SUM(cost) FILTER (WHERE NOT from_cache), 0)::NUMERIC(12,4) AS cost
            FROM web_analysis_history WHERE created_at >= %s
            GROUP BY 1 ORDER BY 1
            """,
            (since,),
        ).fetchall()

        totals = conn.execute(
            """
            SELECT COUNT(*) AS analyses,
                   COUNT(DISTINCT user_id) AS users,
                   COUNT(*) FILTER (WHERE from_cache) AS cached,
                   COALESCE(SUM(cost) FILTER (WHERE NOT from_cache), 0)::NUMERIC(12,4) AS cost
            FROM web_analysis_history WHERE created_at >= %s
            """,
            (since,),
        ).fetchone()

        mtd = conn.execute(
            """
            SELECT COUNT(*) AS analyses,
                   COALESCE(SUM(cost) FILTER (WHERE NOT from_cache), 0)::NUMERIC(12,4) AS cost
            FROM web_analysis_history WHERE created_at >= %s
            """,
            (month_start,),
        ).fetchone()

        top = conn.execute(
            """
            SELECT COALESCE(NULLIF(ticker, ''), COALESCE(NULLIF(company_name, ''), company_input)) AS name,
                   COUNT(*) AS analyses,
                   COUNT(DISTINCT user_id) AS users
            FROM web_analysis_history WHERE created_at >= %s
            GROUP BY 1 ORDER BY analyses DESC LIMIT 15
            """,
            (since,),
        ).fetchall()

        models = conn.execute(
            """
            SELECT COALESCE(NULLIF(model, ''), '(unknown)') AS model,
                   COUNT(*) AS analyses,
                   COALESCE(SUM(cost) FILTER (WHERE NOT from_cache), 0)::NUMERIC(12,4) AS cost
            FROM web_analysis_history WHERE created_at >= %s
            GROUP BY 1 ORDER BY analyses DESC
            """,
            (since,),
        ).fetchall()

        grades = conn.execute(
            """
            SELECT COALESCE(NULLIF(grade, ''), '(none)') AS grade, COUNT(*) AS analyses
            FROM web_analysis_history WHERE created_at >= %s
            GROUP BY 1 ORDER BY analyses DESC
            """,
            (since,),
        ).fetchall()

    analyses_total = int(totals["analyses"] or 0)
    cached = int(totals["cached"] or 0)
    local_now = now.astimezone(TASHKENT)
    days_elapsed = local_now.day
    # naive month length: last day of this month
    next_month = (local_now.replace(day=28) + timedelta(days=4)).replace(day=1)
    days_in_month = (next_month - local_now.replace(day=1)).days
    mtd_cost = float(mtd["cost"] or 0)
    projection = round(mtd_cost / days_elapsed * days_in_month, 2) if days_elapsed else None

    return {
        "ok": True,
        "days": days,
        "daily": [{"day": str(r["day"]), "analyses": int(r["analyses"]), "users": int(r["users"]),
                   "cached": int(r["cached"]), "cost": float(r["cost"] or 0)} for r in daily],
        "totals": {
            "analyses": analyses_total,
            "users": int(totals["users"] or 0),
            "cached": cached,
            "cache_rate": round(cached / analyses_total, 4) if analyses_total else None,
            "cost": float(totals["cost"] or 0),
            "cost_per_analysis": round(float(totals["cost"] or 0) / analyses_total, 4)
                if analyses_total else None,
        },
        "month_to_date": {"analyses": int(mtd["analyses"] or 0), "cost": mtd_cost,
                          "projected_cost": projection},
        "top_companies": [{"name": r["name"], "analyses": int(r["analyses"]), "users": int(r["users"])}
                          for r in top],
        "models": [{"model": r["model"], "analyses": int(r["analyses"]), "cost": float(r["cost"] or 0)}
                   for r in models],
        "grades": [{"grade": r["grade"], "analyses": int(r["analyses"])} for r in grades],
    }


# ---------------------------------------------------------------------------
# §5 Пользователи — the back-office half
# ---------------------------------------------------------------------------

def users_list(query: str = "", limit: int = 50, offset: int = 0,
               only: str = "") -> dict[str, Any]:
    if not _available():
        return {"ok": False, "reason": "no database"}
    limit = max(1, min(int(limit or 50), 200))
    offset = max(0, int(offset or 0))
    where = ["TRUE"]
    params: list[Any] = []
    text = (query or "").strip().lower()
    if text:
        where.append("(LOWER(u.email) LIKE %s OR LOWER(u.full_name) LIKE %s)")
        params.extend([f"%{text}%", f"%{text}%"])
    if only == "active":
        where.append("u.is_active")
    elif only == "inactive":
        where.append("NOT u.is_active")
    elif only == "analysed":
        where.append("EXISTS (SELECT 1 FROM web_analysis_history h WHERE h.user_id = u.id)")

    with _conn() as conn:
        total = _scalar(conn, f"SELECT COUNT(*) FROM web_users u WHERE {' AND '.join(where)}",
                        tuple(params))
        rows = conn.execute(
            f"""
            SELECT u.id, u.email, u.full_name, u.is_active, u.tier, u.subscription_until, u.created_at, u.last_login_at,
                   (SELECT COUNT(*) FROM web_analysis_history h WHERE h.user_id = u.id) AS analyses,
                   (SELECT COUNT(*) FROM web_favorite_companies f WHERE f.user_id = u.id) AS favorites,
                   (SELECT COUNT(*) FROM web_sessions s WHERE s.user_id = u.id
                        AND s.revoked_at IS NULL AND s.expires_at > NOW()) AS active_sessions,
                   (SELECT STRING_AGG(DISTINCT provider, ', ') FROM web_oauth_accounts o
                        WHERE o.user_id = u.id) AS oauth_providers
            FROM web_users u
            WHERE {' AND '.join(where)}
            ORDER BY u.created_at DESC
            LIMIT %s OFFSET %s
            """,  # noqa: S608 - `where` is assembled from fixed fragments above
            tuple(params) + (limit, offset),
        ).fetchall()

    # The allowlist is configuration rather than a database role. Return the
    # effective permission so the UI can mark protected accounts, but enforce
    # the protection again in ``user_action``; UI state is never authority.
    from identity.users import is_admin_email

    return {
        "ok": True,
        "total": int(total) if total is not None else None,
        "items": [{
            "id": r["id"], "email": r["email"], "full_name": r["full_name"],
            "is_active": bool(r["is_active"]),
            "tier": r.get("tier") or "free",
            "subscription_until": r["subscription_until"].isoformat() if r.get("subscription_until") else None,
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
            "last_login_at": r["last_login_at"].isoformat() if r["last_login_at"] else None,
            "analyses": int(r["analyses"] or 0),
            "favorites": int(r["favorites"] or 0),
            "active_sessions": int(r["active_sessions"] or 0),
            "oauth_providers": r["oauth_providers"],
            "is_admin": is_admin_email(r["email"]),
        } for r in rows],
    }


def users_funnel(days: int = 30) -> dict[str, Any]:
    """visited → registered → ran first analysis → came back after a day."""
    if not _available():
        return {"ok": False, "reason": "no database"}
    days = max(1, min(int(days or 30), 365))
    since = _day_start(datetime.now(timezone.utc), days - 1)
    with _conn() as conn:
        _scope(conn)
        visitors = _uniq_visitors(conn, since)
        registered = _scalar(conn, "SELECT COUNT(*) FROM web_users WHERE created_at >= %s", (since,))
        activated = _scalar(
            conn,
            """
            SELECT COUNT(*) FROM web_users u
            WHERE u.created_at >= %s
              AND EXISTS (SELECT 1 FROM web_analysis_history h WHERE h.user_id = u.id)
            """,
            (since,),
        )
        returned = _scalar(
            conn,
            """
            SELECT COUNT(*) FROM web_users u
            WHERE u.created_at >= %s
              AND EXISTS (SELECT 1 FROM web_sessions s
                          WHERE s.user_id = u.id
                            AND s.created_at > u.created_at + INTERVAL '24 hours')
            """,
            (since,),
        )
    return {
        "ok": True,
        "days": days,
        "steps": [
            {"key": "visited", "count": visitors},
            {"key": "registered", "count": int(registered) if registered is not None else None},
            {"key": "activated", "count": int(activated) if activated is not None else None},
            {"key": "returned", "count": int(returned) if returned is not None else None},
        ],
    }


def user_detail(user_id: int) -> dict[str, Any]:
    if not _available():
        return {"ok": False, "reason": "no database"}
    with _conn() as conn:
        user = conn.execute(
            """
            SELECT id, email, full_name, is_active, tier, subscription_until, created_at, last_login_at
            FROM web_users WHERE id = %s
            """,
            (user_id,),
        ).fetchone()
        if not user:
            return {"ok": False, "reason": "not found"}
        sessions = conn.execute(
            """
            SELECT created_at, expires_at, revoked_at
            FROM web_sessions WHERE user_id = %s
            ORDER BY created_at DESC LIMIT 10
            """,
            (user_id,),
        ).fetchall()
        analyses = conn.execute(
            """
            SELECT company_input, company_name, ticker, score, grade, from_cache, model,
                   cost, created_at
            FROM web_analysis_history WHERE user_id = %s
            ORDER BY created_at DESC LIMIT 20
            """,
            (user_id,),
        ).fetchall()
        favorites = conn.execute(
            """
            SELECT ticker, company_name, created_at
            FROM web_favorite_companies WHERE user_id = %s
            ORDER BY created_at DESC
            """,
            (user_id,),
        ).fetchall()
        oauth = conn.execute(
            "SELECT provider, provider_email, created_at FROM web_oauth_accounts WHERE user_id = %s",
            (user_id,),
        ).fetchall()
    from identity.users import is_admin_email

    return {
        "ok": True,
        "user": {
            "id": user["id"], "email": user["email"], "full_name": user["full_name"],
            "is_active": bool(user["is_active"]),
            "tier": user.get("tier") or "free",
            "subscription_until": user["subscription_until"].isoformat() if user.get("subscription_until") else None,
            "created_at": user["created_at"].isoformat() if user["created_at"] else None,
            "last_login_at": user["last_login_at"].isoformat() if user["last_login_at"] else None,
            "is_admin": is_admin_email(user["email"]),
        },
        "sessions": [{
            "created_at": s["created_at"].isoformat() if s["created_at"] else None,
            "expires_at": s["expires_at"].isoformat() if s["expires_at"] else None,
            "revoked": bool(s["revoked_at"]),
        } for s in sessions],
        "analyses": [{
            "company": a["company_name"] or a["company_input"], "ticker": a["ticker"],
            "score": float(a["score"]) if a["score"] is not None else None,
            "grade": a["grade"], "from_cache": bool(a["from_cache"]), "model": a["model"],
            "cost": float(a["cost"]) if a["cost"] is not None else None,
            "created_at": a["created_at"].isoformat() if a["created_at"] else None,
        } for a in analyses],
        "favorites": [{
            "ticker": f["ticker"], "company_name": f["company_name"],
            "created_at": f["created_at"].isoformat() if f["created_at"] else None,
        } for f in favorites],
        "oauth": [{
            "provider": o["provider"], "email": o["provider_email"],
            "created_at": o["created_at"].isoformat() if o["created_at"] else None,
        } for o in oauth],
    }


def _write_admin_audit(conn, *, actor_user_id: int, actor_email: str,
                       action: str, target_type: str, target_id: str | None,
                       target_label: str | None, outcome: str, request_id: str,
                       source_ip_hash: str | None = None,
                       details: dict[str, Any] | None = None) -> None:
    """Append one administrative action inside the mutation's transaction."""
    conn.execute(
        """
        INSERT INTO web_admin_audit_log
            (actor_user_id, actor_email, action, target_type, target_id,
             target_label, outcome, request_id, ip_hash, details)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
        """,
        (actor_user_id, actor_email, action, target_type, target_id,
         target_label, outcome, request_id, source_ip_hash,
         json.dumps(details or {}, ensure_ascii=False)),
    )


def record_admin_action(**entry: Any) -> bool:
    """Audit an action on data kept outside this database, right after it was done.

    Such an action cannot share a transaction with its record, so a failure here is logged
    and does not undo it. Takes the fields of :func:`_write_admin_audit`.
    """
    if not _available():
        return False
    try:
        with _conn() as conn:
            _write_admin_audit(conn, **entry)
        return True
    except Exception:
        logger.exception("admin action %s was not recorded", entry.get("action"))
        return False


def admin_audit_log(limit: int = 50, offset: int = 0) -> dict[str, Any]:
    """Recent privileged mutations, newest first; secrets never enter this log."""
    if not _available():
        return {"ok": False, "reason": "no database"}
    limit = max(1, min(int(limit or 50), 200))
    offset = max(0, int(offset or 0))
    with _conn() as conn:
        total = _scalar(conn, "SELECT COUNT(*) FROM web_admin_audit_log")
        rows = conn.execute(
            """
            SELECT id, created_at, actor_user_id, actor_email, action,
                   target_type, target_id, target_label, outcome, request_id
            FROM web_admin_audit_log
            ORDER BY created_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            (limit, offset),
        ).fetchall()
    return {
        "ok": True,
        "total": int(total) if total is not None else None,
        "items": [{
            "id": r["id"],
            "created_at": r["created_at"].isoformat() if r["created_at"] else None,
            "actor_user_id": r["actor_user_id"],
            "actor_email": r["actor_email"],
            "action": r["action"],
            "target_type": r["target_type"],
            "target_id": r["target_id"],
            "target_label": r["target_label"],
            "outcome": r["outcome"],
            "request_id": r["request_id"],
        } for r in rows],
    }


def user_action(user_id: int, action: str, *, actor_user_id: int,
                actor_email: str, request_id: str,
                source_ip_hash: str | None = None) -> dict[str, Any]:
    """Mutate one account and append an attributable audit record atomically."""
    if not _available():
        return {"ok": False, "reason": "no database"}
    action = (action or "").strip()
    from identity.users import is_admin_email

    with _conn() as conn:
        exists = conn.execute("SELECT id, email FROM web_users WHERE id = %s", (user_id,)).fetchone()
        if not exists:
            _write_admin_audit(
                conn, actor_user_id=actor_user_id, actor_email=actor_email,
                action=action, target_type="user", target_id=str(user_id),
                target_label=None, outcome="not_found", request_id=request_id,
                source_ip_hash=source_ip_hash,
            )
            return {"ok": False, "reason": "not found"}
        # An allowlisted admin cannot be disabled or deleted from the panel.
        # Remove the address from ADMIN_EMAILS first: changing that control-plane
        # configuration is an explicit, reviewable act and prevents lockout.
        if action in {"deactivate", "delete"} and is_admin_email(exists["email"]):
            _write_admin_audit(
                conn, actor_user_id=actor_user_id, actor_email=actor_email,
                action=action, target_type="user", target_id=str(user_id),
                target_label=exists["email"], outcome="denied_protected_admin",
                request_id=request_id, source_ip_hash=source_ip_hash,
            )
            return {"ok": False, "reason": "protected admin"}
        if action == "deactivate":
            conn.execute("UPDATE web_users SET is_active = FALSE WHERE id = %s", (user_id,))
            conn.execute(
                "UPDATE web_sessions SET revoked_at = NOW() WHERE user_id = %s AND revoked_at IS NULL",
                (user_id,),
            )
        elif action == "reactivate":
            conn.execute("UPDATE web_users SET is_active = TRUE WHERE id = %s", (user_id,))
        elif action == "revoke_sessions":
            conn.execute(
                "UPDATE web_sessions SET revoked_at = NOW() WHERE user_id = %s AND revoked_at IS NULL",
                (user_id,),
            )
        elif action == "delete":
            # ON DELETE CASCADE takes sessions, oauth links, history and favourites.
            conn.execute("DELETE FROM web_users WHERE id = %s", (user_id,))
        else:
            return {"ok": False, "reason": f"unknown action: {action}"}
        _write_admin_audit(
            conn, actor_user_id=actor_user_id, actor_email=actor_email,
            action=action, target_type="user", target_id=str(user_id),
            target_label=exists["email"], outcome="success", request_id=request_id,
            source_ip_hash=source_ip_hash,
        )
    logger.info("admin user action: %s on user %s (%s) by %s",
                action, user_id, exists["email"], actor_email)
    return {"ok": True, "action": action, "user_id": user_id}


def set_subscription(user_id: int, tier: str, subscription_until: datetime | None, *,
                     reason: str, actor_user_id: int, actor_email: str,
                     request_id: str, source_ip_hash: str | None = None) -> dict[str, Any]:
    """Set a web entitlement and journal the exact before/after state.

    Payment processing is intentionally outside the product specification.  An
    administrator still needs a controlled way to provision a paid account
    after an external payment or an approved trial, and that action must be as
    attributable as every other privileged account change.
    """
    if not _available():
        return {"ok": False, "reason": "no database"}
    tier = (tier or "").strip().lower()
    if tier not in {"free", "pro"}:
        return {"ok": False, "reason": "invalid tier"}
    reason = (reason or "").strip()
    if len(reason) < 3:
        return {"ok": False, "reason": "reason required"}
    if tier == "free":
        subscription_until = None
    with _conn() as conn:
        row = conn.execute(
            "SELECT id, email, tier, subscription_until FROM web_users WHERE id = %s",
            (user_id,),
        ).fetchone()
        if not row:
            _write_admin_audit(
                conn, actor_user_id=actor_user_id, actor_email=actor_email,
                action="set_subscription", target_type="user", target_id=str(user_id),
                target_label=None, outcome="not_found", request_id=request_id,
                source_ip_hash=source_ip_hash,
            )
            return {"ok": False, "reason": "not found"}
        old = {"tier": row.get("tier") or "free", "subscription_until": row.get("subscription_until")}
        updated = conn.execute(
            """
            UPDATE web_users SET tier = %s, subscription_until = %s
            WHERE id = %s
            RETURNING tier, subscription_until
            """,
            (tier, subscription_until, user_id),
        ).fetchone()
        new = {"tier": updated["tier"], "subscription_until": updated["subscription_until"]}
        _write_admin_audit(
            conn, actor_user_id=actor_user_id, actor_email=actor_email,
            action="set_subscription", target_type="user", target_id=str(user_id),
            target_label=row["email"], outcome="success", request_id=request_id,
            source_ip_hash=source_ip_hash,
            details={
                "reason": reason,
                "before": {**old, "subscription_until": old["subscription_until"].isoformat() if old["subscription_until"] else None},
                "after": {**new, "subscription_until": new["subscription_until"].isoformat() if new["subscription_until"] else None},
            },
        )
    return {
        "ok": True, "user_id": user_id, "tier": new["tier"],
        "subscription_until": new["subscription_until"].isoformat() if new["subscription_until"] else None,
    }
