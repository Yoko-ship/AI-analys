"""Today's deals per security during the session, from uzse.uz's own trade feed.

The board's average and largest deal need every single execution. A busy day is
~8 600 of them — about 172 pages of 50 — so walking the feed on every two-minute
run is not possible at 25 requests a minute. The day's trades are therefore kept
in one file in the data directory, and a run reads only what it does not hold:

  * from page 1 down to the first trade already held — normally one page;
  * then, while the start of the session has not been reached (the first run of
    a day, or of a deploy in the middle of one), on from the depth held, at most
    ``MAX_PAGES`` a run.

The feed lists the newest first, so what is held is always one unbroken block
from the newest trade down. A read that ends before it meets that block would
leave a hole nobody can see: an unreadable page drops the new part, and a run out
of pages drops the older one.

What it costs: over ~180 runs a busy day brings about 48 new trades each, so
expect 1-3 pages a run beside the ticker strip's one request. Catching up on a
whole busy session takes about five runs, with nothing published until the start
is reached. Deleting the file costs only that catch-up. The log states the pages
read and the feed's delay (``uzse deals: … min old``).

The feed can be late: on 07.08.2026 trades appeared up to five hours after they
matched (DEPLOY.md). ``as_of`` is therefore the newest execution in the feed, not
the clock, and openinfo's hourly read (collectors/financials/trading.py) stays
beside this one: the store keeps whichever knows the later trades. A security
whose trade numbers have a hole is left to that read as well.

The same kept trades are the chart's minute bars, at no further request. What the
site has acknowledged is remembered per security (``uzse-session-minutes.json``)
and sent again from that minute on, inclusive: it may have been still in progress.
"""
from __future__ import annotations

import json
import logging
import math
import os
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import trade_stats as ts
import uzse_access
from collectors.openinfo import market_fallback as archive_market

log = logging.getLogger(__name__)

TASHKENT = timezone(timedelta(hours=5))
SOURCE = "uzse.uz"
PAGE_SIZE = 50
# One run's share of the queue: 40 pages take 96 s at 25 a minute. The clock
# bounds a feed that answers slowly, well inside the worker's five minutes.
MAX_PAGES = 40
MAX_SECONDS = 100.0
_FIELDS = ("id", "header", "trade_date", "trade_number", "issue_code", "market_id", "board_id",
           "trade_price", "trade_quantity", "trading_value")
_clock = time.monotonic


def _session():
    return ts._feed_session()


def _state_path() -> Path:
    return uzse_access._state_dir() / "uzse-session-deals.json"


def _sent_path() -> Path:
    return _state_path().with_name("uzse-session-minutes.json")


