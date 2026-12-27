"""Statements, multiples, dividends, bank loans and events, each with its dates."""
from __future__ import annotations

import asyncio
import json
from datetime import date, timedelta
from typing import Any

import catalogue.filings as filings
import catalogue.snapshots as snapshots
import catalogue.storage as storage
import corporate_actions
import corporate_events
import dividends as dividend_store
import meetings as meeting_store
import public_contract
import server.market.valuations as valuations
from catalogue import switches
from catalogue.fields import NSBU_THOUSANDS_UZS
from server.export.market import iso_day, shares
from server.metrics import base as unified_base, checked

# IFRS statements are left out: their currency and unit vary by filing, and a
# reader comparing them with NSBU sums would be comparing different things.
FORM = "NSBU"
SUMS = {"revenue": "revenue", "net_income": "net_income", "equity": "total_equity",
        "total_assets": "total_assets", "total_liabilities": "total_liabilities"}
SHARE_ISSUE_CODE = 25
SHARE_PAPERS = {"1", "2"}  # ordinary and preferred; the rest are bonds and other debt
# The Central Bank puts no publication date on its bad-loan table, and the figures for
# 1 December 2026 were still missing on the 25th. Assumed, and meant to be too late.
NPL_LAG = timedelta(days=45)
ALL_ROWS = 1_000_000


def _period_end(year: int, quarter: int) -> str:
    month = (quarter or 4) * 3
    return f"{year}-{month:02d}-{31 if month in (3, 12) else 30}"


def _publications(ticker: str) -> dict[tuple[int, int], dict[str, Any]]:
    """The last publication of each period: before it, today's figures were not all public."""
    latest: dict[tuple[int, int], dict[str, Any]] = {}
    for row in filings.get_company_reports(ticker):
        if row["report_form"] != FORM or not row["published_at"] or not row["year"]:
            continue
        key = (int(row["year"]), int(row["quarter"] or 0))
        if row["published_at"][:10] <= _period_end(*key):
            continue  # not this period's filing, or not its date
        if key not in latest or row["published_at"] > latest[key]["published_at"]:
            latest[key] = row
    return latest


def fundamentals(tickers: list[str]) -> list[dict[str, Any]]:
    known, rows = shares(), []
    records = unified_base.read() if switches.unified() else {}
    for ticker in (t for t in tickers if t in known):
        published = _publications(ticker)
        periods = {(int(year), 0): row for year, row in snapshots.get_financials_series(ticker, FORM).items()}
        periods.update({(int(key[:4]), int(key[-1])): row
                        for key, row in snapshots.get_financials_series_quarterly(ticker, FORM).items()})
        for (year, quarter), row in sorted(periods.items()):
            row = checked.settle(row, records.get(ticker), _period_end(year, quarter))
            filing = published.get((year, quarter)) or {}
            later = {**(row.get("comparative_sources") or {}), **(row.get("supplemental_sources") or {})}
            rows.append({
                "ticker": ticker, "form": FORM, "year": year, "quarter": quarter,
                "published_at": filing.get("published_at"), "report_id": filing.get("openinfo_report_id"),
                "cumulative": quarter > 0,
                **{name: None if row.get(field) is None else row[field] * NSBU_THOUSANDS_UZS
                   for name, field in SUMS.items()},
                "later_fields": sorted(name for name, field in SUMS.items() if field in later)})
    return rows


async def multiples() -> list[dict[str, Any]]:
    inputs = await valuations._market_inputs()
    # Seconds of arithmetic over every issuer: off the loop that serves the site.
    payload = await asyncio.to_thread(valuations._multiples_payload, inputs)
    known, rows = shares(), []
    for item in payload["items"]:
        if item["ticker"] not in known:
            continue
        row = {"ticker": item["ticker"]}
        for name in ("pe", "pb", "roe"):
            metric = item.get(name) or {}
            status = metric.get("calculation_status") or public_contract.NO_DATA
            row[name] = metric.get("value") if status == public_contract.CALCULATED else None
            row[f"{name}_status"] = status
        rows.append({**row, "financial_period": (item.get("pe") or {}).get("financial_period")})
    return rows


