"""Per-trade market statistics from UZSE (uzse.uz/trade_results).

The exchange exposes individual executions (not just daily aggregates), which
lets us compute, per security for the latest trading day: total turnover (sums),
total quantity, average trade price (simple mean of trade prices), and the
single largest trade with its share of the day's total. The feed is a recent-
first, 50-per-page rolling list, so we paginate until we pass the latest day.
"""
from __future__ import annotations

import logging
import re
import time
from datetime import datetime, timedelta, timezone
from collections import defaultdict
from typing import Any, Callable

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
import uzse_access  # noqa: F401 — refuses uzse.uz unless UZSE_ENABLED=1 (see the module)

logger = logging.getLogger(__name__)

UZSE_TRADE_URL = "https://uzse.uz/trade_results/"
_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
       "(KHTML, like Gecko) Chrome/125.0 Safari/537.36")


def _feed_session() -> requests.Session:
    """Retry the feed rather than end the session on one bad page."""
    s = requests.Session()
    retry = Retry(total=3, connect=3, read=3, backoff_factor=1.5,
                  status_forcelist=(429, 500, 502, 503, 504),
                  allowed_methods=("GET", "HEAD"), respect_retry_after_header=True)
    adapter = HTTPAdapter(max_retries=retry, pool_connections=4, pool_maxsize=8)
    s.mount("https://", adapter)
    s.mount("http://", adapter)
    return s

# Fields carrying the per-trade numbers, and a stable id used to dedupe.
_KEYS = ("total_value", "total_qty", "trade_count", "avg_price",
         "largest_qty", "largest_value", "largest_pct_value", "largest_pct_qty")

# The exchange's own execution classification, measured over the full sessions
# of 12–14.08.2026: every auction execution — stock and bond alike — carries
# board_id "G1"; a negotiated (пакетная) deal carries "T1", and the exchange's
# OWN daily bulletin excludes it. HMKB 14.08 is the proof: 878 G1 executions
# sum to exactly the bulletin's 839 168 papers / 82,9 млн, while the lone T1
# execution moved 2,2 млрд papers at 55,00 — a −44% discount that belongs to
# no session's OHLC. Folding it in made the card contradict itself three ways:
# a day's turnover 2,2× the year's, an average price outside the day's range,
# and a stored low (55,0) the exchange never printed.
#
# "NC" is the third board, measured 2026-10-10: ORFI 24.08 (four executions,
# 883,8 млрд) and INFB 28.08 (four, 146,1 млрд), each at exactly the nominal and
# with the SAME member (00443) on both sides — a placement or transfer booked
# through the exchange, not a trade that stood in the order book. The exchange's
# own daily history leaves both days at zero quantity (ORFI's close stays
# 573,95), and folding them in put both banks at the top of «Топ ликвидности».
# Kept out of the session exactly like a negotiated deal.
NEGO_BOARD_IDS = {"T1", "NC"}


def _f(v: Any) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def _is_block(trade: dict) -> bool:
    return str(trade.get("board_id") or "") in NEGO_BOARD_IDS


# The rolling feed's records carry no trade_datetime FIELD, but every record's
# `header` — the exchange's fixed-width protocol line — embeds the execution's
# moment as {YYYYMMDD}{HHMMSS} (the HTML view renders exactly that stamp as its
# «Время» column). Matched anywhere in the header and validated against the
# record's own trade_date, so a member number that happens to read like a date
# cannot stamp a trade.
# Look ahead at every position: a protocol number can start with "20" and
# overlap the real timestamp. A consuming match silently skipped valid trades.
_HEADER_MOMENT_RE = re.compile(r"(?=(20\d{6})(\d{2})(\d{2})(\d{2}))")


