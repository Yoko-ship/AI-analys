"""The dated SMM plan and what each post brought.

The plan arrives as the owner's workbook; one row becomes one post per platform.
Figures from the platforms are entered by hand until the accounts grant access to
their statistics. Nothing here publishes: approval and release stay in delivery.
An empty figure means "no data" and is stored as None, never as zero.
"""
from datetime import date, datetime, time, timedelta, timezone
import hashlib
import io
import logging
import re
import zipfile
from typing import Literal
from urllib.parse import urlencode, urlsplit

from pydantic import Field, ValidationError, field_validator

import web_analytics
from . import post_results, store as s
from .errors import MarketingError, require_owner
from .models import Input

log = logging.getLogger(__name__)

Day, Clock = date, time  # Post has fields of the same names

KIND = "content_post"
CAMPAIGN = web_analytics.POST_CAMPAIGN
PLATFORMS = ("instagram", "facebook", "telegram")
MAX_BYTES = 2_000_000
MAX_UNPACKED = 40_000_000
MAX_ROWS = 3000
MAX_COLUMNS = 40

# What a workbook supplies. Everything else on a post belongs to the owner.
FROM_FILE = ("date", "platform", "topic", "idea", "headline", "kind", "paid", "data_source")
HEADERS = {"дата": "date", "день": "weekday", "площадка": "platforms", "формат": "format", "тема": "topic",
           "главная мысль": "idea", "заголовок": "headline", "реклама": "ads", "откуда данные": "data_source"}
POST_TABLE = {"date", "weekday", "platforms", "format", "topic"}
TELEGRAM_TABLE = {"date", "weekday", "topic", "idea"}
KINDS = {"reels": "reel", "reel": "reel", "рилс": "reel", "карусель": "carousel", "carousel": "carousel",
         "сторис": "story", "stories": "story", "история": "story", "видео": "video", "пост": "post", "альбом": "post"}


class Figures(Input):
    reach: int | None = Field(default=None, ge=0, le=10**9)          # views on Telegram, which has no reach
    skip_rate: float | None = Field(default=None, ge=0, le=100)
    watch_seconds: float | None = Field(default=None, ge=0, le=36000)
    saves: int | None = Field(default=None, ge=0, le=10**9)
    shares: int | None = Field(default=None, ge=0, le=10**9)
    comments: int | None = Field(default=None, ge=0, le=10**9)
    follows: int | None = Field(default=None, ge=0, le=10**9)


class Post(Input):
    date: Day
    time: Clock | None = None
    platform: Literal["instagram", "facebook", "telegram"]
    topic: str = Field(min_length=1, max_length=300)
    idea: str = Field(default="", max_length=1000)
    headline: str = Field(default="", max_length=300)
    kind: Literal["reel", "carousel", "post", "story", "video"] = "post"
    format: int | None = Field(default=None, ge=1, le=6)
    hook_type: str = Field(default="", max_length=60)
    hook_text: str = Field(default="", max_length=300)
    length: int | None = Field(default=None, ge=1, le=36000)         # seconds, or slides of a carousel
    language: Literal["", "uz", "ru", "uz_ru"] = ""
    goal: Literal["stop", "finish", "useful", "share", "site", "subscribe"] | None = None
    closing: str = Field(default="", max_length=300)
    music: str = Field(default="", max_length=200)
    testing: str = Field(default="", max_length=500)
    ai_footage: bool = False
    paid: bool = False
    special: bool = False
    data_source: str = Field(default="", max_length=500)
    landing: str = Field(default="/", max_length=300, pattern=r"^/([^/\s?#\\][^\s?#\\]*)?$")
    link: str = Field(default="", max_length=500)
    status: Literal["planned", "published", "cancelled"] = "planned"
    figures: dict[Literal["1", "3", "7", "28"], Figures] = Field(default_factory=dict)

    @field_validator("link")
    @classmethod
    def https_link(cls, value):
        if value and (urlsplit(value).scheme != "https" or not urlsplit(value).hostname or re.search(r"\s", value)):
            raise ValueError("Ссылка на пост должна начинаться с https://")
        return value


