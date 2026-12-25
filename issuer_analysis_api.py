"""Versioned issuer and comparative-analysis API.

This module is the Lite-first HTTP contract from the issuer/comparison
specification.  It deliberately builds on the project's existing catalog,
provenance, bond and news stores: values are never invented and every numeric
observation identifies the period, reporting standard, unit and source used.

The legacy ``/api/compare`` endpoint remains available for the interactive UI.
This router adds reproducible, snapshot-backed runs suitable for API clients.
"""
from __future__ import annotations
import logging

import csv
import io
import json
import math
import os
import re
import sqlite3
import statistics
import threading
import uuid
from datetime import date
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from fastapi.routing import APIRoute

import issuer_financials as financials
import server.http as http
from pydantic import BaseModel, Field, field_validator, model_validator

import bonds as bond_math
import corporate_actions
import dividends
import news_store
import provenance
import identity.users as identity_users
import server.auth.access as auth_access
import server.auth.limits as auth_limits


class IssuerRoute(APIRoute):
    """Translate domain failures at the HTTP seam, including threaded endpoints."""

    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request):
            try:
                return await handler(request)
            except financials.IssuerNotFoundError as exc:
                raise HTTPException(status_code=404, detail=str(exc)) from exc
            except financials.UnsupportedPeriodError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

        return handle


router = APIRouter(prefix="/api/v1", tags=["issuer comparative analysis"], route_class=IssuerRoute)



API_VERSION = "issuer-comparison-v1.0"
DEFAULT_ISSUER_METRICS = (
    "revenue",
    "revenue_growth_pct",
    "net_income",
    "net_income_growth_pct",
    "net_margin_pct",
    "roe_pct",
    "debt_ratio_pct",
    "current_ratio",
)
DEFAULT_STOCK_METRICS = (
    "latest_price",
    "price_change_pct",
    "turnover",
    "trade_count",
    "revenue_growth_pct",
    "net_margin_pct",
    "roe_pct",
)
DEFAULT_BOND_METRICS = (
    "latest_price",
    "price_pct",
    "coupon_rate_pct",
    "ytm_pct",
    "duration_years",
    "years_to_maturity",
    "turnover",
)

METRIC_DEFINITIONS: dict[str, dict[str, Any]] = {
    "revenue": {"label": "Revenue", "unit": "thousand UZS", "direction": "higher", "level": "issuer"},
    "revenue_growth_pct": {"label": "Revenue growth", "unit": "%", "direction": "higher", "level": "issuer"},
    "net_income": {"label": "Net income", "unit": "thousand UZS", "direction": "higher", "level": "issuer"},
    "net_income_growth_pct": {"label": "Net income growth", "unit": "%", "direction": "higher", "level": "issuer"},
    "net_margin_pct": {"label": "Net margin", "unit": "%", "direction": "higher", "level": "issuer"},
    "roe_pct": {"label": "ROE", "unit": "%", "direction": "higher", "level": "issuer"},
    "roa_pct": {"label": "ROA", "unit": "%", "direction": "higher", "level": "issuer"},
    "debt_ratio_pct": {"label": "Liabilities / assets", "unit": "%", "direction": "lower", "level": "issuer"},
    "liabilities_to_assets_pct": {"label": "Liabilities / assets", "unit": "%", "direction": "neutral", "level": "issuer", "sectors": ["bank", "insurance"]},
    "debt_to_equity": {"label": "Debt / equity", "unit": "x", "direction": "lower", "level": "issuer"},
    "current_ratio": {"label": "Current ratio", "unit": "x", "direction": "higher", "level": "issuer", "sectors": ["nonbank"]},
    "quick_ratio": {"label": "Quick ratio", "unit": "x", "direction": "higher", "level": "issuer", "sectors": ["nonbank"]},
    "nim_pct": {"label": "Net interest margin", "unit": "%", "direction": "higher", "level": "issuer", "sectors": ["bank"]},
    "pe": {"label": "P/E", "unit": "x", "direction": "lower", "level": "stock", "sectors": ["nonbank"]},
    "pb": {"label": "P/B", "unit": "x", "direction": "lower", "level": "stock"},
    "ev_ebitda": {"label": "EV/EBITDA", "unit": "x", "direction": "lower", "level": "stock", "sectors": ["nonbank"]},
    "latest_price": {"label": "Last price", "unit": "UZS", "direction": "neutral", "level": "instrument"},
    "price_change_pct": {"label": "Price change", "unit": "%", "direction": "neutral", "level": "instrument"},
    "turnover": {"label": "Turnover", "unit": "UZS", "direction": "higher", "level": "instrument"},
    "trade_count": {"label": "Trades", "unit": "count", "direction": "higher", "level": "instrument"},
    "coupon_rate_pct": {"label": "Coupon rate", "unit": "%", "direction": "neutral", "level": "bond"},
    "price_pct": {"label": "Price / par", "unit": "%", "direction": "neutral", "level": "bond"},
    "ytm_pct": {"label": "Yield to maturity", "unit": "%", "direction": "higher", "level": "bond"},
    "duration_years": {"label": "Modified duration", "unit": "years", "direction": "lower", "level": "bond"},
    "years_to_maturity": {"label": "Years to maturity", "unit": "years", "direction": "neutral", "level": "bond"},
}


_FREE_FORM_MAX_CHARS = 2048

# Every created run is written to disk, so creation is per-account and paced.
COMPARISON_RATE_LIMIT_PER_MINUTE = int(os.getenv("COMPARISON_RATE_LIMIT_PER_MINUTE", "10"))


class ComparisonRequest(BaseModel):
    object_type: Literal["issuer", "stock", "bond", "sector"] = "issuer"
    ids: list[str] | None = Field(default=None, max_length=3)
    peer_rule: dict[str, Any] | None = None
    as_of_date: date | None = None
    standard: Literal["nsbu", "ifrs"] | None = "nsbu"
    scope: Literal["separate", "consolidated"] = "separate"
    currency: str = Field(default="UZS", min_length=3, max_length=3)
    period: str | None = Field(default=None, max_length=8)
    metrics: list[str] | None = Field(default=None, max_length=8)
    normalization_options: dict[str, Any] = Field(default_factory=dict)
    language: Literal["ru", "uz", "en"] = "ru"

    @field_validator("peer_rule", "normalization_options")
    @classmethod
    def bound_free_form(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        # Both are stored verbatim with every run, so their size is the caller's
        # to choose unless capped here.
        if value is not None and len(json.dumps(value, ensure_ascii=False, default=str)) > _FREE_FORM_MAX_CHARS:
            raise ValueError(f"must serialize to at most {_FREE_FORM_MAX_CHARS} characters")
        return value

    @model_validator(mode="after")
    def validate_selection(self) -> "ComparisonRequest":
        ids = [str(item or "").strip() for item in (self.ids or []) if str(item or "").strip()]
        if bool(ids) == bool(self.peer_rule):
            raise ValueError("provide either ids or peer_rule")
        if ids and not 2 <= len(dict.fromkeys(item.upper() for item in ids)) <= 3:
            raise ValueError("Lite comparison requires 2 to 3 unique objects")
        self.ids = ids or None
        self.currency = self.currency.upper()
        return self


_RUN_DB_PATH = Path(os.getenv("ISSUER_ANALYTICS_DB", Path(__file__).with_name("data") / "issuer_analytics_v1.sqlite3"))
_RUN_LOCK = threading.Lock()


def _run_connection() -> sqlite3.Connection:
    _RUN_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(_RUN_DB_PATH, timeout=20)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """CREATE TABLE IF NOT EXISTS comparison_runs (
               run_id TEXT PRIMARY KEY,
               created_at TEXT NOT NULL,
               snapshot_hash TEXT NOT NULL,
               request_json TEXT NOT NULL,
               result_json TEXT NOT NULL
           )"""
    )
    return conn


