"""The board's live prices during the session, from uzse.uz's ticker strip.

Every uzse.uz page carries a strip with each listed share's previous close
(«Цена закрытия»), the date of its last trade and that trade's price, with the
change between them. One read of the home page is the whole board's live state —
one request, where openinfo posts the session's conclusions only hours after the
close.

What a strip entry becomes is a last print, the one row ``catalog_last_trades``
keeps per security, and nothing else: no session quote, no daily history, no
hourly bars. The collector adds the day's running shares and сумы from
openinfo's screener to it (collectors/financials/trading.py), never a count of
trades or a range; the deals and their range come apart from it, from uzse.uz's trade feed
(uzse_deals.py). Those stay with the evening pass, and the day's official quote
replaces a print of the same day on the board (server/market/board.py). So a
share never carries two prices for one day from two parsers, and the print
written here and openinfo's confirmed print land in the same row, newest wins.

The strip names a date but no time, so a print is stamped with the moment it was
read: the trade happened at or before it. That keeps successive reads ordered,
and an openinfo print of an earlier trade cannot move the board backwards.

The strip is a carousel: every share appears twice. Both copies must agree, and
the change they show must equal last − previous close, or the share is left
out — a misread price on the board is worse than a price that waits for the
evening.
"""
from __future__ import annotations

import logging
import math
import re
from datetime import datetime, timedelta, timezone
from typing import Any

import requests
from bs4 import BeautifulSoup

import uzse_access  # noqa: F401 — refuses uzse.uz unless UZSE_ENABLED=1, paces it when on
import uzse_quotes as uq

log = logging.getLogger(__name__)

TASHKENT = timezone(timedelta(hours=5))
PAGE = f"{uq.UZSE_BASE}/?locale=ru"
_ISIN = re.compile(r"[?&]isu_cd=([A-Z]{2}[0-9A-Z]{10})\b")
_MARKET = re.compile(r"/isu_infos/(STK|BND)\b")


class StripMissing(ValueError):
    """The page carries no ticker strip: a changed layout or an error page."""


def _now() -> datetime:
    return datetime.now(TASHKENT)


def _session() -> requests.Session:
    return uq._session()


def _text(node) -> str:
    return node.get_text(" ", strip=True) if node is not None else ""


def _entry(item) -> dict[str, Any] | None:
    link = item.select_one(".title a[href]")
    if link is None:
        return None
    href = link["href"]
    isin, market = _ISIN.search(href), _MARKET.search(href)
    if not (isin and market):
        return None
    close = item.select_one(".price-wrapper .price-value")
    current = item.select_one(".price-current .price-value")
    move = current.select_one("span") if current is not None else None
    last = (current.find(string=True, recursive=False) or "") if current is not None else ""
    return {
        "isin": isin.group(1),
        "market": market.group(1),
        "ticker": _text(item.select_one(".ticker-short")),
        "reference_price": uq._num(_text(close)),
        "last_trade_date": uq._iso_day(_text(item.select_one(".datetime-value"))),
        "price": uq._num(last),
        "change": uq._signed(_text(move)) if move is not None else None,
    }


def read_ticker_strip(html: str) -> list[dict[str, Any]]:
    """Every share the strip names, once, with its two copies reconciled.

    A share whose copies disagree is returned with ``agreed`` False.
    """
    items = BeautifulSoup(html or "", "html.parser").select(".ticker-item .main-ticker-item")
    if not items:
        raise StripMissing("uzse.uz page has no ticker strip")
    seen: dict[str, dict[str, Any]] = {}
    for item in items:
        entry = _entry(item)
        if entry is None:
            continue
        known = seen.get(entry["isin"])
        if known is None:
            seen[entry["isin"]] = {**entry, "agreed": True}
        elif any(known[k] != entry[k] for k in entry):
            known["agreed"] = False
    if not seen:
        raise StripMissing("uzse.uz ticker strip has no readable entries")
    return list(seen.values())


def _adds_up(entry: dict[str, Any]) -> bool:
    price, reference, change = entry["price"], entry["reference_price"], entry["change"]
    if reference is None or change is None:
        return False
    return math.isclose(price - reference, change, abs_tol=0.006)


def parse_ticker_strip(html: str, *, seen_at: datetime) -> list[dict[str, Any]]:
    """Last prints for the shares that traded on ``seen_at``'s day (Tashkent)."""
    day = seen_at.astimezone(TASHKENT).strftime("%Y%m%d")
    prints, refused = [], []
    for entry in read_ticker_strip(html):
        if entry["last_trade_date"] != day or not entry["price"] or entry["price"] <= 0:
            continue
        if not entry["agreed"] or not _adds_up(entry):
            refused.append(entry["ticker"] or entry["isin"])
            continue
        prints.append({"isin": entry["isin"], "ticker": entry["ticker"] or entry["isin"],
                       "market": entry["market"], "price": entry["price"],
                       "reference_price": entry["reference_price"] if entry["reference_price"] > 0 else None,
                       "traded_at": seen_at.isoformat()})
    if refused:
        log.warning("uzse live: %d shares left out, their strip entries do not agree: %s",
                    len(refused), ", ".join(sorted(refused)))
    return prints


def fetch_live_prints() -> list[dict[str, Any]]:
    """Read the strip once and return today's last prints (raises when it cannot)."""
    response = _session().get(PAGE, timeout=uq.TIMEOUT)
    response.raise_for_status()
    return parse_ticker_strip(response.text, seen_at=_now())
