"""The SMM content plan: read from the owner's workbook, results entered by hand."""
import base64
import io
from datetime import date, datetime, timedelta, timezone

from openpyxl import Workbook
import pytest

import web_analytics as wa
from marketing import content_plan, store
from marketing.errors import MarketingError
from test_marketing_api import client  # noqa: F401
from test_marketing_core import CMO, OWNER, isolated  # noqa: F401

BASE = "/api/admin/ai-marketing/content-plan"
HEADER = ["Дата", "День", "Площадка", "Формат", "Тема", "Главная мысль", "Заголовок, o‘zbekcha", "Реклама", "Откуда данные"]
BOTH = "Instagram, Facebook"


def row(day, topic, kind="Reels", platform=BOTH, ads="без рекламы"):
    return [day, "Пн", platform, kind, topic, "Мысль", "Sarlavha", ads, "Рынок"]


def book(january=None):
    """The real file's shape: a title, an offset header, extra rows with no header
    of their own, Telegram topics below another table, and sheets that are not posts."""
    wb = Workbook()
    sheet = wb.active
    sheet.title = "Январь"
    rows = january if january is not None else [
        row(46391, "Что где находится"), row(46393, "Сравнение 3 банков", "Карусель", ads="с рекламой"),
        row(datetime(2027, 1, 8), "Обзор недели"), row("15.01.2027", "Обзор недели")]
    for line in [["План публикаций"], [], HEADER, *rows, [], ["Готовые ролики сверх плана"], row(46397, "Туториал")]:
        sheet.append(line)
    sheet = wb.create_sheet("Telegram")
    for line in [["Telegram-канал"], [], ["Когда", "День", "Рубрика"], ["Утро", "Пн–Пт", "Новости"], [],
                 ["Дата", "День", "Тема", "Главная мысль", "Откуда данные"], [46394, "Чт", "Три банка", "Мысль", "Рынок"]]:
        sheet.append(line)
    sheet = wb.create_sheet("Реклама")
    for line in [["Месяц", "Что рекламируем", "Начало"], ["Январь", "Сравнение 3 банков", 46393]]:
        sheet.append(line)
    sheet = wb.create_sheet("Даты")
    for line in [["Дата", "Событие", "Источник"], ["5 января", "Собрание", "Календарь"]]:
        sheet.append(line)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def posts():
    with store.connection() as c:
        return {(p["date"], p["platform"], p["topic"]): p for p in store.list_items(c, "content_post")}


def load(data):
    return content_plan.apply(OWNER, data, content_plan.preview(data)["digest"])


def test_the_workbook_becomes_one_post_per_platform():
    seen = content_plan.preview(book())
    assert (seen["rows"], seen["total"], seen["new"]) == (6, 11, 11)
    assert seen["by_platform"] == {"instagram": 5, "facebook": 5, "telegram": 1}
    assert (seen["first_date"], seen["last_date"]) == ("2027-01-04", "2027-01-15")
    assert seen["ignored_sheets"] == ["Реклама", "Даты"] and seen["skipped"] == []
    assert posts() == {}                                                   # a preview saves nothing
    load(book())
    saved = posts()
    assert len(saved) == 11
    first = saved["2027-01-04", "instagram", "Что где находится"]
    assert (first["kind"], first["paid"], first["status"], first["headline"]) == ("reel", False, "planned", "Sarlavha")
    banks = saved["2027-01-06", "facebook", "Сравнение 3 банков"]
    assert (banks["kind"], banks["paid"]) == ("carousel", True)
    assert ("2027-01-10", "facebook", "Туториал") in saved
    assert saved["2027-01-07", "telegram", "Три банка"]["kind"] == "post"


def test_the_same_file_again_adds_and_changes_nothing():
    load(book())
    before = posts()
    again = content_plan.preview(book())
    assert (again["new"], again["changed"], again["missing"], again["unchanged"]) == (0, 0, 0, 11)
    load(book())
    assert posts() == before