def _save_run(run: dict[str, Any]) -> None:
    with _RUN_LOCK, _run_connection() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO comparison_runs VALUES (?, ?, ?, ?, ?)",
            (
                run["run_id"],
                run["created_at"],
                run["snapshot_hash"],
                financials.canonical(run["request"]),
                financials.canonical(run),
            ),
        )


def _load_run(run_id: str) -> dict[str, Any]:
    with _RUN_LOCK, _run_connection() as conn:
        row = conn.execute(
            "SELECT result_json FROM comparison_runs WHERE run_id = ?", (run_id,)
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="comparison run not found")
    return json.loads(row["result_json"])


def _risk_flags(snapshot: dict[str, Any], quote: dict[str, Any]) -> list[dict[str, Any]]:
    obs = {item["metric"]: item.get("normalized") for item in snapshot.get("observations") or []}
    flags: list[dict[str, Any]] = []
    debt = financials.safe_float(obs.get("debt_ratio_pct"))
    current = financials.safe_float(obs.get("current_ratio"))
    if snapshot.get("organization_type") == "non_financial" and debt is not None and debt >= 70:
        flags.append({"code": "high_leverage", "level": "warning", "evidence": {"debt_ratio_pct": debt}})
    if snapshot.get("organization_type") == "non_financial" and current is not None and current < 1:
        flags.append({"code": "low_current_liquidity", "level": "warning", "evidence": {"current_ratio": current}})
    trade_date = quote.get("trade_date")
    try:
        stale_days = (financials.now().date() - date.fromisoformat(str(trade_date)[:10])).days if trade_date else None
    except ValueError:
        stale_days = None
    if stale_days is None or stale_days > 7:
        flags.append({"code": "stale_or_missing_price", "level": "information", "evidence": {"trade_date": trade_date}})
    if snapshot.get("quality", {}).get("missing_metrics"):
        flags.append({"code": "incomplete_financial_data", "level": "information", "evidence": {"missing_metrics": snapshot["quality"]["missing_metrics"]}})
    return flags


def _issuer_bonds(issuer: dict[str, Any]) -> list[dict[str, Any]]:
    issuer_name = financials.normal_name(issuer.get("name"))
    ticker_names = {financials.normal_name(t) for t in issuer.get("tickers") or []}
    rows = []
    for ticker, reference in provenance.bond_references().items():
        reference_name = financials.normal_name(reference.get("issuer"))
        linked_id = str(reference.get("issuer_id") or "")
        if not (linked_id == str(issuer["id"]) or (not linked_id and reference_name and (reference_name == issuer_name or reference_name in ticker_names))):
            continue
        coupons = provenance.bond_coupons().get(ticker, [])
        schedule = bond_math.issue_schedule(reference, coupons)
        rows.append({
            **reference,
            "ticker": ticker,
            "issuer_id": issuer["id"],
            "cashflow_schedule": schedule,
            "cashflow_status": "available" if schedule else "unavailable",
        })
    return rows


def _events(issuer: dict[str, Any]) -> list[dict[str, Any]]:
    ticker = issuer["ticker"]
    items: list[dict[str, Any]] = []
    try:
        for row in news_store.get_news_for_ticker(ticker, limit=30, days=730):
            items.append({
                "id": row.get("id"),
                "category": row.get("type") or row.get("category"),
                "title": row.get("title"),
                "event_date": row.get("published_at"),
                "effective_date": row.get("event_date"),
                "materiality": row.get("materiality"),
                "source_tier": row.get("source_tier"),
                "source_url": row.get("url"),
            })
    except Exception:
        pass
    for action in corporate_actions.actions_for(ticker):
        items.append({
            "id": f"share-action:{ticker}:{action.ex_date}",
            "category": "share_count_change",
            "title": "Share split" if action.kind == "split" else "Free additional share issue",
            "event_date": action.ex_date,
            "effective_date": action.ex_date,
            "materiality": "high",
            "factor": action.ratio,
            "source_url": action.source,
        })
    for row in dividends.read_snapshot(ticker):
        items.append({
            "id": f"dividend:{ticker}:{row.get('registry_date') or row.get('decision_date')}",
            "category": "dividend",
            "title": "Dividend disclosure",
            "event_date": row.get("registry_date") or row.get("decision_date"),
            "effective_date": row.get("payment_date"),
            "materiality": "high",
            "amount": row.get("amount"),
            "source_url": row.get("source_url"),
        })
    return sorted(items, key=lambda row: str(row.get("event_date") or ""), reverse=True)


