"""A post is judged against our own earlier posts, and only on enough data."""
from datetime import date, datetime, timedelta, timezone

import pytest

from marketing import post_results as r

NOW = datetime(2027, 4, 1, 6, tzinfo=timezone.utc)
START = date(2027, 1, 4)


def post(n, *, saves=10, reach=1000, **changes):
    """The n-th reel, two days apart; ``saves`` per 1,000 reach is its figure."""
    figures = {"reach": reach, "saves": saves, "shares": 10, "skip_rate": 50, "watch_seconds": 10, "follows": 10}
    figures.update(changes.pop("figures", {}))
    return {"id": f"p{n}", "date": (START + timedelta(days=2 * n)).isoformat(), "time": None, "platform": "instagram",
            "kind": "reel", "status": "published", "paid": False, "special": False, "goal": "useful", "length": 20,
            "figures": {"7": figures}, **changes}


def judge(subject, others, visits=None, now=NOW):
    return r.verdict(subject, [*others, subject], visits, now)


HISTORY = [post(n) for n in range(10)]


@pytest.mark.parametrize("saves, code", [(13, "success"), (12.9, "usual"), (10, "usual"), (7.1, "usual"), (7, "weak")])
def test_thirty_percent_is_the_boundary_on_both_sides(saves, code):
    result = judge(post(20, saves=saves), HISTORY)
    assert (result["code"], result["norm"], result["compared"]) == (code, 10, 10)


@pytest.mark.parametrize("skip, code", [(35, "success"), (36, "usual"), (65, "weak")])
def test_fewer_people_leaving_is_better(skip, code):
    assert judge(post(20, goal="stop", figures={"skip_rate": skip}), HISTORY)["code"] == code


def test_each_goal_reads_its_own_figure():
    better = {"reach": 2000, "saves": 40, "shares": 40, "skip_rate": 20, "watch_seconds": 20, "follows": 20}
    visits = {**{f"p{n}": {"day7": 10, "total": 50} for n in range(10)}, "p20": {"day7": 13, "total": 13}}
    expected = {"stop": 20, "finish": 1.0, "useful": 20, "share": 20, "site": 13, "subscribe": 20}
    assert set(expected) == set(r.GOALS)
    for goal, value in expected.items():
        result = judge(post(20, goal=goal, figures=better), HISTORY, visits)
        assert (result["code"], result["value"]) == ("success", value), goal


def test_the_norm_is_the_median_of_the_last_ten_earlier_comparable_posts():
    old = [post(0, saves=500), post(1, saves=500)]
    recent = [post(n, saves=n) for n in range(2, 12)]                     # median 6.5
    noise = [post(12, saves=900, paid=True), post(13, saves=900, special=True), post(14, saves=900, kind="carousel"),
             post(15, saves=900, platform="facebook"), post(16, saves=900, status="planned"),
             post(17, saves=900, reach=299), post(18, saves=None), post(30, saves=900)]  # the last is later than the subject
    result = judge(post(20, saves=6.5), [*old, *recent, *noise])
    assert (result["norm"], result["compared"], result["code"]) == (6.5, 10, "usual")


@pytest.mark.parametrize("subject, others, now, reason", [
    (post(20), HISTORY, datetime(2027, 2, 19, 18, 59, tzinfo=timezone.utc), "day7"),   # 19 Feb 23:59 in Tashkent
    (post(20, reach=299), HISTORY, NOW, "reach"),
    (post(20), HISTORY[:4], NOW, "few_posts"),
    (post(8), HISTORY[:8], datetime(2027, 1, 31, 18, tzinfo=timezone.utc), "first_weeks"),
    (post(20, saves=4), [post(n, saves=3) for n in range(6)], NOW, "few_actions"),     # 18 saves in the whole group
    (post(20, goal="subscribe"), [post(n, figures={"follows": 0}) for n in range(6)], NOW, "zero_norm"),
])
def test_thin_data_gives_no_verdict(subject, others, now, reason):
    result = judge(subject, others, now=now)
    assert (result["code"], result["reason"]) == ("early", reason)


def test_the_verdict_opens_on_the_seventh_tashkent_day():
    assert judge(post(20), HISTORY, now=datetime(2027, 2, 19, 19, tzinfo=timezone.utc))["code"] == "usual"   # 20 Feb 00:00


def test_missing_is_not_zero():
    assert judge(post(20, saves=0), HISTORY)["code"] == "weak"
    for subject in (post(20, saves=None), post(20, figures={"reach": None}), post(20) | {"figures": {}},
                    post(20, goal="finish", length=None), post(20, goal=None)):
        result = judge(subject, HISTORY)
        assert (result["code"], result["value"]) == ("no_data", None)
    assert judge(post(20, goal="site"), HISTORY, None)["code"] == "no_data"
    nobody = {f"p{n}": {"day7": 10, "total": 10} for n in range(10)} | {"p20": {"day7": 0, "total": 0}}
    assert judge(post(20, goal="site"), HISTORY, nobody)["code"] == "weak"


def test_promoted_special_and_unpublished_posts_are_not_judged():
    assert judge(post(20, paid=True), HISTORY)["code"] == "excluded"
    assert judge(post(20, special=True), HISTORY)["code"] == "excluded"
    assert judge(post(20, status="planned"), HISTORY) is None
