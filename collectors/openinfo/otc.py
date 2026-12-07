"""Off-listing («Вне листинга») sessions from openinfo's exchange mirror.

Two public feeds on ``new-api.openinfo.uz/api/v2`` describe the exchange's
off-listing market (``SMS``, board G1):

* ``iuzse/otc-stock-screener/?mkt_id=SMS`` — the day's figures per security
  (close, high, low, quantity, turnover, change). Its ``id`` is the id of the
  security's last trade of the day.
* ``iuzse/otc-trade-results/`` — every trade, by date window (``end_date`` is
  exclusive), back to at least 2022.

A day rebuilt from the trade feed reproduces the screener exactly (all 102
securities on 07.12.2026): close is the price of the HIGHEST-ID trade — several
trades share a second, so the latest ``trade_time`` does not decide it.

The trade feed's pages are not stable: rows that tie on the feed's ordering are
dropped at one page boundary and repeated at another, and a re-read at the same
page size drops the same rows (1781 of 1785 on 04.12.2026, twice). Reading the
day again at another page size moves the boundaries, and the union reaches the
stated count. A day whose unique trades never reach it is refused, not banked
short — a short day would print a wrong close and volume as if they were true.
"""
from __future__ import annotations

from collections.abc import Callable
from datetime import date, datetime, timedelta
import logging
from typing import Any

log = logging.getLogger(__name__)

MARKET = "SMS"
SCREENER_PATH = "/iuzse/otc-stock-screener/"
TRADES_PATH = "/iuzse/otc-trade-results/"
CARD_PATH = "/iuzse/conclusions/"
# The feed caps page_size at 100. Each further size shifts the page boundaries
# the unstable ordering loses rows at.
PAGE_SIZES = (100, 97, 89, 83, 79)
MAX_PAGES = 1000

Get = Callable[[str, dict[str, Any]], Any]


class IncompleteRead(RuntimeError):
    """The feed stated more records than could be read."""


def _pages(get: Get, path: str, params: dict[str, Any], page_size: int) -> tuple[int, list[dict]]:
    rows: list[dict] = []
    count = 0
    for page in range(1, MAX_PAGES + 1):
        body = get(path, {**params, "page": page, "page_size": page_size}) or {}
        count = int(body.get("count") or 0)
        rows.extend(r for r in body.get("results") or [] if isinstance(r, dict))
        if not body.get("has_next"):
            return count, rows
    raise IncompleteRead(f"{path}: more than {MAX_PAGES} pages")


def _complete(get: Get, path: str, params: dict[str, Any], key: str) -> list[dict]:
    seen: dict[Any, dict] = {}
    count = 0
    for size in PAGE_SIZES:
        count, rows = _pages(get, path, params, size)
        for row in rows:
            if row.get(key) is not None:
                seen[row[key]] = row
        if len(seen) >= count:
            return list(seen.values())
    raise IncompleteRead(f"{path} {params}: {len(seen)} of {count} records after {len(PAGE_SIZES)} reads")


def read_screener(get: Get, market: str = MARKET) -> list[dict]:
    """The screener's rows for ``market``, every page, complete or refused."""
    return _complete(get, SCREENER_PATH, {"mkt_id": market}, "stock")


def read_day_trades(get: Get, day: date) -> list[dict]:
    """Every OTC trade of ``day``, complete or refused."""
    window = {"start_date": day.isoformat(), "end_date": (day + timedelta(days=1)).isoformat()}
    return _complete(get, TRADES_PATH, window, "id")


def _trade_day(stamp: Any) -> str:
    text = str(stamp or "")[:10]
    try:
        return datetime.strptime(text, "%Y-%m-%d").strftime("%Y%m%d")
    except ValueError:
        return ""


def _num(value: Any) -> float | None:
    try:
        return None if value is None or value == "" else float(value)
    except (TypeError, ValueError):
        return None


def sessions_from_screener(raw: list[dict]) -> list[dict]:
    """The screener's rows as stored sessions (the exchange's own figures)."""
    rows = []
    for r in raw or []:
        isin = str(r.get("stock") or "").strip().upper()
        day = _trade_day(r.get("trade_time"))
        close = _num(r.get("price"))
        if not isin or not day or close is None:
            continue
        change = _num(r.get("change_amount"))
        rows.append({
            "isin": isin, "trade_date": day, "market": str(r.get("market") or MARKET),
            "name": (str(r.get("emitent") or "").strip() or None),
            "close_price": close, "high_price": _num(r.get("high")), "low_price": _num(r.get("low")),
            "quantity": _num(r.get("total_quantity")), "turnover": _num(r.get("volume")),
            "change_value": change, "change_percent": _num(r.get("change_percent")),
            "prev_close": None if change is None else close - change,
            "trade_count": None, "last_trade_id": r.get("id"),
            "last_trade_time": str(r.get("trade_time") or "") or None, "source": "screener",
        })
    return rows


