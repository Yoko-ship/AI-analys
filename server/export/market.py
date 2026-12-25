"""Securities, prices and splits, through the readers the site itself uses."""
from __future__ import annotations

import hashlib
import json
from datetime import date
from typing import Any

import catalogue.market_store as market_store
import corporate_actions
import securities_catalog

PRICES = {"open": "open_price", "high": "high_price", "low": "low_price", "close": "close_price"}
HISTORY_DAYS = 3650


def shares() -> dict[str, dict[str, Any]]:
    """Every share we carry, by ticker. Bonds are not part of the export."""
    return {ticker: meta for ticker, meta in securities_catalog.get_securities_map().items()
            if "bond" not in {str(meta.get("type") or "").lower(), str(meta.get("share_type") or "").lower()}}


def iso_day(value: Any) -> str | None:
    text = str(value or "")[:10].replace("-", "")[:8]
    return f"{text[:4]}-{text[4:6]}-{text[6:]}" if len(text) == 8 and text.isdigit() else None


def adjustment_version(ticker: str) -> str:
    """Changes when a ticker's split register does: every price held is then stale."""
    actions = [[a.ex_date, round(a.ratio, 6)] for a in corporate_actions.actions_for(ticker)]
    return hashlib.sha256(json.dumps(actions).encode()).hexdigest()[:12] if actions else "none"


def securities() -> list[dict[str, Any]]:
    listings = market_store.get_all_listings()
    rows = []
    for ticker, meta in sorted(shares().items()):
        listing = listings.get(ticker)
        rows.append({
            "ticker": ticker, "isin": meta.get("isin"),
            "issuer": meta.get("company_name") or meta.get("name"), "name": meta.get("name"),
            "sector": meta.get("display_sector"),
            "share_class": "preferred" if meta.get("is_preferred") else "ordinary",
            "shares_outstanding": (listing or {}).get("shares_outstanding"), "listed": listing is not None})
    return rows


def _priced(ticker: str, isin: str, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    version = adjustment_version(ticker)
    adjusted, _ = corporate_actions.adjust_history(
        rows, ticker, isin, date_key="trade_date", price_fields=tuple(PRICES.values()))
    return [{"ticker": ticker, "date": iso_day(row["trade_date"]),
             **{name: row.get(column) for name, column in PRICES.items()},
             "volume": row.get("quantity"), "turnover": row.get("turnover"),
             "adjustment_version": version} for row in adjusted]


def _codes(tickers: list[str]) -> dict[str, str]:
    known = shares()
    return {t: str(known[t]["isin"]).upper() for t in tickers if known.get(t, {}).get("isin")}


def daily(tickers: list[str], since: date | None) -> list[dict[str, Any]]:
    codes = _codes(tickers)
    history = market_store.get_quote_history(list(codes.values()), HISTORY_DAYS)
    start = since.isoformat() if since else ""
    rows = []
    for ticker, isin in codes.items():
        stored = history.get(isin) or []
        rows.extend({**priced, "trades": raw.get("trade_count")}
                    for priced, raw in zip(_priced(ticker, isin, stored), stored)
                    if (priced["date"] or "") >= start)
    return rows


def hourly(tickers: list[str], since: date | None) -> list[dict[str, Any]]:
    codes = _codes(tickers)
    history = market_store.get_intraday_histories(
        list(codes.values()), market_store.INTRADAY_KEEP_DAYS, date.today())
    start = since.isoformat() if since else ""
    rows = []
    for ticker, isin in codes.items():
        stored = history.get(isin) or []
        rows.extend({**priced, "hour": int(raw["hour"])}
                    for priced, raw in zip(_priced(ticker, isin, stored), stored)
                    if (priced["date"] or "") >= start)
    return rows


def splits() -> list[dict[str, Any]]:
    return [{"ticker": ticker, "ex_date": action.ex_date, "ratio": round(action.ratio, 6), "kind": action.kind}
            for ticker, actions in sorted(corporate_actions.CORPORATE_ACTIONS.items()) for action in actions]