class Targets(Input):
    visits: int | None = Field(default=None, ge=0, le=10**9)
    dau: int | None = Field(default=None, ge=0, le=10**9)
    instagram: int | None = Field(default=None, ge=0, le=10**9)
    facebook: int | None = Field(default=None, ge=0, le=10**9)
    telegram: int | None = Field(default=None, ge=0, le=10**9)


class Subscribers(Input):
    instagram: int | None = Field(default=None, ge=0, le=10**9)
    facebook: int | None = Field(default=None, ge=0, le=10**9)
    telegram: int | None = Field(default=None, ge=0, le=10**9)


def _refuse(code, message, status=422):
    raise MarketingError(code, message, status)


# --- reading the workbook ---------------------------------------------------

def _text(value, limit=1000):
    return re.sub(r"\s+", " ", str(value if value is not None else "")).strip()[:limit]


def _columns(cells):
    """{field: column} when this row is a table header."""
    found = {}
    for index, cell in enumerate(cells):
        name = HEADERS.get(_text(cell).lower().split(",")[0])
        if name:
            found.setdefault(name, index)
    return found


def _day(value, epoch):
    from openpyxl.utils.datetime import from_excel
    try:
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            value = from_excel(value, epoch)
        if isinstance(value, datetime):
            value = value.date()
        if isinstance(value, date):
            return value if 2000 <= value.year <= 2100 else None
        text = _text(value)
        return datetime.strptime(text, "%d.%m.%Y" if "." in text else "%Y-%m-%d").date()
    except (ValueError, OverflowError, TypeError):
        return None


def _open(data):
    from openpyxl import load_workbook
    if len(data) > MAX_BYTES:
        _refuse("PLAN_TOO_LARGE", "Файл больше 2 МБ. Сохраните план без картинок.")
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            unpacked = sum(item.file_size for item in archive.infolist())
        if unpacked <= MAX_UNPACKED:
            return load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:  # noqa: BLE001 - openpyxl raises many types for a damaged file
        _refuse("PLAN_UNREADABLE", "Не удалось прочитать файл. Нужна таблица Excel в формате .xlsx.")
    _refuse("PLAN_TOO_LARGE", "В файле слишком много данных для плана публикаций.")


def read(data):
    """Posts in the workbook, sheets that hold none, and rows that could not be read."""
    book = _open(data)
    posts, skipped, ignored, rows = {}, [], [], 0
    try:
        for sheet in book.worksheets:
            sheet.reset_dimensions()       # a wrong stated size must not hide rows
            columns, seen = {}, 0
            for number, cells in enumerate(sheet.iter_rows(max_col=MAX_COLUMNS, values_only=True), 1):
                if number > MAX_ROWS:
                    _refuse("PLAN_TOO_LARGE", f"На листе «{_text(sheet.title, 60)}» больше {MAX_ROWS} строк.")
                header = _columns(cells)
                telegram = "telegram" in sheet.title.lower() and TELEGRAM_TABLE <= set(header)
                if POST_TABLE <= set(header) or telegram:
                    columns = header
                    continue
                if not columns:
                    continue
                value = {name: cells[index] if index < len(cells) else None for name, index in columns.items()}
                topic = _text(value["topic"], 300)
                if not topic:
                    continue               # a blank line or a caption such as "Готовые ролики"
                seen += 1
                problem = _add(posts, value, topic, _day(value["date"], book.epoch), telegram_only="platforms" not in columns)
                if problem:
                    skipped.append({"sheet": _text(sheet.title, 60), "row": number, "topic": topic, "reason": problem})
                else:
                    rows += 1
            if not seen:
                ignored.append(_text(sheet.title, 60))
    except MarketingError:
        raise
    except Exception:  # noqa: BLE001 - a part of the file is damaged
        log.warning("content plan workbook could not be read", exc_info=True)
        _refuse("PLAN_UNREADABLE", "Не удалось прочитать файл. Нужна таблица Excel в формате .xlsx.")
    finally:
        book.close()
    if not posts:
        _refuse("PLAN_EMPTY", "В файле не найдена таблица со столбцами Дата, День, Площадка, Формат, Тема.")
    return {"posts": posts, "rows": rows, "skipped": skipped, "ignored_sheets": ignored}