def _write(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    try:
        tmp.write_text(json.dumps(state, separators=(",", ":")), encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def _load(day: str) -> tuple[dict[int, dict], bool]:
    """(the day's trades by id, whether they reach the start of the session)."""
    try:
        state = json.loads(_state_path().read_text(encoding="utf-8"))
        if state["day"] == day:
            return {trade["id"]: trade for trade in state["trades"]}, state["complete"] is True
    except FileNotFoundError:
        pass
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log.warning("uzse deals: the kept trades are unreadable, starting the day again: %s", exc)
    return {}, False


def _save(day: str, trades: dict[int, dict], complete: bool) -> None:
    _write(_state_path(), {"day": day, "complete": complete, "trades": list(trades.values())})


def _read_page(session, day: str, page: int) -> tuple[dict[int, dict], bool]:
    """One page of the day's trades by id, and whether the session starts on it."""
    stated = f"{day[6:]}.{day[4:6]}.{day[:4]}"
    response = session.get(
        ts.UZSE_TRADE_URL, timeout=30,
        headers={"User-Agent": ts._UA, "Accept": "application/json", "X-Requested-With": "XMLHttpRequest"},
        params={"mkt_id": "ALL", "begin": stated, "end": stated, "page": page})
    response.raise_for_status()
    payload = response.json()
    rows = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        raise ValueError("the trade feed returned no execution list")
    if not rows:
        return {}, True
    # A missing page count must not pass for the last page: the day would look
    # whole with only its newest trades.
    pages = int((payload.get("meta") or {})["total_pages"])
    trades = {row["id"]: {key: row.get(key) for key in _FIELDS} for row in rows if str(row["trade_date"]) == day}
    return trades, page >= pages or len(trades) < len({row["id"] for row in rows})


class _Walk:
    """One run's pages: how many it may still read, and what stopped it."""

    def __init__(self, session, day: str):
        self.session, self.day = session, day
        self.pages, self.failed = 0, False
        self.until = _clock() + MAX_SECONDS

    def read(self, page: int) -> tuple[dict[int, dict], bool] | None:
        if self.pages >= MAX_PAGES or _clock() >= self.until:
            return None
        self.pages += 1
        try:
            return _read_page(self.session, self.day, page)
        except Exception as exc:  # noqa: BLE001 — an error page is often HTML with status 200
            log.warning("uzse deals: page %d unreadable, left for the next run: %s", page, exc)
            self.failed = True
            return None


def _update(session, day: str) -> tuple[dict[int, dict], bool, _Walk]:
    """Bring the kept trades up to date. The block kept never has a hole."""
    held, complete = _load(day)
    walk = _Walk(session, day)
    fresh: dict[int, dict] = {}
    page, started, met = 1, False, False
    while not (started or met):
        answer = walk.read(page)
        if answer is None:
            break
        rows, started = answer
        met = not held.keys().isdisjoint(rows)
        fresh.update(rows)
        page += 1
    if met:
        held, complete = {**held, **fresh}, complete or started
    elif started and held and not fresh:
        log.warning("uzse deals: the feed is empty although %d trades are held, left for the next run", len(held))
        walk.failed = True
    elif started:
        held, complete = fresh, True
    elif fresh and not (held and walk.failed):
        # Out of pages before the older block: only the new one is known whole.
        held, complete = fresh, False
    while held and not (complete or walk.failed):
        # New trades push the rest down, never up: the next unknown trade is on
        # this page or a later one, and unless the held ones end exactly at a
        # page's edge the page repeats the last of them.
        answer = walk.read(len(held) // PAGE_SIZE + 1)
        if answer is None:
            break
        rows, started = answer
        if len(held) % PAGE_SIZE and held.keys().isdisjoint(rows):
            log.warning("uzse deals: the feed no longer matches the kept trades, starting the day again")
            held = {}
            break
        if not started and rows.keys() <= held.keys():
            # A page's worth of new trades arrived meanwhile and pushed held ones
            # here. The next run takes those from the top and gets past it.
            break
        held.update(rows)
        complete = started
    _save(day, held, complete)
    return held, complete, walk


def _unbroken(numbers: list[int]) -> bool:
    return len(set(numbers)) == len(numbers) == max(numbers) - min(numbers) + 1


def _whole(trades: list[dict]) -> bool:
    """Whether a security's trades have no hole and every figure is usable.

    A security's trades are numbered in a row. Whether its boards share that
    numbering is not documented, so either reading is accepted.
    """
    boards: dict[tuple, list[int]] = defaultdict(list)
    for trade in trades:
        figures = [ts._f(trade[key]) for key in ("trade_price", "trade_quantity", "trading_value")]
        if not trade["market_id"] or not trade["board_id"] or type(trade["trade_number"]) is not int \
                or not all(math.isfinite(value) and value > 0 for value in figures):
            return False
        boards[trade["market_id"], trade["board_id"]].append(trade["trade_number"])
    return _unbroken([n for numbers in boards.values() for n in numbers]) or all(map(_unbroken, boards.values()))


def _newest_moment(trades, now: datetime) -> datetime | None:
    moments = [moment[2][0] for moment in map(ts.trade_moment, trades) if moment]
    if not moments:
        return None
    # A feed clock running ahead would outrank every later read of either source.
    return min(datetime.strptime(max(moments), "%Y%m%d%H%M%S").replace(tzinfo=TASHKENT), now)


def _sent_minutes(day: str) -> dict[str, int]:
    """The last minute of each security the site has acknowledged that day."""
    try:
        state = json.loads(_sent_path().read_text(encoding="utf-8"))
        if state["day"] == day:
            return {str(isin): int(minute) for isin, minute in state["sent"].items()}
    except FileNotFoundError:
        pass
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as exc:
        log.warning("uzse deals: the record of sent minutes is unreadable, sending the day again: %s", exc)
    return {}


def unsent_minutes(bars: list[dict]) -> list[dict]:
    """The bars of one day the site may not hold yet.

    Kept per security: one withheld for a hole in its trades has older minutes
    to send once it is whole.
    """
    if not bars:
        return []
    sent = _sent_minutes(bars[0]["date"])
    return [bar for bar in bars if bar["minute"] >= sent.get(bar["isin"], 0)]


def minutes_landed(bars: list[dict]) -> None:
    """Record that the site took these bars, listed oldest first per security."""
    day = bars[0]["date"]
    _write(_sent_path(), {"day": day, "sent": {**_sent_minutes(day),
                                               **{bar["isin"]: bar["minute"] for bar in bars}}})


def read_session(now: datetime, session: Any = None) -> dict[str, list[dict]]:
    """Today's session as far as uzse.uz has published it: each security's
    ``deals`` and, from the same trades, its one-minute bars (``minutes``).

    Empty when that is not known in full: the start of the session is not
    reached yet, or the feed could not be read on this run.
    """
    now = now.astimezone(TASHKENT)
    trades, complete, walk = _update(session or _session(), now.strftime("%Y%m%d"))
    as_of = _newest_moment(trades.values(), now)
    log.info("uzse deals: %d pages read, %d trades held%s%s", walk.pages, len(trades),
             "" if complete else ", the start of the session not reached yet",
             f", the newest is {(now - as_of).total_seconds() / 60:.0f} min old" if as_of else "")
    if walk.failed or not complete or as_of is None:
        return {"deals": [], "minutes": []}
    grouped: dict[str, list[dict]] = defaultdict(list)
    for trade in trades.values():
        grouped[str(trade["issue_code"] or "").upper()].append(trade)
    deals, whole, broken = [], [], []
    for isin, rows in sorted(grouped.items()):
        if not isin or not _whole(rows):
            broken.append(isin or "?")
            continue
        whole += rows
        deal = archive_market._session_deal(
            isin, [row for row in rows if row["market_id"] in ts.BOARD_MARKETS], as_of, SOURCE)
        if deal:
            deals.append(deal)
    if broken:
        log.warning("uzse deals: %d securities left to openinfo, their trades are not whole: %s",
                    len(broken), ", ".join(broken))
    return {"deals": deals, "minutes": ts.minute_bars(whole)}