def trade_moment(trade: dict) -> tuple[str, int, tuple] | None:
    """Execution moment from the exchange header or OpenInfo's explicit date."""
    day = str(trade.get("trade_date") or "")
    if trade.get("trade_datetime"):
        try:
            stamp = datetime.fromisoformat(str(trade["trade_datetime"]))
            if stamp.tzinfo is not None:
                stamp = stamp.astimezone(timezone(timedelta(hours=5)))
            if stamp.strftime("%Y%m%d") == day:
                return day, stamp.hour, (stamp.strftime("%Y%m%d%H%M%S%f"),
                                         _f(trade.get("trade_number")), _f(trade.get("id")))
        except ValueError:
            pass
        return None
    for m in _HEADER_MOMENT_RE.finditer(str(trade.get("header") or "")):
        if m.group(1) == day and int(m.group(2)) <= 23 \
                and int(m.group(3)) <= 59 and int(m.group(4)) <= 59:
            return day, int(m.group(2)), ("".join(m.groups()), _f(trade.get("trade_number")),
                                          _f(trade.get("id")))
    return None


# The board's markets. REPO deals (``RPO``) are financing, not board trades.
BOARD_MARKETS = ("STK", "BND")


def bucket_start(moment: tuple[str, int, tuple], minutes: int) -> int:
    """The minute of the day a ``trade_moment``'s bucket starts on, by the clock."""
    stamp = moment[2][0]  # YYYYMMDDHHMMSS…, validated by trade_moment
    return (int(stamp[8:10]) * 60 + int(stamp[10:12])) // minutes * minutes


def rolled_bars(trades: list[dict], minutes: int) -> list[dict[str, Any]]:
    """Executions rolled up to OHLC bars of ``minutes`` per security, oldest first.

    This is what the 1Д/1Н chart and the minute intervals draw. Same
    eligibility as the day statistics below: negotiated (T1) deals are
    excluded — a block at a bilaterally agreed price never stood in the order
    book, and one of them prints an hour's high or low the session never saw
    (HMKB 14.08: a lone T1 at 55,00 under a 98-сум session). So is a deal on a
    named market off the board. An execution whose header carries no readable
    moment is skipped and counted, never guessed; a bucket without executions
    has no bar.
    """
    bars: dict[tuple[str, str, int], dict[str, Any]] = {}
    unstamped = 0
    for x in trades:
        if _is_block(x) or str(x.get("market_id") or "STK") not in BOARD_MARKETS:
            continue
        price = _f(x.get("trade_price"))
        isin = str(x.get("issue_code") or "").upper()
        if price <= 0 or not isin:
            continue
        moment = trade_moment(x)
        if moment is None:
            unstamped += 1
            continue
        day, _, stamp = moment
        key = (isin, day, bucket_start(moment, minutes))
        b = bars.get(key)
        if b is None:
            bars[key] = b = {
                "isin": isin, "date": day, "minute": key[2],
                "open": price, "high": price, "low": price, "close": price,
                "quantity": 0.0, "turnover": 0.0, "trades": 0, "_first": stamp, "_last": stamp,
            }
        # The feed lists newest first and pages interleave — order by the stamp,
        # never by input position (the same rule _aggregate's close follows).
        if stamp < b["_first"]:
            b["_first"], b["open"] = stamp, price
        if stamp >= b["_last"]:
            b["_last"], b["close"] = stamp, price
        b["high"] = max(b["high"], price)
        b["low"] = min(b["low"], price)
        b["quantity"] += _f(x.get("trade_quantity"))
        b["turnover"] += _f(x.get("trading_value"))
        b["trades"] += 1
    if unstamped:
        logger.warning("%d-minute bars: %d executions carried no readable moment "
                       "in their header — dropped, not guessed", minutes, unstamped)
    out = []
    for key in sorted(bars):
        b = dict(bars[key])
        del b["_first"], b["_last"]
        out.append(b)
    return out