def _entity_metrics(identifier: str, object_type: str, standard: str, period: str | None, scope: str) -> dict[str, Any]:
    if object_type == "sector":
        sector = str(identifier or "").strip().lower()
        candidates = [
            ticker for ticker, row in financials.get_securities_map().items()
            if str(row.get("sector") or "").strip().lower() == sector and row.get("type") != "bond"
        ]
        members: list[dict[str, Any]] = []
        seen_issuers: set[str] = set()
        for ticker in candidates:
            try:
                member = _entity_metrics(ticker, "issuer", standard, period, scope)
            except (HTTPException, financials.IssuerNotFoundError):
                continue
            issuer_key = str(member.get("issuer_id") or member["id"])
            if issuer_key in seen_issuers:
                continue
            seen_issuers.add(issuer_key)
            members.append(member)
        if not members:
            raise HTTPException(status_code=404, detail=f"sector {identifier} not found")
        codes = set().union(*(set(member["metrics"]) for member in members))

        def percentile(values: list[float], fraction: float) -> float:
            position = (len(values) - 1) * fraction
            low, high = math.floor(position), math.ceil(position)
            if low == high:
                return values[low]
            return values[low] + (values[high] - values[low]) * (position - low)

        statistics_by_metric: dict[str, dict[str, Any]] = {}
        metrics: dict[str, float | None] = {}
        for code in codes:
            values = sorted(
                value for member in members
                if (value := financials.safe_float(member["metrics"].get(code))) is not None
            )
            metrics[code] = statistics.median(values) if values else None
            statistics_by_metric[code] = {
                "median": metrics[code],
                "p25": percentile(values, 0.25) if values else None,
                "p75": percentile(values, 0.75) if values else None,
                "min": values[0] if values else None,
                "max": values[-1] if values else None,
                "count": len(values),
                "member_count": len(members),
                "coverage": round(len(values) / len(members), 4),
                "aggregation": "median",
            }
        member_periods = sorted({str(member.get("period")) for member in members if member.get("period")})
        aggregate_source = {
            "type": "sector_aggregate",
            "member_snapshot_hashes": [member.get("source_snapshot_hash") for member in members],
            "statistics": statistics_by_metric,
        }
        return {
            "id": sector,
            "ticker": None,
            "name": sector,
            "sector": sector,
            "sector_type": "sector",
            "period": member_periods[0] if len(member_periods) == 1 else period,
            "source": aggregate_source,
            "source_snapshot_hash": financials.snapshot_hash(aggregate_source),
            "metrics": metrics,
            "statistics": statistics_by_metric,
            "warnings": (["sector aggregate contains fewer than three issuers"] if len(members) < 3 else [])
            + (["member periods differ; period-sensitive ranking is blocked unless a common period is requested"] if len(member_periods) > 1 else []),
            "member_count": len(members),
        }
    if object_type == "bond":
        ticker = identifier.upper()
        reference = provenance.bond_references().get(ticker)
        if not reference:
            raise HTTPException(status_code=404, detail=f"bond {identifier} not found")
        isin = str(reference.get("isin") or "").upper()
        quote = financials.get_all_quotes().get(isin) or {}
        trade = financials.get_all_trade_stats().get(isin) or {}
        latest_price = financials.safe_float(quote.get("close_price") or trade.get("close_price"))
        nominal = financials.safe_float(reference.get("nominal"))
        maturity = None
        try:
            maturity = date.fromisoformat(str(reference.get("maturity_date")))
        except ValueError:
            pass
        years = max(0.0, (maturity - financials.now().date()).days / 365.0) if maturity else None
        return {
            "id": ticker,
            "ticker": ticker,
            "name": reference.get("issuer") or ticker,
            "sector_type": "bond",
            "period": str(quote.get("trade_date") or financials.now().date()),
            "source": reference.get("source_url"),
            "metrics": {
                "latest_price": latest_price,
                "price_pct": latest_price / nominal * 100 if latest_price is not None and nominal else None,
                "coupon_rate_pct": financials.safe_float(reference.get("coupon_rate")),
                "ytm_pct": None,
                "duration_years": None,
                "years_to_maturity": years,
                "turnover": financials.safe_float(trade.get("total_value") or quote.get("turnover")),
            },
            "warnings": (["cash-flow schedule or market price is insufficient; YTM and duration are not published"]),
        }

    issuer = financials.resolve_issuer(identifier)
    snapshot = financials.financial_snapshot(issuer, standard, period, scope)
    obs = {item["metric"]: item.get("normalized") for item in snapshot["observations"]}
    quote, trade = financials.quote_and_trade(issuer)
    ratios = financials.get_all_ratios().get(issuer["ticker"]) or {}
    organization_type = snapshot.get("organization_type") or financials.classify_organization(issuer, standard)
    sector_type = organization_type if organization_type in {"bank", "insurance"} else "nonbank"
    metrics = {
        **obs,
        "latest_price": financials.safe_float(quote.get("close_price")),
        "price_change_pct": financials.safe_float(quote.get("change_percent")),
        "turnover": financials.safe_float(trade.get("total_value") or quote.get("turnover")),
        "trade_count": financials.safe_float(trade.get("trade_count")),
        "pe": financials.safe_float(ratios.get("pe")),
        "pb": financials.safe_float(ratios.get("pb")),
        "ev_ebitda": financials.safe_float(ratios.get("ev_ebitda")),
        "nim_pct": financials.safe_float(ratios.get("nim")),
    }
    return {
        "id": issuer["ticker"],
        "issuer_id": issuer["id"],
        "ticker": issuer["ticker"],
        "name": issuer["name"],
        "sector": issuer["sector"],
        "sector_type": sector_type,
        "period": snapshot.get("period"),
        "source": snapshot.get("source"),
        "source_snapshot_hash": snapshot["source_snapshot_hash"],
        "metrics": metrics,
        "warnings": snapshot["quality"]["warnings"],
    }


def _metric_warning(metric: str, entities: list[dict[str, Any]], object_type: str) -> dict[str, Any] | None:
    definition = METRIC_DEFINITIONS[metric]
    sectors = set(definition.get("sectors") or [])
    present = {row.get("sector_type") for row in entities}
    if sectors and object_type != "sector" and not present.issubset(sectors):
        return {
            "code": "metric_not_comparable",
            "metric": metric,
            "phase": "preflight",
            "message": f"{metric} is not valid for every selected sector and was not ranked",
        }
    level = definition.get("level")
    if object_type == "issuer" and level in {"stock", "bond"}:
        return {"code": "wrong_object_level", "metric": metric, "phase": "preflight", "message": f"{metric} belongs to {level}, not issuer"}
    if object_type == "bond" and level not in {"bond", "instrument"}:
        return {"code": "wrong_object_level", "metric": metric, "phase": "preflight", "message": f"{metric} is not a bond metric"}
    return None


def _comparison_run(payload: ComparisonRequest) -> dict[str, Any]:
    object_type = payload.object_type
    standard = payload.standard or "nsbu"
    ids = list(payload.ids or [])
    if payload.peer_rule:
        sector = str(payload.peer_rule.get("sector") or "").strip().lower()
        limit = max(2, min(int(payload.peer_rule.get("limit") or 3), 3))
        ids = [ticker for ticker, row in financials.get_securities_map().items() if str(row.get("sector") or "").lower() == sector and row.get("type") != "bond"][:limit]
        if len(ids) < 2:
            raise HTTPException(status_code=422, detail="peer rule resolved fewer than two objects")
    defaults = DEFAULT_BOND_METRICS if object_type == "bond" else DEFAULT_STOCK_METRICS if object_type == "stock" else DEFAULT_ISSUER_METRICS
    metrics = list(dict.fromkeys(payload.metrics or defaults))
    unknown = [metric for metric in metrics if metric not in METRIC_DEFINITIONS]
    if unknown:
        raise HTTPException(status_code=422, detail={"unknown_metrics": unknown})
    entities = [_entity_metrics(identifier, object_type, standard, payload.period, payload.scope) for identifier in ids]
    warnings: list[dict[str, Any]] = []
    blocked: set[str] = set()
    for entity in entities:
        for message in entity.get("warnings") or []:
            warnings.append({
                "code": "object_data_limitation",
                "object_id": entity["id"],
                "phase": "preflight",
                "message": str(message),
            })
    for metric in metrics:
        warning = _metric_warning(metric, entities, object_type)
        if warning:
            warnings.append(warning)
            blocked.add(metric)
    if len(entities) < 3:
        warnings.append({"code": "percentile_requires_three", "phase": "preflight", "message": "percentile and peer score require at least three objects"})
    if payload.currency != "UZS":
        warnings.append({"code": "currency_conversion_unavailable", "phase": "preflight", "message": "no verified FX snapshot was supplied; monetary values remain in UZS"})

    columns: list[dict[str, Any]] = []
    for metric in metrics:
        definition = METRIC_DEFINITIONS[metric]
        values = [(row["id"], financials.safe_float(row["metrics"].get(metric))) for row in entities]
        available = [value for _id, value in values if value is not None]
        if not available:
            warnings.append({
                "code": "metric_unavailable",
                "metric": metric,
                "phase": "preflight",
                "message": f"{metric} has no verified values and was not ranked",
            })
        normal: dict[str, float | None] = {key: None for key, _value in values}
        ranks: dict[str, int | None] = {key: None for key, _value in values}
        percentiles: dict[str, float | None] = {key: None for key, _value in values}
        if metric not in blocked and available and definition["direction"] != "neutral":
            low, high = min(available), max(available)
            for key, value in values:
                if value is None:
                    continue
                score = 50.0 if high == low else ((value - low) / (high - low) * 100)
                if definition["direction"] == "lower":
                    score = 100 - score
                normal[key] = round(score, 4)
            ordered = sorted(((key, value) for key, value in values if value is not None), key=lambda pair: pair[1], reverse=definition["direction"] == "higher")
            previous = object()
            rank = 0
            for index, (key, value) in enumerate(ordered, start=1):
                if value != previous:
                    rank = index
                ranks[key] = rank
                previous = value
                if len(entities) >= 3:
                    percentiles[key] = round((len(ordered) - rank) / max(1, len(ordered) - 1) * 100, 2)
        columns.append({**definition, "metric": metric, "blocked": metric in blocked, "values": [
            {
                "object_id": row["id"],
                "raw": row["metrics"].get(metric),
                "normalized": normal[row["id"]],
                "rank": ranks[row["id"]],
                "percentile": percentiles[row["id"]],
                "period": row.get("period"),
                "standard": standard if definition["level"] == "issuer" else None,
                "source": row.get("source"),
            }
            for row in entities
        ]})

    leaders = []
    for column in columns:
        ranked = [item for item in column["values"] if item["rank"] == 1]
        if ranked and not column["blocked"]:
            leaders.append({"metric": column["metric"], "object_ids": [item["object_id"] for item in ranked], "value": ranked[0]["raw"]})
    summary = {
        "text": " ".join(
            [f"{item['metric']}: leader {', '.join(item['object_ids'])} ({item['value']})." for item in leaders[:4]]
            + (["Limitations: " + "; ".join(warning["message"] for warning in warnings) + "."] if warnings else [])
        ),
        "leaders": leaders,
        "warnings": warnings,
        "verified_against_table": True,
    }
    charts = []
    chartable = [column for column in columns if not column["blocked"] and any(item["normalized"] is not None for item in column["values"])]
    if chartable:
        charts.append({"type": "bar", "title": "Normalized metrics", "series": [
            {"metric": column["metric"], "values": [{"object_id": item["object_id"], "value": item["normalized"]} for item in column["values"]]}
            for column in chartable
        ]})
    if len(chartable) >= 3:
        charts.append({"type": "radar", "title": "Comparable profile", "axes": [column["metric"] for column in chartable], "series": [
            {"object_id": row["id"], "values": [next(item["normalized"] for item in column["values"] if item["object_id"] == row["id"]) for column in chartable]}
            for row in entities
        ]})

    request_data = payload.model_dump(mode="json")
    snapshot = {"request": request_data, "entities": entities, "table": columns, "warnings": warnings}
    created = financials.now().isoformat()
    run = {
        "ok": True,
        "api_version": API_VERSION,
        "run_id": uuid.uuid4().hex,
        "created_at": created,
        "snapshot_hash": financials.snapshot_hash(snapshot),
        "normalization_version": "min-max-directional-v1",
        "request": request_data,
        "objects": [{key: row.get(key) for key in ("id", "issuer_id", "ticker", "name", "sector", "sector_type", "period", "member_count", "statistics")} for row in entities],
        "warnings": warnings,
        "table": {"columns": columns, "row_count": len(entities), "metric_count": len(columns)},
        "charts": charts[:2],
        "summary": summary,
    }
    _save_run(run)
    return run