def sessions_from_trades(trades: list[dict]) -> list[dict]:
    """Daily sessions rebuilt from individual trades (close = highest-id trade)."""
    by_key: dict[tuple[str, str], dict] = {}
    for t in sorted((t for t in trades or [] if t.get("id") is not None), key=lambda t: int(t["id"])):
        isin = str(t.get("stock") or "").strip().upper()
        day = _trade_day(t.get("trade_time"))
        price = _num(t.get("price"))
        if not isin or not day or price is None:
            continue
        row = by_key.get((isin, day))
        if row is None:
            row = by_key[(isin, day)] = {
                "isin": isin, "trade_date": day, "market": str(t.get("market") or MARKET),
                "name": (str(t.get("emitent") or "").strip() or None),
                "high_price": price, "low_price": price, "quantity": 0.0, "turnover": 0.0,
                "change_value": None, "change_percent": None, "trade_count": 0, "source": "trades",
            }
        row["close_price"] = price
        row["last_trade_id"] = int(t["id"])
        row["last_trade_time"] = str(t.get("trade_time") or "") or None
        row["high_price"] = max(row["high_price"], price)
        row["low_price"] = min(row["low_price"], price)
        row["quantity"] += _num(t.get("quantity")) or 0.0
        row["turnover"] += _num(t.get("volume")) or 0.0
        row["trade_count"] += 1
    return list(by_key.values())


def attach_tickers(get: Get, rows: list[dict], cache: Any | None = None) -> None:
    """Fill ``ticker`` from the exchange's security card, once per ISIN.

    Most OTC issuers are not in our catalogue, but the exchange's card still names
    a ticker for many of them. A card without one, or a failed read, leaves the
    row without a ticker — the board shows the ISIN instead.
    """
    found: dict[str, str | None] = {}
    for row in rows:
        isin = row["isin"]
        if isin not in found:
            ticker = cache.get(isin) if cache is not None else None
            if ticker is None:
                try:
                    body = get(CARD_PATH, {"isu_cd": isin}) or {}
                    ticker = str(body.get("ticker") or "").strip().upper()
                except Exception:  # noqa: BLE001 — a ticker is a label, not a figure
                    log.warning("OTC ticker lookup failed for %s", isin, exc_info=True)
                    ticker = None
                if ticker is not None and cache is not None:
                    cache.put(isin, ticker)
            found[isin] = ticker or None
        row["ticker"] = found[isin]


def collect(get: Get, *, today: date, days_back: int = 3, cache: Any | None = None) -> dict[str, Any]:
    """The screener's day plus today and the last ``days_back`` days rebuilt from trades.

    The rebuild is how a day the screener moved past (a missed run, a weekend
    read) still gets banked; the store keeps the screener's figures where both
    exist. Days that cannot be read completely are listed in ``skipped``.
    """
    rows: list[dict] = []
    skipped: list[str] = []
    try:
        rows.extend(sessions_from_screener(read_screener(get)))
    except IncompleteRead:
        log.warning("OTC screener read incomplete", exc_info=True)
        skipped.append("screener")
    # Today too: the screener does not state a trade count. The store keeps the
    # screener's figures for the day and takes only the count from the rebuild.
    for offset in range(0, max(0, days_back) + 1):
        day = today - timedelta(days=offset)
        try:
            rows.extend(sessions_from_trades(read_day_trades(get, day)))
        except IncompleteRead:
            log.warning("OTC trades for %s incomplete; not banked", day, exc_info=True)
            skipped.append(day.isoformat())
    attach_tickers(get, rows, cache)
    return {"rows": rows, "skipped": skipped}


def backfill(get: Get, start: date, end: date, *, cache: Any | None = None,
             on_day: Callable[[date, list[dict]], None] | None = None) -> list[str]:
    """Rebuild every day in [start, end] from trades; return the days refused."""
    skipped: list[str] = []
    day = start
    while day <= end:
        try:
            rows = sessions_from_trades(read_day_trades(get, day))
        except IncompleteRead:
            log.warning("OTC trades for %s incomplete; not banked", day, exc_info=True)
            skipped.append(day.isoformat())
            rows = []
        if rows:
            attach_tickers(get, rows, cache)
            if on_day:
                on_day(day, rows)
        day += timedelta(days=1)
    return skipped