def test_a_newer_file_flags_what_it_dropped_and_keeps_results_and_own_edits():
    load(book())
    key = ("2027-01-04", "instagram", "Что где находится")
    edited = content_plan.save(OWNER, posts()[key]["id"], {**content_plan.editable(posts()[key]), "idea": "Моя мысль",
        "status": "published", "figures": {"1": {"reach": 0, "saves": None}}}, 1, now=datetime(2027, 1, 20, tzinfo=timezone.utc))
    newer = book([row(46391, "Что где находится", "Карусель"), row(datetime(2027, 1, 8), "Обзор недели")])
    seen = content_plan.preview(newer)
    assert (seen["new"], seen["changed"], seen["missing"]) == (0, 2, 4)
    load(newer)
    saved = posts()
    assert len(saved) == 11 and saved["2027-01-06", "facebook", "Сравнение 3 банков"]["missing_from_file"] is True
    kept = saved[key]
    assert (kept["kind"], kept["idea"], kept["status"]) == ("carousel", "Моя мысль", "published")
    assert kept["figures"] == edited["figures"] and kept["version"] == 3
    load(book())
    assert not any(p["missing_from_file"] for p in posts().values())


def test_a_file_for_other_months_does_not_flag_these():
    load(book())
    load(_april())
    assert not any(p["missing_from_file"] for p in posts().values())


def _april():
    wb = Workbook()
    for line in [HEADER, row(datetime(2027, 4, 1), "Апрель")]:
        wb.active.append(line)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def test_rows_that_cannot_be_read_are_named_not_dropped_silently():
    data = book([row("скоро", "Без даты"), row(46391, "Без площадки", platform="TikTok"), row(46391, "Повтор"), row(46391, "Повтор")])
    seen = content_plan.preview(data)
    assert [(item["sheet"], item["row"]) for item in seen["skipped"]] == [("Январь", 4), ("Январь", 5), ("Январь", 7)]


@pytest.mark.parametrize("data, code", [
    (b"", "PLAN_UNREADABLE"), (b"not a workbook", "PLAN_UNREADABLE"), (b"PK\x03\x04broken", "PLAN_UNREADABLE"),
    (b"x" * (content_plan.MAX_BYTES + 1), "PLAN_TOO_LARGE")])
def test_a_broken_or_oversize_file_is_refused(data, code):
    with pytest.raises(MarketingError) as refused:
        content_plan.preview(data)
    assert refused.value.code == code and refused.value.status == 422


def test_a_file_that_unpacks_to_too_much_or_has_no_plan_is_refused(monkeypatch):
    empty = io.BytesIO()
    Workbook().save(empty)
    with pytest.raises(MarketingError) as refused:
        content_plan.preview(empty.getvalue())
    assert refused.value.code == "PLAN_EMPTY"
    monkeypatch.setattr(content_plan, "MAX_UNPACKED", 1000)
    with pytest.raises(MarketingError) as refused:
        content_plan.preview(book())
    assert refused.value.code == "PLAN_TOO_LARGE"


def test_too_many_rows_are_refused(monkeypatch):
    monkeypatch.setattr(content_plan, "MAX_ROWS", 5)
    with pytest.raises(MarketingError) as refused:
        content_plan.preview(book())
    assert refused.value.code == "PLAN_TOO_LARGE"


def test_figures_need_a_published_post_and_a_day_that_has_come():
    now = datetime(2027, 1, 7, 6, tzinfo=timezone.utc)
    load(book())
    item = posts()["2027-01-04", "instagram", "Что где находится"]
    data = {**content_plan.editable(item), "figures": {"1": {"reach": 400}}}
    with pytest.raises(MarketingError, match="опубликован"):
        content_plan.save(OWNER, item["id"], data, 1, now=now)
    data["status"] = "published"
    with pytest.raises(MarketingError, match="7"):
        content_plan.save(OWNER, item["id"], {**data, "figures": {"7": {"reach": 400}}}, 1, now=now)
    saved = content_plan.save(OWNER, item["id"], data, 1, now=now)
    figures = saved["figures"]["1"]
    assert figures["reach"] == 400 and figures["saves"] is None and figures["entered_at"] == now.isoformat()
    later = content_plan.save(OWNER, item["id"], {**data, "topic": "Новая тема"}, 2, now=now + timedelta(hours=5))
    assert later["figures"]["1"]["entered_at"] == now.isoformat()          # the figure itself did not change
    with pytest.raises(MarketingError) as stale:
        content_plan.save(OWNER, item["id"], data, 2, now=now)
    assert stale.value.code == "VERSION_CONFLICT"