def dividends() -> list[dict[str, Any]]:
    """One row per share and filing: the amount declared for that share's own class,
    restated onto today's share like the prices it will be compared with. The same amount
    filed again for the same decision and payment days is one dividend; the last filing stays."""
    known, rows = shares(), {}
    for filing in dividend_store.read_all(ALL_ROWS):
        for ticker in filing["tickers"]:
            if ticker not in known:
                continue
            kind = "preferred" if known[ticker].get("is_preferred") else "ordinary"
            decided = dividend_store.valid_decision_date(filing)
            (restated,), _ = corporate_actions.adjust_history(
                [{"date": decided or filing.get("pub_date"), "amount": filing.get(f"{kind}_amount")}],
                ticker, known[ticker].get("isin"), price_fields=("amount",))
            row = {"ticker": ticker, "filing_id": str(filing["filing_id"]), "decision_date": decided,
                   "published_at": filing.get("pub_date"), "amount": restated["amount"],
                   "pay_start": iso_day(filing.get(f"{kind}_start")),
                   "pay_end": iso_day(filing.get(f"{kind}_end"))}
            same = (ticker, decided or row["filing_id"], row["amount"], row["pay_start"], row["pay_end"])
            if same not in rows or (row["published_at"] or "") > (rows[same]["published_at"] or ""):
                rows[same] = row
    return list(rows.values())


def _npl_payloads() -> list[dict[str, Any]]:
    from server.terminal import cbu
    conn = cbu.connect()
    try:
        return [json.loads(row["payload"]) for row in
                conn.execute("SELECT payload FROM terminal_cbu WHERE kind='npl' ORDER BY period")]
    finally:
        conn.close()


def banks() -> list[dict[str, Any]]:
    """The Central Bank's bad-loan share. It publishes no official capital ratio per bank."""
    known = shares()
    return [{"ticker": row["ticker"], "date": payload["date"], "npl_pct": row["npl_pct"],
             "usable_from": (date.fromisoformat(payload["date"]) + NPL_LAG).isoformat(),
             "source_url": row.get("source_url") or payload.get("source_url")}
            for payload in _npl_payloads() for row in payload.get("rows", [])
            if row.get("ticker") in known and row.get("npl_pct") is not None]


def events() -> list[dict[str, Any]]:
    """Dated company events. Dividends have their own dataset."""
    known = shares()
    rows = [{"ticker": row["ticker"], "type": "meeting", "event_date": iso_day(row["meeting_date"]),
             "published_at": row["pub_date"], "source_id": f"meeting:{row['announcement_id']}"}
            for row in meeting_store.read_recent(ALL_ROWS) if row["ticker"] in known]
    for document in corporate_events.read_documents("", "9999"):
        papers = {str(fact.get("value")) for fact in document.get("facts") or []
                  if fact.get("source_field") == "paper_type"}
        if document.get("code") != SHARE_ISSUE_CODE or not papers & SHARE_PAPERS:
            continue
        rows.extend({"ticker": ticker, "type": "share_issue", "event_date": iso_day(document.get("event_date")),
                     "published_at": document["published_at"],
                     "source_id": f"{SHARE_ISSUE_CODE}:{document.get('global_fact_id')}"}
                    for ticker in document.get("tickers") or [] if ticker in known)
    return sorted(rows, key=lambda row: (row["published_at"] or "", row["ticker"]))


def status() -> list[dict[str, Any]]:
    tables = {"prices_daily": "catalog_quote_history", "prices_hourly": "catalog_intraday_history",
              "securities": "catalog_listings", "fundamentals": "catalog_financials",
              "dividends": "catalog_dividends", "meetings": "catalog_meetings"}
    conn = storage.get_catalog_conn()
    try:
        return [{"dataset": name, **dict(conn.execute(
            f"SELECT COUNT(*) AS rows, strftime('%Y-%m-%dT%H:%M:%SZ', MAX(updated_at)) AS updated_at FROM {table}").fetchone())}
            for name, table in tables.items()]
    finally:
        conn.close()