def as_hourly(bars: list[dict]) -> list[dict[str, Any]]:
    """60-minute bars as catalog_intraday_history keys them: by hour."""
    return [{"hour": b["minute"] // 60, **{k: v for k, v in b.items() if k != "minute"}} for b in bars]


def hourly_bars(trades: list[dict]) -> list[dict[str, Any]]:
    """Hourly bars (catalog_intraday_history); see :func:`rolled_bars`."""
    return as_hourly(rolled_bars(trades, 60))


def minute_bars(trades: list[dict]) -> list[dict[str, Any]]:
    """One-minute bars (catalog_minute_history); see :func:`rolled_bars`."""
    return rolled_bars(trades, 1)


def fetch_day_trades(day: str, session: requests.Session | None = None,
                     max_pages: int = 400,
                     expired: Callable[[], bool] = lambda: False) -> list[dict] | None:
    """Every execution of ONE past session, from the feed's date-filtered view.

    uzse.uz/trade_results honours begin/end months back (measured: a February
    day answers in August) — the rolling two-day window is only what the
    UNFILTERED view shows. This is the intraday backfill's source.

    Returns None unless the day was read whole: a partially walked day would
    upsert bars with understated volumes over correct ones, which is worse than
    leaving the day for the next run. Not whole is a page that could not be
    read, one that does not say how many there are, an empty one among several,
    a trade of another day (the date filter was not honoured), the page
    limit, and ``expired()`` turning true between two pages.
    """
    day = str(day).replace("-", "")
    if len(day) != 8 or not day.isdigit():
        return None
    stated = f"{day[6:]}.{day[4:6]}.{day[:4]}"  # the view speaks DD.MM.YYYY
    s = session or _feed_session()
    headers = {"User-Agent": _UA, "Accept": "application/json",
               "X-Requested-With": "XMLHttpRequest"}
    trades: dict[Any, dict] = {}

    def abandoned(page: int, why: str) -> None:
        logger.error("day trades %s: page %d %s — day abandoned", day, page, why)

    for page in range(1, max_pages + 1):
        if expired():
            return abandoned(page, "not read, out of time")
        rows = pages = None
        # The feed rate-limits with non-JSON bodies that _feed_session's
        # HTTP-status retries never see — so decode failures retry here.
        for attempt in range(3):
            try:
                resp = s.get(UZSE_TRADE_URL, headers=headers, timeout=30,
                             params={"mkt_id": "ALL", "begin": stated,
                                     "end": stated, "page": page})
                payload = resp.json()
                pages = int(payload["meta"]["total_pages"])
                rows = {x["id"]: x for x in payload["results"]}
                break
            except Exception:  # noqa: BLE001 — one bad page must not end the day
                time.sleep(3 * (attempt + 1))
        if rows is None:
            return abandoned(page, "unreadable")
        if any(str(x.get("trade_date")) != day for x in rows.values()):
            return abandoned(page, "holds another day's trades")
        if not rows and max(page, pages) > 1:
            return abandoned(page, "is empty, though the day has several")
        trades.update(rows)
        if page >= pages:
            return list(trades.values())
        time.sleep(0.2)
    return abandoned(max_pages, "is the page limit")


def _aggregate(isin: str, lst: list[dict], trade_date: str) -> dict[str, Any]:
    """Per-security day statistics from that day's individual executions.

    The session numbers — totals, OHLC, averages, the largest trade — are
    computed from PRICE-ELIGIBLE executions only, which is the set the
    exchange's own bulletin aggregates. Negotiated deals are recorded beside
    them in ``block_*``: real money that changed hands that day, but at a
    bilaterally agreed price that never stood in the order book, so it may not
    move a candle, a turnover column or a "top liquidity" panel.

    openinfo's archive marks every execution with ``board_id``; whether the
    UZSE rolling feed carries the field too is unverified (the feed is empty
    on weekends) — the loud warning below is what answers that question from
    the first weekday run's log.
    """
    eligible = [x for x in lst if not _is_block(x)]
    blocks = [x for x in lst if _is_block(x)]
    unmarked = sum(1 for x in lst if "board_id" not in x)
    if unmarked:
        logger.warning(
            "%s %s: %d of %d executions carry no board_id — negotiated deals "
            "cannot be told apart and are counted into the session",
            isin, trade_date, unmarked, len(lst))

    total_value = sum(_f(x.get("trading_value")) for x in eligible)
    total_qty = sum(_f(x.get("trade_quantity")) for x in eligible)
    prices = [_f(x.get("trade_price")) for x in eligible if _f(x.get("trade_price")) > 0]
    big = max(eligible, key=lambda x: _f(x.get("trading_value")), default=None)
    bv = _f(big.get("trading_value")) if big else None
    bq = _f(big.get("trade_quantity")) if big else None
    # Session OHLC from the executions in time order — the exchange's official
    # closing price is the day's LAST trade, which the averages can't stand in
    # for (the daily bulletin's change is computed close-to-close). openinfo's
    # archive records carry trade_datetime; the UZSE rolling feed does NOT —
    # there the monotonically increasing id/trade_number is the time order
    # (the feed itself lists newest first, so input order must not be trusted).
    timed = sorted((x for x in eligible if _f(x.get("trade_price")) > 0),
                   key=lambda x: (str(x.get("trade_datetime") or ""),
                                  _f(x.get("trade_number")), _f(x.get("id"))))
    open_p = _f(timed[0].get("trade_price")) if timed else None
    close_p = _f(timed[-1].get("trade_price")) if timed else None
    return {
        "open_price": open_p,
        "close_price": close_p,
        "high_price": max(prices) if prices else None,
        "low_price": min(prices) if prices else None,
        "isin": isin,
        # Which board the security trades on (STK / BND). Carried so the quote
        # pass can ask uzse.uz for the right view without a second lookup.
        "market": next((str(x.get("market_id")) for x in lst if x.get("market_id")), None),
        "trade_date": trade_date,
        "total_value": round(total_value, 2),
        "total_qty": total_qty,
        "trade_count": len(eligible),
        "avg_price": round(sum(prices) / len(prices), 2) if prices else None,
        "vwap": round(total_value / total_qty, 2) if total_qty else None,
        "largest_qty": bq,
        "largest_value": round(bv, 2) if bv is not None else None,
        "largest_pct_value": round(bv / total_value * 100, 2) if (bv is not None and total_value) else None,
        "largest_pct_qty": round(bq / total_qty * 100, 2) if (bq is not None and total_qty) else None,
        # The negotiated deals of the day, apart from the session — the flag
        # a bar carries; the deals themselves keep their own numbers.
        "block_count": len(blocks),
        "block_qty": sum(_f(x.get("trade_quantity")) for x in blocks) or None,
        "block_value": round(sum(_f(x.get("trading_value")) for x in blocks), 2) or None,
    }


def archive_executions(isin: str, start: str, end: str,
                       session: Any = None, page_size: int = 1000) -> list[dict]:
    """Every execution of ONE security between two dates, from openinfo's archive.

    ``/iuzse/trade-results/`` filtered by ISIN answers for any past date, in
    pages of up to a thousand — a year of even the busiest line is four requests.
    The exchange's OWN feed can be date-filtered too, but only across the whole
    market: a single past session is 217 pages of fifty records there, ~18
    minutes, which is a year of walking for a year of history. This is the same
    execution record, per security, and it is the only one that carries
    ``board_id`` for certain — which is what keeps negotiated deals out.

    Identical (datetime, price, quantity) records are kept: see
    :func:`without_archive_surplus`.
    """
    from collectors.openinfo.transport import _json_get, _make_session

    client = session or _make_session()
    rows: list[dict] = []
    advertised: int | None = None
    page = 1
    while True:
        try:
            payload = _json_get(client, "/iuzse/trade-results/",
                                {"isu_cd": isin, "start_date": start, "end_date": end,
                                 "page_size": page_size, "page": page})
        except Exception:  # noqa: BLE001 — a page that will not read ends the walk
            logger.exception("archive executions %s page %d unreadable", isin, page)
            break
        if not isinstance(payload, dict):
            break
        advertised = _advertised_count(payload, advertised)
        rows.extend(payload.get("results") or [])
        if not payload.get("has_next"):
            break
        page += 1
    return without_archive_surplus(rows, advertised, label=f"{isin} {start}..{end}")


def _advertised_count(payload: dict, known: int | None) -> int | None:
    try:
        count = int(payload.get("count"))
    except (TypeError, ValueError):
        return known
    return count if known is None else max(known, count)


def without_archive_surplus(rows: list[dict], advertised: int | None,
                            label: str = "") -> list[dict]:
    """The archive's executions, less only the rows it served beyond its own count.

    openinfo's trade archive carries no execution id, and one order that sweeps
    several resting orders at one price prints several records identical in
    every visible field — each of them a real fill. Folding identical
    (datetime, price, quantity) records as duplicates dropped those fills: ORFI's
    27.07.2021 session is two fills of 46 172 373 shares that the exchange's
    conclusion counts as 92 344 746, and over a sample of 95 sessions the archive
    held 194 such records while its unfolded sum matched the official turnover in
    88. The rebuilt sessions came out short in a quarter of the year's sessions.

    The archive does occasionally list one record twice (09.10.2026: count 7 334,
    rows 7 335, one BECMP execution repeated), and its own ``count`` is what
    says so. Only that surplus is removed — later repeats of an identical record,
    never more of them than the count is over by.
    """
    out = list(rows or [])
    if advertised is None or len(out) <= advertised:
        return out
    surplus = len(out) - advertised
    seen: set = set()
    kept: list[dict] = []
    for x in out:
        key = (x.get("trade_datetime"), x.get("trade_price"), x.get("trade_quantity"))
        if key in seen and surplus > 0:
            surplus -= 1
            continue
        seen.add(key)
        kept.append(x)
    if surplus:
        logger.warning("archive executions %s: %d record(s) beyond the archive's count "
                       "and no repeated record to account for them", label, surplus)
    return kept


def aggregate_by_day(isin: str, trades: list[dict]) -> list[dict[str, Any]]:
    """One security's executions rolled up into per-SESSION statistics.

    The same ``_aggregate`` the live pass runs, once per day the security traded
    — so a session banked from the archive and one banked this evening are the
    same numbers computed the same way, negotiated deals excluded from both.
    """
    by: dict[str, list[dict]] = defaultdict(list)
    for x in trades or []:
        stamp = str(x.get("trade_datetime") or x.get("trade_date") or "")
        day = stamp[:10].replace("-", "")
        if len(day) == 8 and day.isdigit():
            by[day].append(x)
    return [_aggregate(isin, lst, day) for day, lst in sorted(by.items())]


def backfill_last_day_stats(targets: list[tuple[str, str]]) -> list[dict[str, Any]]:
    """Day statistics for securities that did NOT trade today: their last
    trading day's executions from openinfo's ``/iuzse/trade-results/`` (the
    UZSE rolling feed retains only the current day, but openinfo serves the
    same execution records for any past date, filtered by ISIN).

    ``targets``: [(isin, last_trade_date)] with the date as YYYY-MM-DD or
    YYYYMMDD. Identical records are separate fills unless the archive served
    more than its count — see :func:`without_archive_surplus`.
    """
    from collectors.openinfo.transport import _json_get, _make_session
    session = _make_session()
    out: list[dict[str, Any]] = []
    for isin, day in targets:
        d = str(day or "").replace("-", "")
        if len(d) != 8 or not d.isdigit():
            continue
        iso = f"{d[:4]}-{d[4:6]}-{d[6:]}"
        rows: list[dict] = []
        advertised: int | None = None
        page = 1
        while True:
            try:
                payload = _json_get(session, "/iuzse/trade-results/",
                                    {"isu_cd": isin, "start_date": iso,
                                     "end_date": iso, "page_size": 200, "page": page})
            except Exception:  # noqa: BLE001
                payload = None
            results = (payload.get("results") or []) if isinstance(payload, dict) else []
            if isinstance(payload, dict):
                advertised = _advertised_count(payload, advertised)
            rows.extend(results)
            if not (isinstance(payload, dict) and payload.get("has_next")):
                break
            page += 1
        lst = without_archive_surplus(rows, advertised, label=f"{isin} {iso}")
        if lst:
            out.append(_aggregate(isin, lst, d))
    return out


def fetch_trade_stats(max_pages: int = 400, session: requests.Session | None = None) -> dict[str, Any]:
    """Paginate the trade feed for the latest trading day and aggregate per ISIN.

    Returns ``{"trade_date": "YYYYMMDD", "count": n, "reachable": bool,
    "complete": bool, "stats": {isin: {...}}}``.

    ``reachable`` separates the two ways this comes back empty. The feed holds
    only yesterday and today (see DEPLOY.md), so a Monday-morning run reads a
    Saturday+Sunday window and the exchange correctly answers "nothing traded" —
    an empty session, not a fault. A feed that never answered is a fault. Only
    the first page has to land for the exchange to have spoken.

    ``complete`` says the pagination reached the end of the session rather than
    stopping on an error. A page that fails halfway used to end the walk and
    return what had been gathered so far, which is a *smaller* session — real
    ISINs, real executions, turnover short by however many pages were missed,
    and nothing anywhere saying so. Truncated totals are worse than none.
    """
    s = session or _feed_session()
    headers = {"User-Agent": _UA, "Accept": "application/json"}
    seen: set = set()
    trades: list[dict] = []
    latest_day: str | None = None
    reachable = complete = False

    for page in range(1, max_pages + 1):
        # A busy trading day has hundreds of pages.  UZSE can answer a burst
        # with an HTML throttle page *and still use HTTP 200*.  Retrying that
        # page (rather than abandoning the whole session) and pacing normal
        # requests keeps a complete intraday series possible on such days.
        res = None
        for attempt in range(1, 4):
            try:
                resp = s.get(UZSE_TRADE_URL, headers=headers,
                             params={"page": page}, timeout=30)
                payload = resp.json()
                if not isinstance(payload, dict):
                    raise ValueError("trade feed returned a non-object payload")
                records = payload.get("results")
                if not isinstance(records, list):
                    raise ValueError("trade feed returned no execution list")
                res = records
                reachable = True
                break
            except Exception:
                logger.warning("trade feed page %d attempt %d/3 failed",
                               page, attempt, exc_info=True)
                if attempt < 3:
                    time.sleep(2 * attempt)
        if res is None:
            break
        if not res:
            complete = True
            break
        if latest_day is None:
            latest_day = max(str(x.get("trade_date")) for x in res)
        reached_older = False
        added = 0
        for x in res:
            day = str(x.get("trade_date"))
            if day < latest_day:
                reached_older = True
                continue
            tid = x.get("id")
            if tid in seen:
                continue
            seen.add(tid)
            trades.append(x)
            added += 1
        if reached_older or added == 0:
            complete = True
            break
        # Do not burst hundreds of page requests at the exchange.  On the
        # busiest sessions this adds a few minutes, but avoids its silent HTML
        # rate limit and a five-minute retry of the entire session.
        time.sleep(0.5)

    by: dict[str, list] = defaultdict(list)
    for x in trades:
        if str(x.get("trade_date")) == latest_day:
            by[x.get("issue_code")].append(x)

    stats: dict[str, dict[str, Any]] = {}
    for isin, lst in by.items():
        if not isin:
            continue
        stats[isin] = _aggregate(isin, lst, latest_day)
    # The same walked executions, rolled up for the 1Д/1Н chart and the minute
    # intervals — the walk is already paid for, a second one would be the waste.
    walked = [x for lst in by.values() for x in lst] if complete else []
    return {"trade_date": latest_day, "count": len(stats),
            "reachable": reachable, "complete": complete, "stats": stats,
            "intraday": hourly_bars(walked), "minutes": minute_bars(walked)}


if __name__ == "__main__":
    import json
    data = fetch_trade_stats()
    print("trade_date:", data["trade_date"], "| securities:", data["count"])
    uz = data["stats"].get("UZ7003040001")
    if uz:
        print("UZMT:", json.dumps(uz, ensure_ascii=False))