def _fmt_number(value: Any, lang: str) -> str:
    number = financials.safe_float(value)
    if number is None:
        return "—"
    text = f"{number:,.2f}".rstrip("0").rstrip(".")
    return text if lang == "en" else text.replace(",", " ").replace(".", ",")


def _ai_report_headline(
    issuer: dict[str, Any],
    available: dict[str, Any],
    sufficient: bool,
    lang: str,
) -> tuple[str, str]:
    """One grounded sentence for the company-page report teaser.

    The long report already carries the evidence and limitations.  The teaser
    must not invent a second assessment layer, so it chooses from a small set of
    statements using only the normalized observations in that same snapshot.
    """
    copy = {
        "ru": {
            "insufficient": "Подтверждённых показателей недостаточно для полного финансового вывода.",
            "loss_leverage": "Компания убыточна, а структура обязательств и ликвидность усиливают финансовые риски.",
            "loss": "Компания завершила период с убытком, поэтому устойчивость восстановления требует проверки.",
            "profit_growth_leverage": "Компания демонстрирует рост финансовых результатов, но структура обязательств и ликвидность требуют внимания.",
            "profit_growth": "Компания демонстрирует рост финансовых результатов и сохраняет прибыльность.",
            "profit_revenue_down": "Компания сохраняет прибыльность, однако снижение выручки требует внимания.",
            "leverage": "Структура обязательств или слабая текущая ликвидность повышают финансовый риск.",
            "stable_profit": "Компания остаётся прибыльной, но динамика ключевых показателей неоднозначна.",
            "mixed": "Финансовые показатели компании неоднозначны; вывод следует читать вместе с ограничениями данных.",
        },
        "uz": {
            "insufficient": "To‘liq moliyaviy xulosa uchun tasdiqlangan ko‘rsatkichlar yetarli emas.",
            "loss_leverage": "Kompaniya davrni zarar bilan yakunladi, majburiyatlar tuzilishi va likvidlik esa moliyaviy xavfni oshiradi.",
            "loss": "Kompaniya davrni zarar bilan yakunladi, shuning uchun tiklanish barqarorligini tekshirish kerak.",
            "profit_growth_leverage": "Kompaniya moliyaviy natijalar o‘sishini ko‘rsatmoqda, ammo majburiyatlar tuzilishi va likvidlik e’tibor talab qiladi.",
            "profit_growth": "Kompaniya moliyaviy natijalar o‘sishini ko‘rsatmoqda va foydalilikni saqlab qolmoqda.",
            "profit_revenue_down": "Kompaniya foydalilikni saqlab qolmoqda, biroq tushumning pasayishi e’tibor talab qiladi.",
            "leverage": "Majburiyatlar tuzilishi yoki joriy likvidlikning zaifligi moliyaviy xavfni oshiradi.",
            "stable_profit": "Kompaniya foyda bilan ishlamoqda, ammo asosiy ko‘rsatkichlar dinamikasi bir xil emas.",
            "mixed": "Kompaniyaning moliyaviy ko‘rsatkichlari turlicha; xulosani ma’lumot cheklovlari bilan birga o‘qish kerak.",
        },
        "en": {
            "insufficient": "There are too few traceable metrics for a complete financial conclusion.",
            "loss_leverage": "The company is loss-making, while its liability structure and liquidity add to financial risk.",
            "loss": "The company ended the period with a loss, so the durability of any recovery needs scrutiny.",
            "profit_growth_leverage": "The company shows improving financial results, but its liability structure and liquidity require attention.",
            "profit_growth": "The company shows improving financial results while remaining profitable.",
            "profit_revenue_down": "The company remains profitable, although declining revenue requires attention.",
            "leverage": "The liability structure or weak current liquidity increases financial risk.",
            "stable_profit": "The company remains profitable, but the direction of its key metrics is mixed.",
            "mixed": "The company’s financial signals are mixed and should be read with the stated data limitations.",
        },
    }
    language = lang if lang in copy else "ru"
    if not sufficient:
        return copy[language]["insufficient"], "neutral"

    net_income = financials.safe_float(available.get("net_income"))
    revenue_growth = financials.safe_float(available.get("revenue_growth_pct"))
    income_growth = financials.safe_float(available.get("net_income_growth_pct"))
    debt_ratio = financials.safe_float(available.get("debt_ratio_pct"))
    current_ratio = financials.safe_float(available.get("current_ratio"))
    sector = str(issuer.get("sector") or "").casefold()
    financial_sector = any(token in sector for token in ("bank", "банк", "insurance", "страх"))
    leverage_risk = not financial_sector and (
        (debt_ratio is not None and debt_ratio >= 70)
        or (current_ratio is not None and current_ratio < 1)
    )
    improving = any(value is not None and value > 3 for value in (revenue_growth, income_growth))

    if net_income is not None and net_income < 0:
        key, tone = ("loss_leverage", "danger") if leverage_risk else ("loss", "warning")
    elif net_income is not None and net_income > 0 and improving:
        key, tone = ("profit_growth_leverage", "warning") if leverage_risk else ("profit_growth", "positive")
    elif net_income is not None and net_income > 0 and revenue_growth is not None and revenue_growth < -3:
        key, tone = "profit_revenue_down", "warning"
    elif leverage_risk:
        key, tone = "leverage", "warning"
    elif net_income is not None and net_income > 0:
        key, tone = "stable_profit", "neutral"
    else:
        key, tone = "mixed", "neutral"
    return copy[language][key], tone