def _add(posts, value, topic, day, *, telegram_only):
    """Put one row's posts into ``posts``; returns why the row cannot be used."""
    if not day:
        return "не распознана дата"
    names = ["telegram"] if telegram_only else [n for n in re.split(r"[,;/+]|\sи\s", _text(value["platforms"]).lower()) if n.strip()]
    platforms = [name.strip() for name in names]
    unknown = [name for name in platforms if name not in PLATFORMS]
    if unknown or not platforms:
        return "неизвестная площадка" if unknown else "не указана площадка"
    words = _text(value.get("format")).lower()
    kind = "post" if telegram_only else next((kind for word, kind in KINDS.items() if word in words), None)
    if not kind:
        return "неизвестный формат"
    made = {}
    for platform in platforms:
        post = {"date": day.isoformat(), "platform": platform, "topic": topic, "idea": _text(value.get("idea")),
                "headline": _text(value.get("headline"), 300), "kind": kind,
                "paid": _text(value.get("ads")).lower().startswith("с рекламой"), "data_source": _text(value.get("data_source"), 500)}
        made[_code(post)] = post
    if set(made) & set(posts):
        return "такая публикация уже есть выше"
    posts.update(made)
    return ""


def _code(post):
    """The same row of the plan is the same post in every later file."""
    return hashlib.sha256(s.encode([post["date"], post["platform"], post["topic"].casefold()]).encode()).hexdigest()[:10]


# --- saving the plan ---------------------------------------------------------

def _month_span(posts):
    days = sorted(post["date"] for post in posts)
    return days[0][:7], days[-1][:7]


def _changes(plan, saved):
    """What importing ``plan`` would do: {new, changed, missing} records by id."""
    new, changed, missing = {}, {}, {}
    for code, post in plan.items():
        old = saved.get(code)
        if not old:
            new[code] = post
            continue
        before = old.get("imported") or {}
        # Only what the file itself changed; the owner's own edits stay.
        fields = {name: post[name] for name in FROM_FILE if post[name] != before.get(name)}
        if fields or old["missing_from_file"]:
            changed[code] = fields
    first, last = _month_span(plan.values())
    platforms = {post["platform"] for post in plan.values()}
    for code, old in saved.items():
        source = old.get("imported")
        if (source and code not in plan and not old["missing_from_file"]
                and first <= source["date"][:7] <= last and source["platform"] in platforms):
            missing[code] = old
    return new, changed, missing


def _saved(c):
    return {post["id"]: post for post in s.list_items(c, KIND)}


def preview(data):
    found = read(data)
    with s.connection() as c:
        new, changed, missing = _changes(found["posts"], _saved(c))
    posts = list(found["posts"].values())
    days = sorted(post["date"] for post in posts)
    return {"digest": hashlib.sha256(data).hexdigest(), "rows": found["rows"], "total": len(posts),
            "by_platform": {name: count for name in PLATFORMS if (count := sum(p["platform"] == name for p in posts))},
            "first_date": days[0], "last_date": days[-1], "new": len(new), "changed": len(changed), "missing": len(missing),
            "unchanged": len(posts) - len(new) - len(changed),
            "ignored_sheets": found["ignored_sheets"], "skipped": found["skipped"]}