@pytest.mark.parametrize("goal", ["stop", "finish", "useful"])
def test_telegram_refuses_a_goal_it_gives_no_figure_for(goal):
    """Telegram reports no saves, early exits or watch time, so such a post could never be judged."""
    data = {"date": "2026-12-20", "platform": "telegram", "topic": "Пост", "goal": goal}
    with pytest.raises(MarketingError, match="Telegram") as refused:
        content_plan.create(OWNER, data)
    assert (refused.value.code, refused.value.status) == ("GOAL_NOT_MEASURED", 422)
    saved = content_plan.create(OWNER, {**data, "platform": "instagram"})
    with pytest.raises(MarketingError, match="Telegram"):
        content_plan.save(OWNER, saved["id"], data, saved["version"])


def test_telegram_keeps_the_goals_it_can_measure():
    for goal in ("share", "site", "subscribe", None):
        assert content_plan.create(OWNER, {"date": "2026-12-20", "platform": "telegram", "topic": "Пост", "goal": goal})["goal"] == goal


def test_links_name_the_platform_the_post_and_keep_the_advert_apart():
    load(book())
    post = content_plan.public(posts()["2027-01-06", "facebook", "Сравнение 3 банков"], [], None, datetime.now(timezone.utc))
    code = post["id"]
    assert post["link"] == f"https://uzstock.uz/?utm_source=facebook&utm_medium=organic&utm_campaign=smm-{code}&utm_content={code}"
    assert post["ad_link"] == post["link"].replace("organic", "paid")
    assert wa._utm(f"smm-{code}") == f"smm-{code}"                          # the visit record keeps the tag whole
    plain = content_plan.public(posts()["2027-01-04", "facebook", "Что где находится"], [], None, datetime.now(timezone.utc))
    assert plain["ad_link"] is None and plain["visits"] is None


def test_only_the_owner_changes_the_plan(client, monkeypatch):  # noqa: F811
    data = book()
    for act in (lambda: content_plan.apply(CMO, data, content_plan.preview(data)["digest"]),
                lambda: content_plan.create(CMO, {"date": "2027-01-04", "platform": "telegram", "topic": "Пост"}),
                lambda: content_plan.save_targets(CMO, "2027-01", {"visits": 1}, 0),
                lambda: content_plan.save_subscribers(CMO, "2027-01-04", {"telegram": 1}, 0)):
        with pytest.raises(MarketingError) as refused:
            act()
        assert refused.value.code == "OWNER_REQUIRED"


@pytest.fixture
def traffic(monkeypatch):
    """What the site's own counter would answer."""
    answers = {"campaigns": {}, "weeks": {}}
    monkeypatch.setattr(wa, "campaign_visits", lambda prefix, since: answers["campaigns"])
    monkeypatch.setattr(wa, "week_traffic", lambda weeks: {w: answers["weeks"].get(w.isoformat()) for w in weeks})
    return answers