def _ai_report(issuer: dict[str, Any], standard: str, period: str | None, scope: str, lang: str) -> dict[str, Any]:
    snapshot = financials.financial_snapshot(issuer, standard, period, scope)
    values = {item["metric"]: item for item in snapshot["observations"]}
    available = {key: item["normalized"] for key, item in values.items() if item["normalized"] is not None}
    required = {"revenue", "net_income", "net_margin_pct", "debt_ratio_pct", "roe_pct"}
    sufficient = len(required & set(available)) >= 4
    refs = [
        {"metric": key, "raw": item["raw"], "value": item["normalized"], "period": item["period"], "source": item["source"]}
        for key, item in values.items() if item["normalized"] is not None
    ]
    if not sufficient:
        text = (
            f"За период {snapshot.get('period') or '—'} доступен сокращённый отчёт по {standard.upper()}: подтверждённых показателей недостаточно для полного заключения. "
            "Отсутствующие значения не заменены нулями и не восстановлены предположениями.\n\n"
            "Сопоставление с другим стандартом в этот текст не включено. Для полного отчёта необходим исходный документ с выручкой, прибылью, балансом и показателями рентабельности."
            if lang == "ru" else
            f"A shortened {standard.upper()} report is available for {snapshot.get('period') or '—'} because too few metrics are traceable. Missing values were not replaced by zero or estimates.\n\n"
            "No other reporting standard is mixed into this text. A complete source document with income, balance-sheet and profitability figures is required for the full report."
        )
        paragraphs = text.split("\n\n")
        reason = "insufficient_traceable_metrics"
    else:
        n = lambda key: _fmt_number(available.get(key), lang)
        if lang == "ru":
            paragraphs = [
                f"Отчёт относится только к {standard.upper()} за {snapshot['period']} и уровню {scope}. Он сформирован из одного воспроизводимого снимка источников; показатели другого стандарта, другого периода или уровня консолидации в расчёты не включены. Данные позволяют оценить доходы, прибыль, баланс, рентабельность и основные ограничения, но не являются персональной инвестиционной рекомендацией.",
                f"Выручка за выбранный период составила {n('revenue')} тыс. сум, чистая прибыль — {n('net_income')} тыс. сум. Изменение выручки относительно сопоставимого периода равно {n('revenue_growth_pct')}%, изменение чистой прибыли — {n('net_income_growth_pct')}%. Сравнение выполнено строго с {snapshot.get('previous_comparable_period') or 'недоступным сопоставимым периодом'}; отсутствие базы не интерпретируется как нулевая динамика.",
                f"Чистая маржа составляет {n('net_margin_pct')}%. Валовая прибыль равна {n('gross_profit')} тыс. сум, операционная прибыль — {n('operating_income')} тыс. сум. Эти величины описывают структуру раскрытого результата, однако без примечаний к отчётности нельзя надёжно отделить устойчивые операции от разовых эффектов, переоценок или изменений учётной политики.",
                f"Обязательства составляют {n('total_liabilities')} тыс. сум при активах {n('total_assets')} тыс. сум и капитале {n('total_equity')} тыс. сум. Доля обязательств в активах равна {n('debt_ratio_pct')}%, коэффициент текущей ликвидности — {n('current_ratio')}. Для банков и других финансовых организаций эти показатели читаются по отраслевой методике и не заменяют анализ регуляторного капитала, фондирования и качества активов.",
                f"Рентабельность капитала равна {n('roe_pct')}%, рентабельность активов — {n('roa_pct')}%. Денежные средства на отчётную дату составляют {n('cash')} тыс. сум. Положительное значение прибыли само по себе не доказывает высокое качество денежного потока: в доступном слое нет полной сверки CFO, CAPEX и свободного денежного потока, поэтому такой вывод здесь не делается.",
                "Сильной стороной набора данных является трассируемость показателей до конкретного периода и документа, а также отдельное хранение исходных и расчётных значений. Положительная динамика отмечается только там, где существует сопоставимая база. Значения рентабельности и маржи показываются вместе с периодом, поэтому более старый коэффициент не выдаётся за характеристику текущего квартала.",
                "Основные риски заключаются в возможной неполноте раскрытия, редких рыночных сделках, разнице между оперативной НСБУ и годовой МСФО, а также в отсутствии части отраслевых KPI. Аномалия является поводом для проверки первичного документа, а не обвинением. Итоговый вывод ограничен фактическим состоянием отчётности: перед сравнением с другими эмитентами необходимо сохранить тот же период, стандарт, scope, валюту и отраслевую методику.",
                "Методика отчёта намеренно консервативна. Каждое число берётся из наблюдения со ссылкой на источник, единицей измерения и собственным периодом; расчётные показатели содержат формулу. Пропуск остаётся пропуском, поэтому недостаточная отчётность не улучшает и не ухудшает результат искусственно. Рыночная цена обновляется отдельно от фундаментального текста и не создаёт новую версию этого заключения. Новость также не меняет финансовый факт без первичного документа. Если эмитент опубликует restatement, новую квартальную НСБУ, годовую МСФО, аудиторское мнение или существенное корпоративное событие, снимок и версия отчёта должны быть пересчитаны. До такого обновления вывод следует читать вместе со статусами свежести обоих стандартов, датой последней сделки и перечисленными ограничениями данных. Рейтинг строится только по сопоставимым значениям, пропуски не получают искусственно низкое место, а percentile рассчитывается минимум для трёх объектов. Это сохраняет воспроизводимость анализа и позволяет проверить любой вывод без обращения к предположениям модели.",
            ]
        elif lang == "uz":
            paragraphs = [
                f"Ushbu hisobot faqat {snapshot['period']} davri uchun {standard.upper()} standarti va {scope} darajasiga tegishli. U bitta qayta tiklanadigan manba suratidan tuzilgan; boshqa standart, davr yoki konsolidatsiya darajasidagi raqamlar hisobga qo‘shilmagan. Mavjud ma’lumot daromad, foyda, balans, rentabellik va asosiy cheklovlarni faktlar asosida ko‘rib chiqishga yetadi, ammo bu shaxsiy investitsiya tavsiyasi emas.",
                f"Tanlangan davrda tushum {n('revenue')} ming so‘m, sof foyda esa {n('net_income')} ming so‘m bo‘lgan. Tushumning solishtirma davrga nisbatan o‘zgarishi {n('revenue_growth_pct')}%, sof foydaning o‘zgarishi {n('net_income_growth_pct')}%ni tashkil etadi. Solishtirish aynan {snapshot.get('previous_comparable_period') or 'mavjud bo‘lmagan solishtirma davr'} bilan bajarilgan; baza yo‘q bo‘lsa, o‘sish nol deb ko‘rsatilmaydi.",
                f"Sof marja {n('net_margin_pct')}%ni tashkil etadi. Yalpi foyda {n('gross_profit')} ming so‘m, operatsion foyda {n('operating_income')} ming so‘m. Bu qiymatlar e’lon qilingan natijaning tuzilishini ko‘rsatadi, biroq to‘liq izohlar bo‘lmasa, barqaror operatsiyalarni bir martalik ta’sirlar, qayta baholash yoki hisob siyosatidagi o‘zgarishlardan ishonchli ajratib bo‘lmaydi.",
                f"Majburiyatlar {n('total_liabilities')} ming so‘m, aktivlar {n('total_assets')} ming so‘m va kapital {n('total_equity')} ming so‘m. Majburiyatlarning aktivlardagi ulushi {n('debt_ratio_pct')}%, joriy likvidlik koeffitsiyenti {n('current_ratio')}. Banklar va boshqa moliyaviy tashkilotlarda bu raqamlar alohida tarmoq usulida talqin qilinadi hamda regulyativ kapital, moliyalashtirish va aktivlar sifatini tahlil qilish o‘rnini bosmaydi.",
                f"Kapital rentabelligi {n('roe_pct')}%, aktivlar rentabelligi {n('roa_pct')}%. Hisobot sanasidagi pul mablag‘lari {n('cash')} ming so‘m. Ijobiy buxgalteriya foydasi pul oqimining yuqori sifatini o‘z-o‘zidan isbotlamaydi: tekshirilgan qatlamda CFO, CAPEX va erkin pul oqimini to‘liq solishtirish uchun barcha kirish ma’lumotlari yo‘q, shu sababli bunday xulosa chiqarilmagan.",
                "Ma’lumotlar to‘plamining kuchli tomoni — ko‘rsatkichlarning aniq davr va hujjatgacha kuzatilishi, shuningdek dastlabki hamda hisoblangan qiymatlarning alohida saqlanishidir. Ijobiy yoki salbiy yo‘nalish faqat solishtirma baza mavjud joyda qayd etiladi. Rentabellik va marja o‘z davri bilan birga beriladi, shuning uchun eski yillik koeffitsiyent joriy chorak holati sifatida taqdim etilmaydi.",
                "Asosiy xavflar oshkor etishning to‘liq bo‘lmasligi, bozordagi bitimlarning kamligi, tezkor NSBU bilan yillik IFRS o‘rtasidagi farq va ayrim tarmoq KPIlarining mavjud emasligidir. Anomaliya birlamchi hujjatni tekshirish uchun signal bo‘lib, avtomatik ayblov emas. Boshqa emitentlar bilan taqqoslashda davr, standart, scope, valyuta va tarmoq metodikasi bir xil saqlanishi kerak.",
                "Hisobot metodikasi ataylab ehtiyotkor tuzilgan. Har bir raqam manba, o‘lchov birligi va o‘z davriga ega kuzatuvdan olinadi; hisoblangan ko‘rsatkich formulani saqlaydi. Yetishmagan qiymat nolga yoki taxminga aylantirilmaydi. Bozor narxi fundamental matndan alohida yangilanadi va o‘zi yangi versiya yaratmaydi. Yangilik ham birlamchi hujjatsiz moliyaviy faktni o‘zgartirmaydi. Restatement, yangi choraklik NSBU, yillik IFRS, auditor fikri yoki muhim korporativ voqea paydo bo‘lsa, manba surati va hisobot versiyasi qayta hisoblanadi. Ungacha xulosa ikkala standartning yangilik holati, oxirgi bitim sanasi va ko‘rsatilgan cheklovlar bilan birga o‘qilishi kerak. Reyting faqat solishtiriladigan qiymatlar uchun hisoblanadi; ma’lumot yetishmasa obyekt past o‘rin bilan jazolanmaydi. Percentil kamida uchta obyekt bo‘lgandagina beriladi, bir xil qiymatlar esa bir xil o‘rinni oladi. Har bir cheklov API javobida alohida ogohlantirish sifatida qoladi va jadvaldan oldin mijozga ham uzatiladi. Shu yondashuv tahlilni qayta tiklash, har bir xulosani model taxminlarisiz tekshirish va mustaqil auditni osonlashtirish imkonini beradi.",
            ]
        else:
            paragraphs = [
                f"This report covers only {standard.upper()} for {snapshot['period']} at {scope} scope. It is generated from one reproducible source snapshot; figures from another standard, period or consolidation level are excluded. The available data supports a factual review of income, profit, balance-sheet structure and profitability, but it is not a personalized investment recommendation.",
                f"Revenue was {n('revenue')} thousand UZS and net income was {n('net_income')} thousand UZS. Revenue changed by {n('revenue_growth_pct')}% and net income changed by {n('net_income_growth_pct')}% against {snapshot.get('previous_comparable_period') or 'an unavailable comparable period'}. A missing comparison base is not shown as zero growth.",
                f"Net margin was {n('net_margin_pct')}%. Gross profit was {n('gross_profit')} thousand UZS and operating income was {n('operating_income')} thousand UZS. These figures describe the disclosed result, but the current layer cannot reliably separate recurring operations from one-off effects or accounting changes without the complete notes.",
                f"Liabilities were {n('total_liabilities')} thousand UZS against assets of {n('total_assets')} thousand UZS and equity of {n('total_equity')} thousand UZS. Liabilities represented {n('debt_ratio_pct')}% of assets and the current ratio was {n('current_ratio')}. Financial institutions require their sector method; these ratios do not replace capital, funding or asset-quality analysis.",
                f"Return on equity was {n('roe_pct')}% and return on assets was {n('roa_pct')}%. Cash at the reporting date was {n('cash')} thousand UZS. Positive accounting profit does not prove cash-flow quality, and no conclusion about CFO, CAPEX or free cash flow is made where the verified layer does not contain those inputs.",
                "A strength of this result is traceability to a stated period and source document, with reported and calculated values kept distinct. Direction is described only when a comparable base exists. Profitability ratios retain their own period, so an older annual ratio is not presented as a current-quarter fact.",
                "The principal limitations are incomplete disclosure, potentially infrequent market trading, differences between quarterly NSBU and annual IFRS, and unavailable sector-specific KPIs. An anomaly is a prompt to inspect the primary document, not an accusation. Any peer comparison should keep period, standard, scope, currency and sector methodology constant.",
                "The report uses a deliberately conservative method. Every number comes from an observation carrying its source, unit and own reporting period, while calculated values retain their formula. A missing value remains missing, so incomplete disclosure cannot improve or weaken the result artificially. Market price updates separately from the fundamental text and does not create a new version by itself. A news item likewise cannot alter a financial fact without a primary document. A restatement, new quarterly NSBU filing, annual IFRS report, audit opinion or material corporate event requires a new source snapshot and report version. Until then, this conclusion should be read together with the freshness state of both standards, the latest trade date and the listed data limitations. This design keeps the analysis reproducible and makes each factual conclusion independently checkable without relying on assumptions made by a language model.",
            ]
        text = "\n\n".join(paragraphs)
        reason = None
    headline, headline_tone = _ai_report_headline(issuer, available, sufficient, lang)
    version_key = {
        "issuer": issuer["id"], "standard": standard, "period": snapshot.get("period"),
        "scope": scope, "lang": lang, "template": financials.SECTOR_TEMPLATES["nonbank"]["version"],
        "source_snapshot_hash": snapshot["source_snapshot_hash"], "text": text,
    }
    return {
        "ok": True,
        "issuer": {key: issuer[key] for key in ("id", "ticker", "name")},
        "standard": standard,
        "period": snapshot.get("period"),
        "scope": scope,
        "language": lang,
        "status": "complete" if sufficient else "shortened",
        "shortened_reason": reason,
        "paragraph_count": len(paragraphs),
        "word_count": len(text.split()),
        "paragraphs": paragraphs,
        "text": text,
        "headline": headline,
        "headline_tone": headline_tone,
        "number_references": refs,
        "source_snapshot_hash": snapshot["source_snapshot_hash"],
        "version": financials.snapshot_hash(version_key),
        "generated_at": financials.now().isoformat(),
        "disclaimer": "Information only; not a personalized investment recommendation.",
    }