def apply(actor, data, digest):
    require_owner(actor)
    if hashlib.sha256(data).hexdigest() != digest:
        _refuse("PLAN_CHANGED", "Файл изменился после проверки. Проверьте его ещё раз.", 409)
    plan = read(data)["posts"]
    with s.connection(write=True) as c:
        saved = _saved(c)
        new, changed, missing = _changes(plan, saved)
        for code, post in new.items():
            value = Post.model_validate(post).model_dump(mode="json")
            s.put(c, KIND, {**value, "id": code, "imported": post, "missing_from_file": False},
                  actor=actor, action="content_plan_imported", expected_version=0)
        for code, fields in changed.items():
            s.put(c, KIND, {**saved[code], **fields, "imported": plan[code], "missing_from_file": False},
                  actor=actor, action="content_plan_imported", expected_version=saved[code]["version"])
        for code, old in missing.items():
            s.put(c, KIND, {**old, "missing_from_file": True}, actor=actor,
                  action="content_plan_row_missing", expected_version=old["version"])
    return {"new": len(new), "changed": len(changed), "missing": len(missing)}


# --- one post ------------------------------------------------------------------

def editable(post):
    """The fields of a saved post the owner's form sends back."""
    value = {name: post[name] for name in Post.model_fields}
    return {**value, "figures": {day: {name: row[name] for name in Figures.model_fields} for day, row in post["figures"].items()}}


def _validated(data):
    try:
        value = Post.model_validate(data).model_dump(mode="json")
    except ValidationError as exc:
        _refuse("INVALID_POST", "; ".join(error["msg"] for error in exc.errors()))
    if value["platform"] == "telegram" and value["goal"] and value["goal"] not in post_results.TELEGRAM_GOALS:
        _refuse("GOAL_NOT_MEASURED", "Telegram не даёт цифр для этой цели. Выберите другую цель.")
    return value


def _stamp(value, previous, now):
    """Keep only entered days, each with the moment its numbers were last changed."""
    kept = {}
    for day, figures in value["figures"].items():
        if all(number is None for number in figures.values()):
            continue
        before = previous.get(day) or {}
        same = all(before.get(name) == number for name, number in figures.items())
        if not same:
            if value["status"] != "published":
                _refuse("POST_NOT_PUBLISHED", "Цифры можно внести, когда пост опубликован.")
            if not post_results.due(value, day, now):
                _refuse("FIGURES_TOO_EARLY", f"Цифры за день {day} можно внести, когда он наступит.")
        kept[day] = {**figures, "entered_at": before["entered_at"] if same else now.isoformat()}
    return kept


def save(actor, post_id, data, expected_version, now=None):
    require_owner(actor)
    now = now or datetime.now(timezone.utc)
    value = _validated(data)
    with s.connection(write=True) as c:
        old = s.get(c, KIND, post_id)
        if old["version"] != expected_version:
            _refuse("VERSION_CONFLICT", "This record changed. Reload before saving.", 409)
        value["figures"] = _stamp(value, old["figures"], now)
        return s.put(c, KIND, {**old, **value}, actor=actor, action="content_post_saved", expected_version=expected_version)


def create(actor, data, now=None):
    require_owner(actor)
    value = _validated(data)
    value["figures"] = _stamp(value, {}, now or datetime.now(timezone.utc))
    with s.connection(write=True) as c:
        return s.put(c, KIND, {**value, "id": s.uid("own")[4:14], "imported": None, "missing_from_file": False},
                     actor=actor, action="content_post_created", expected_version=0)


def _link(post, medium):
    return f"https://uzstock.uz{post['landing']}?" + urlencode({
        "utm_source": post["platform"], "utm_medium": medium,
        "utm_campaign": CAMPAIGN + post["id"], "utm_content": post["id"]})


def public(post, posts, visits, now):
    return {**post, "data": editable(post), "link": _link(post, "organic"), "post_link": post["link"],
            "ad_link": _link(post, "paid") if post["paid"] else None,
            "visits": (visits or {}).get(post["id"]), "verdict": post_results.verdict(post, posts, visits, now)}