def test_http_import_edit_and_visits(client, traffic):  # noqa: F811
    upload = {"content": base64.b64encode(book()).decode()}
    seen = client.post(BASE + "/preview", json=upload).json()
    assert seen["preview"]["total"] == 11
    assert client.post(BASE + "/import", json={**upload, "digest": "0" * 64}).status_code == 409
    assert client.post(BASE + "/import", json={**upload, "digest": seen["preview"]["digest"]}).status_code == 200
    assert client.post(BASE + "/preview", json={"content": "%%%"}).status_code == 422
    listed = client.get(BASE).json()
    assert len(listed["posts"]) == 11 and [p["date"] for p in listed["posts"]] == sorted(p["date"] for p in listed["posts"])
    item = listed["posts"][0]
    traffic["campaigns"] = {f"smm-{item['id']}": {item["date"]: 3, (date.fromisoformat(item["date"]) + timedelta(days=6)).isoformat(): 2,
                                                   (date.fromisoformat(item["date"]) + timedelta(days=7)).isoformat(): 4}}
    found = {p["id"]: p for p in client.get(BASE).json()["posts"]}
    assert found[item["id"]]["visits"] == {"total": 9, "day7": 5}
    assert found[listed["posts"][1]["id"]]["visits"] == {"total": 0, "day7": 0}
    path = f"{BASE}/posts/{item['id']}"
    data = {**listed["posts"][0]["data"], "goal": "site"}
    assert client.put(path, json={"data": data, "expected_version": 1}).json()["item"]["version"] == 2
    assert client.put(path, json={"data": data, "expected_version": 1}).status_code == 409
    for bad in ({"landing": "//example.test"}, {"landing": "/a?utm_source=x"}, {"link": "javascript:alert(1)"}, {"goal": "fame"},
                {"figures": {"2": {"reach": 1}}}, {"figures": {"1": {"skip_rate": 101}}}, {"figures": {"1": {"reach": -1}}}):
        assert client.put(path, json={"data": {**data, **bad}, "expected_version": 2}).status_code == 422, bad
    made = client.post(BASE + "/posts", json={"data": {"date": "2026-12-30", "platform": "instagram", "topic": "Уже вышел"}})
    assert made.status_code == 200 and made.json()["item"]["imported"] is None


def test_a_broken_counter_leaves_the_plan_readable(client, monkeypatch):  # noqa: F811
    def down(*args):
        raise RuntimeError("database is away")
    monkeypatch.setattr(wa, "campaign_visits", down)
    monkeypatch.setattr(wa, "week_traffic", down)
    load(book())
    listed = client.get(BASE)
    assert listed.status_code == 200 and listed.json()["posts"][0]["visits"] is None
    week = client.get(BASE + "/week").json()["week"]
    assert week["figures"]["visits"]["value"] is None and week["figures"]["dau"]["value"] is None


def test_week_shows_each_figure_beside_the_last_week_and_the_plan(client, traffic, monkeypatch):  # noqa: F811
    now = datetime(2027, 2, 9, 6, tzinfo=timezone.utc)
    traffic["weeks"] = {"2027-02-01": {"visits": 260, "sources": {"ads": 110, "instagram": 30}, "from_posts": 38, "dau": 29.4, "days": 7},
                        "2027-01-25": {"visits": 215, "sources": {}, "from_posts": 0, "dau": 25, "days": 7}}
    content_plan.save_subscribers(OWNER, "2027-01-25", {"instagram": 120, "telegram": 0}, 0, now=now)
    content_plan.save_subscribers(OWNER, "2027-02-01", {"instagram": 134, "telegram": 7}, 0, now=now)
    week = content_plan.week(None, now)
    assert (week["starts_on"], week["ends_on"], week["latest"]) == ("2027-02-01", "2027-02-07", "2027-02-01")
    assert week["figures"]["visits"] == {"value": 260, "previous": 215, "target": None}
    assert week["figures"]["dau"] == {"value": 29.4, "previous": 25, "target": None}
    assert week["figures"]["instagram"] == {"value": 134, "previous": 120, "target": None}
    assert week["figures"]["telegram"] == {"value": 7, "previous": 0, "target": None}
    assert week["figures"]["facebook"] == {"value": None, "previous": None, "target": None}
    assert "subscribers" not in week["figures"]                            # one reader may follow all three
    assert week["sources"] == {"ads": 110, "instagram": 30} and week["from_posts"] == 38
    content_plan.save_targets(OWNER, "2027-02", {"visits": 300, "dau": None}, 0)
    assert content_plan.week("2027-02-01", now)["figures"]["visits"]["target"] == 300
    for wrong in ("2027-02-02", "2027-02-08", "nonsense"):                  # not a Monday, not over yet, not a date
        with pytest.raises(MarketingError):
            content_plan.week(wrong, now)
    with pytest.raises(MarketingError):
        content_plan.save_subscribers(OWNER, "2027-02-08", {"instagram": 1}, 0, now=now)


def test_the_plan_is_not_part_of_the_polled_workspace(client, traffic):  # noqa: F811
    load(book())
    assert "Туториал" not in client.get("/api/admin/ai-marketing/workspace").text