def _blocked_line(issuer: dict[str, Any], snapshot: dict[str, Any], lang: str) -> dict[str, Any] | None:
    """The dated snapshot and the one reason a blocked filing is not analysed."""
    from financial_analysis.sector_narrative import blocked_text
    from financial_analysis.sector_validation import validate_filing
    try:
        filing = validate_filing(snapshot, issuer, lang, financials.now().date(), None, financials.period_label(snapshot.get('period'), lang))
    except Exception:
        logging.getLogger(__name__).warning("Blocked snapshot unavailable for %s", issuer.get("ticker"), exc_info=True)
        return None
    if filing.publishable:
        return None
    text, snapshot_line, reason = blocked_text(filing)
    return {'text': text, 'snapshot': snapshot_line, 'reason': reason}


def _published_analysis(issuer: dict[str, Any], standard: str, lang: str, period: str | None, scope: str = 'separate') -> dict[str, Any] | None:
    """The issuer's published six-block analysis for this period, if any."""
    try:
        from reporting import store
        report = store.latest_publication(issuer["id"], lang, standard, scope)
    except Exception:
        logging.getLogger(__name__).warning("Published analysis unavailable for %s", issuer.get("ticker"), exc_info=True)
        return None
    if not report or report.get("scope", "separate") != scope or report.get("narrative_structure") != "six-blocks-v1" or report.get("period") != period or not report.get("card_text"):
        return None
    return report