def _visits(posts):
    """Visits by each post's own tag: in all, and in its first seven days."""
    if not posts:
        return None
    first = min(date.fromisoformat(post["date"]) for post in posts)
    try:
        counted = web_analytics.campaign_visits(CAMPAIGN, first)
    except Exception:  # noqa: BLE001 - the plan stays readable while the counter is away
        log.warning("visits by post are unavailable", exc_info=True)
        return None
    if counted is None:
        return None
    result = {}
    for post in posts:
        days = counted.get(CAMPAIGN + post["id"]) or {}
        end = (date.fromisoformat(post["date"]) + timedelta(days=post_results.VERDICT_DAY)).isoformat()
        result[post["id"]] = {"total": sum(days.values()), "day7": sum(n for day, n in days.items() if day < end)}
    return result


def listing(now=None):
    now = now or datetime.now(timezone.utc)
    with s.connection() as c:
        posts = sorted(s.list_items(c, KIND), key=lambda p: (p["date"], p["time"] or "", p["topic"], p["platform"]))
    visits = _visits(posts)
    return {"posts": [public(post, posts, visits, now) for post in posts], "today": post_results.today(now).isoformat()}


# --- the week ------------------------------------------------------------------

def _latest_week(now):
    day = post_results.today(now)
    return day - timedelta(days=day.weekday() + 7)


def _week(value, now):
    latest = _latest_week(now)
    if value is None:
        return latest
    try:
        start = date.fromisoformat(value)
    except ValueError:
        start = None
    if not start or start.weekday() or start > latest:
        _refuse("INVALID_WEEK", "Выберите завершённую неделю, с понедельника.")
    return start


def _month(value):
    if not re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])", value):
        _refuse("INVALID_MONTH", "Укажите месяц в виде 2027-01.")
    return value


def week(value=None, now=None):
    """The three main figures beside the previous week and the month's target.

    Followers of the three platforms are never added up: it can be one person.
    """
    now = now or datetime.now(timezone.utc)
    start = _week(value, now)
    before, month = start - timedelta(days=7), start.isoformat()[:7]
    with s.connection() as c:
        records = [s.get(c, "content_week", day.isoformat(), required=False) for day in (start, before)]
        targets = s.get(c, "content_target", month, required=False)
    try:
        traffic = web_analytics.week_traffic([start, before])
    except Exception:  # noqa: BLE001
        log.warning("weekly visits are unavailable", exc_info=True)
        traffic = {}
    site, site_before = (traffic.get(day) or {} for day in (start, before))
    people, people_before = ((record or {}).get("data") or {} for record in records)
    goals = (targets or {}).get("data") or {}
    figures = {name: {"value": site.get(name), "previous": site_before.get(name), "target": goals.get(name)} for name in ("visits", "dau")}
    figures |= {name: {"value": people.get(name), "previous": people_before.get(name), "target": goals.get(name)} for name in PLATFORMS}
    return {"starts_on": start.isoformat(), "ends_on": (start + timedelta(days=6)).isoformat(),
            "latest": _latest_week(now).isoformat(), "month": month, "figures": figures,
            "sources": site.get("sources") or {}, "from_posts": site.get("from_posts"), "days": site.get("days"),
            "subscribers_version": (records[0] or {}).get("version", 0), "targets_version": (targets or {}).get("version", 0)}


def _numbers(model, data):
    try:
        return model.model_validate(data).model_dump()
    except ValidationError as exc:
        _refuse("INVALID_NUMBERS", "; ".join(error["msg"] for error in exc.errors()))


def save_subscribers(actor, start, data, expected_version, now=None):
    require_owner(actor)
    day = _week(start, now or datetime.now(timezone.utc)).isoformat()
    with s.connection(write=True) as c:
        return s.put(c, "content_week", {"id": day, "data": _numbers(Subscribers, data)}, actor=actor,
                     action="content_subscribers_saved", expected_version=expected_version)


def save_targets(actor, month, data, expected_version):
    require_owner(actor)
    with s.connection(write=True) as c:
        return s.put(c, "content_target", {"id": _month(month), "data": _numbers(Targets, data)}, actor=actor,
                     action="content_targets_saved", expected_version=expected_version)
