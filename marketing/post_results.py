"""Was a post better than our usual one? Pure rules from the SMM brief.

The norm is the median of our own last ten comparable posts, never an outside
average. Every gap in the data ends in "early" or "no_data", not in a verdict.
"""
from datetime import date, timedelta
from statistics import median

from .permissions import TASHKENT

DAYS = ("1", "3", "7", "28")
VERDICT_DAY = 7
NORM_POSTS = 10
MIN_POSTS = 5          # our assumption: the brief names no minimum for the norm itself
MIN_REACH = 300
MIN_ACTIONS = 20       # saves or shares in the whole group compared
WARMUP = timedelta(weeks=4)
EDGE = 0.30

# goal -> (how its figure is read, whether less is better)
GOALS = {"stop": ("skip_rate", True), "finish": ("watch_share", False), "useful": ("saves", False),
         "share": ("shares", False), "site": ("visits", False), "subscribe": ("follows", False)}

# Telegram reports no saves, early exits or watch time.
TELEGRAM_GOALS = {"share", "site", "subscribe"}


def today(now):
    return now.astimezone(TASHKENT).date()


def due(post, day, now):
    """Has ``day`` full days passed since the post's date?"""
    return today(now) >= date.fromisoformat(post["date"]) + timedelta(days=int(day))


def measure(post, goal, visits):
    """The day-7 figure ``goal`` is judged by; None when any part of it is missing."""
    figures = post["figures"].get(str(VERDICT_DAY)) or {}
    reach = figures.get("reach")
    if reach is None or goal not in GOALS:
        return None
    name = GOALS[goal][0]
    if name == "visits":
        seen = (visits or {}).get(post["id"])
        return seen["day7"] if seen else None
    if name == "watch_share":
        watched = figures.get("watch_seconds")
        return watched / post["length"] if watched is not None and post.get("length") else None
    value = figures.get(name)
    if name in {"saves", "shares"}:
        return value * 1000 / reach if value is not None and reach else None
    return value


def _order(post):
    return post["date"], post.get("time") or "", post["id"]


def _comparable(post, other, goal, visits, now):
    return (other["id"] != post["id"] and other["platform"] == post["platform"] and other["kind"] == post["kind"]
            and other["status"] == "published" and not other["paid"] and not other["special"]
            and _order(other) < _order(post) and due(other, VERDICT_DAY, now)
            and measure(other, goal, visits) is not None
            and other["figures"][str(VERDICT_DAY)]["reach"] >= MIN_REACH)


def verdict(post, posts, visits, now):
    """None before publication, else code, reason, value, norm and how many were compared."""
    if post["status"] != "published":
        return None
    result = {"code": "early", "reason": "", "value": None, "norm": None, "compared": 0}
    if post["paid"] or post["special"]:
        return {**result, "code": "excluded", "reason": "paid" if post["paid"] else "special"}
    if not due(post, VERDICT_DAY, now):
        return {**result, "reason": "day7"}
    goal = post.get("goal")
    value = result["value"] = measure(post, goal, visits)
    if value is None:
        return {**result, "code": "no_data", "reason": "figure" if goal else "goal"}
    if post["figures"][str(VERDICT_DAY)]["reach"] < MIN_REACH:
        return {**result, "reason": "reach"}
    first = min(date.fromisoformat(p["date"]) for p in posts
                if p["status"] == "published" and p["platform"] == post["platform"])
    if today(now) < first + WARMUP:
        return {**result, "reason": "first_weeks"}
    peers = sorted((p for p in posts if _comparable(post, p, goal, visits, now)), key=_order)[-NORM_POSTS:]
    result["compared"] = len(peers)
    if len(peers) < MIN_POSTS:
        return {**result, "reason": "few_posts"}
    name, less_is_better = GOALS[goal]
    norm = result["norm"] = median(measure(p, goal, visits) for p in peers)
    if name in {"saves", "shares"} and sum(p["figures"][str(VERDICT_DAY)][name] for p in peers) < MIN_ACTIONS:
        return {**result, "reason": "few_actions"}
    if not norm:
        return {**result, "reason": "zero_norm"}
    change = round(value / norm - 1, 9)
    better = -change if less_is_better else change
    return {**result, "code": "success" if better >= EDGE else "weak" if better <= -EDGE else "usual"}