def _sector_ai_report(issuer: dict[str, Any], standard: str, period: str | None, scope: str, lang: str) -> dict[str, Any]:
    from catalogue.read_batch import scope as read_scope
    from reporting.reads import read_report
    with read_scope():
        return read_report(issuer, standard, period, scope, lang)

@router.get("/issuers/{issuer_id}/profile")
def issuer_profile(issuer_id: str) -> dict[str, Any]:
    issuer = financials.resolve_issuer(issuer_id)
    snapshot = financials.financial_snapshot(issuer, "nsbu", None, "separate")
    quote, trade = financials.quote_and_trade(issuer)
    events = _events(issuer)
    bond_rows = _issuer_bonds(issuer)
    dividend_rows = dividends.read_snapshot(issuer["ticker"])
    observations = {item["metric"]: item for item in snapshot["observations"]}
    key_metrics = [observations[key] for key in DEFAULT_ISSUER_METRICS if key in observations][:8]
    return {
        "ok": True,
        "api_version": API_VERSION,
        "issuer": {key: issuer[key] for key in ("id", "ticker", "tickers", "isin", "name", "sector")},
        "market": {
            "last_price": quote.get("close_price"),
            "last_trade_date": quote.get("trade_date"),
            "turnover": trade.get("total_value") or quote.get("turnover"),
            "trade_count": trade.get("trade_count"),
            "source": "UZSE catalog",
        },
        "report_freshness": [financials.freshness_one(issuer, "nsbu"), financials.freshness_one(issuer, "ifrs")],
        "key_metrics": key_metrics,
        "dividends": {"count": len(dividend_rows), "latest": dividend_rows[0] if dividend_rows else None},
        "events": events[:8],
        "bonds": {"count": len(bond_rows), "items": bond_rows[:5]},
        "risks": _risk_flags(snapshot, quote),
        "source_snapshot_hash": snapshot["source_snapshot_hash"],
    }


@router.get("/issuers/{issuer_id}/report-freshness")
def issuer_report_freshness(issuer_id: str) -> dict[str, Any]:
    issuer = financials.resolve_issuer(issuer_id)
    return {"ok": True, "issuer_id": issuer["id"], "ticker": issuer["ticker"], "layers": [financials.freshness_one(issuer, "nsbu"), financials.freshness_one(issuer, "ifrs")]}


@router.get('/issuers/{issuer_id}/financial-analysis')
def issuer_financial_analysis(issuer_id: str, standard: Literal['nsbu', 'ifrs']=Query(...), period: str | None=Query(default=None, pattern='^\\d{4}(?:Q[1-4])?$'), scope: Literal['separate', 'consolidated']='separate') -> dict[str, Any]:
    return {'ok': True, 'api_version': API_VERSION, **financials.financial_snapshot(financials.resolve_issuer(issuer_id), standard, period, scope)}


@router.get('/issuers/{issuer_id}/ai-report', dependencies=[Depends(http.fresh_for(300))])
def issuer_ai_report(issuer_id: str, standard: Literal['nsbu', 'ifrs']=Query(...), period: str | None=Query(default=None, pattern='^\\d{4}(?:Q[1-4])?$'), scope: Literal['separate', 'consolidated']='separate', lang: Literal['ru', 'uz', 'en']='ru', summary: bool=False, version: str | None=Query(default=None, min_length=1, max_length=200, pattern='^[A-Za-z0-9_-]+$')) -> dict[str, Any]:
    issuer = financials.resolve_issuer(issuer_id)
    if isinstance(version, str):
        from reporting.links import LinkUnavailable, pinned
        try:
            return pinned(issuer, standard, period, scope, lang, version, summary=summary)
        except LinkUnavailable as exc:
            raise HTTPException(status_code=exc.status, detail={"code": exc.code}) from None
    if not summary:
        return _sector_ai_report(issuer, standard, period, scope, lang)
    snapshot = financials.financial_snapshot(issuer, standard, period, scope)
    values = {item['metric']: item for item in snapshot['observations']}
    normalized = {key: item['normalized'] for key, item in values.items() if item['normalized'] is not None}
    organization_type = snapshot.get('organization_type')
    if organization_type in {'commodity_exchange', 'insurance'}:
        required = {'revenue', 'net_income', 'total_assets', 'total_equity', 'total_liabilities'}
        available = required.issubset(normalized)
    elif organization_type in {'bank', 'microfinance_bank', 'microfinance'}:
        required = {'revenue', 'net_income', 'total_assets', 'total_equity'}
        available = required.issubset(normalized)
    else:
        required = {'revenue', 'net_income', 'net_margin_pct', 'debt_ratio_pct', 'roe_pct'}
        available = len(required & set(normalized)) >= 4
    quality = snapshot.get('quality', {})
    quality_blockers = [item for item in quality.get('data_quality', []) if item.get('severity') == 'blocking']
    blocking_quality = [item for item in quality_blockers if not (organization_type == 'commodity_exchange' and item.get('code') == 'SECTOR_TEMPLATE_MISSING')]
    commodity_override_only = organization_type == 'commodity_exchange' and bool(quality_blockers) and (not blocking_quality)
    available = bool(snapshot.get('period')) and available and (not blocking_quality) and (quality.get('verification_status') != 'blocked' or commodity_override_only)
    headline, headline_tone = _ai_report_headline(issuer, normalized, available, lang)
    card_text, verdict_line = headline, None
    blocked = None if available else _blocked_line(issuer, snapshot, lang)
    if blocked:
        headline, headline_tone = blocked['text'], 'neutral'
        card_text = headline
    published = _published_analysis(issuer, standard, lang, snapshot.get('period'), scope)
    if published:
        # The card shows the analysis's own headline and verdict, the same
        # line the full report opens with, not a second wording of it.
        available = True
        headline, headline_tone = published['headline'], published['headline_tone']
        card_text, verdict_line = published['card_text'], published.get('verdict_line')
    result = {'ok': True, 'issuer': {key: issuer[key] for key in ('id', 'ticker', 'name')}, 'standard': standard, 'period': snapshot.get('period'), 'period_label': financials.period_label(snapshot.get('period'), lang), 'scope': scope, 'language': lang, 'status': 'available' if available else 'quality_blocked', 'content_status': 'complete' if available else 'shortened', 'headline': headline, 'headline_tone': headline_tone, 'verdict_line': verdict_line, 'card_text': card_text, 'short_summary': card_text, 'card_word_count': len(str(card_text or '').split()), 'deferred_full_report': available, 'availability': {'reason_code': 'available' if available else 'quality_blocked', 'last_source_period': snapshot.get('period'), 'last_successful_period': snapshot.get('period') if available else None, 'next_action': None, 'snapshot_text': (blocked or {}).get('snapshot'), 'reason_text': (blocked or {}).get('reason')}, 'source_snapshot_hash': snapshot.get('source_snapshot_hash')}
    if not available and not snapshot.get('current_values'):
        from catalogue.sources import cached_report_excel_data
        from sector_report_service import public_report, sector_report
        filing = sector_report(issuer, standard, period, scope, lang, persist=False, source_reader=cached_report_excel_data)
        if filing.get('status') == 'no_source':
            history = public_report(filing).get('ratios', [])
            if history:
                result.update(status='no_source', ratios=history)
                result['availability']['reason_code'] = 'no_source'
    return result



@router.get("/issuers/{issuer_id}/credit-profile")
def issuer_credit_profile(issuer_id: str, standard: Literal["nsbu", "ifrs"] = "nsbu", period: str | None = None) -> dict[str, Any]:
    issuer = financials.resolve_issuer(issuer_id)
    report = _sector_ai_report(issuer, standard, period, "separate", "ru")
    return {
        "ok": True, "issuer": report["issuer"], "standard": report["standard"],
        "period": report["period"], "status": report["status"],
        **report["credit_profile"], "bonds": _issuer_bonds(issuer),
        "data_quality": report["data_quality"], "source_snapshot_hash": report["source_snapshot_hash"],
    }


@router.get("/issuers/{issuer_id}/events")
def issuer_events(issuer_id: str, limit: int = Query(default=50, ge=1, le=200)) -> dict[str, Any]:
    issuer = financials.resolve_issuer(issuer_id)
    items = _events(issuer)[:limit]
    return {"ok": True, "issuer_id": issuer["id"], "ticker": issuer["ticker"], "count": len(items), "items": items}


@router.get("/issuers/{issuer_id}/bonds")
def issuer_bonds(issuer_id: str) -> dict[str, Any]:
    issuer = financials.resolve_issuer(issuer_id)
    items = _issuer_bonds(issuer)
    if items:
        report = _sector_ai_report(issuer, "nsbu", None, "separate", "ru")
        for item in items:
            item.update(issuer_analysis_id=report["financial_snapshot_id"], financial_as_of=report["financial_as_of"])
    return {"ok": True, "issuer_id": issuer["id"], "ticker": issuer["ticker"], "count": len(items), "items": items}


@router.post("/comparisons", status_code=201)
def create_comparison(
    payload: ComparisonRequest,
    current_user: identity_users.WebUser = Depends(auth_access._require_user),
) -> dict[str, Any]:
    if not auth_limits._rate_limiter.allow(
        f"comparison:{current_user.id}", COMPARISON_RATE_LIMIT_PER_MINUTE, 60.0,
    ):
        raise HTTPException(status_code=429, detail="Too many comparison requests — try again in a minute")
    return _comparison_run(payload)


@router.get("/comparisons/{run_id}")
def get_comparison(run_id: str) -> dict[str, Any]:
    return _load_run(run_id)


@router.get("/comparisons/{run_id}/table")
def get_comparison_table(run_id: str) -> dict[str, Any]:
    run = _load_run(run_id)
    return {"ok": True, "run_id": run_id, "snapshot_hash": run["snapshot_hash"], "warnings": run["warnings"], "table": run["table"]}


@router.get("/comparisons/{run_id}/charts")
def get_comparison_charts(run_id: str) -> dict[str, Any]:
    run = _load_run(run_id)
    return {"ok": True, "run_id": run_id, "snapshot_hash": run["snapshot_hash"], "charts": run["charts"]}


@router.get("/comparisons/{run_id}/summary")
def get_comparison_summary(run_id: str) -> dict[str, Any]:
    run = _load_run(run_id)
    return {"ok": True, "run_id": run_id, "snapshot_hash": run["snapshot_hash"], "summary": run["summary"]}


@router.get("/comparisons/{run_id}/export.csv")
def export_comparison_csv(run_id: str) -> Response:
    run = _load_run(run_id)
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["run_id", "snapshot_hash", "object_id", "metric", "raw", "normalized", "rank", "percentile", "unit", "period", "standard", "source"])
    for column in run["table"]["columns"]:
        for item in column["values"]:
            writer.writerow([
                run_id, run["snapshot_hash"], item["object_id"], column["metric"], item["raw"], item["normalized"], item["rank"], item["percentile"], column["unit"], item["period"], item["standard"], financials.canonical(item["source"]),
            ])
    return Response(
        content="\ufeff" + output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="comparison-{run_id}.csv"'},
    )


def _comparison_pdf(run: dict[str, Any]) -> bytes:
    try:
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.styles import getSampleStyleSheet
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    except ImportError as exc:
        raise HTTPException(status_code=503, detail="PDF renderer is unavailable") from exc
    buffer = io.BytesIO()
    styles = getSampleStyleSheet()
    story = [Paragraph("Issuer comparative analysis", styles["Title"]), Paragraph(f"Run {run['run_id']} · snapshot {run['snapshot_hash']}", styles["Normal"]), Spacer(1, 8)]
    objects = run["objects"]
    header = ["Metric"] + [row.get("ticker") or row["id"] for row in objects]
    data = [header]
    for column in run["table"]["columns"]:
        values = {item["object_id"]: item["raw"] for item in column["values"]}
        data.append([f"{column['label']} ({column['unit']})"] + [values.get(row["id"]) if values.get(row["id"]) is not None else "—" for row in objects])
    table = Table(data, repeatRows=1)
    table.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e2e8f0")), ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#cbd5e1")), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story.extend([table, Spacer(1, 10), Paragraph(run["summary"]["text"] or "No comparable leaders.", styles["BodyText"]), Spacer(1, 8), Paragraph("Information only; not a personalized investment recommendation.", styles["Italic"])])
    SimpleDocTemplate(buffer, pagesize=landscape(A4), title=f"comparison-{run['run_id']}").build(story)
    return buffer.getvalue()


@router.get("/comparisons/{run_id}/report.pdf")
def export_comparison_pdf(run_id: str) -> Response:
    run = _load_run(run_id)
    return Response(
        content=_comparison_pdf(run),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="comparison-{run_id}.pdf"'},
    )
