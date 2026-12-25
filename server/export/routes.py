"""GET /api/export/v1/*: everything the verdict project reads, and all it can do here."""
from __future__ import annotations

from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

import catalogue.market_store as market_store
from server.export import company, market, portfolio
from server.export.access import require_export_key

CONTRACT = "uzstock-export-v1"
MAX_TICKERS = 25

router = APIRouter(prefix="/api/export/v1", dependencies=[Depends(require_export_key)])


def _answer(items: list[dict[str, Any]]) -> dict[str, Any]:
    latest = market_store.latest_session_date()
    return {"contract": CONTRACT, "as_of": latest.isoformat() if latest else None, "items": items}


def _tickers(tickers: str) -> list[str]:
    wanted = list(dict.fromkeys(t.strip().upper() for t in tickers.split(",") if t.strip()))
    if not 1 <= len(wanted) <= MAX_TICKERS:
        raise HTTPException(status_code=400, detail=f"Ask for 1 to {MAX_TICKERS} tickers")
    return wanted


@router.get("/status")
def export_status() -> dict[str, Any]:
    return _answer(company.status())


@router.get("/securities")
def export_securities() -> dict[str, Any]:
    return _answer(market.securities())


@router.get("/prices/daily")
def export_daily_prices(tickers: str, since: date | None = None) -> dict[str, Any]:
    return _answer(market.daily(_tickers(tickers), since))


@router.get("/prices/hourly")
def export_hourly_prices(tickers: str, since: date | None = None) -> dict[str, Any]:
    return _answer(market.hourly(_tickers(tickers), since))


@router.get("/splits")
def export_splits() -> dict[str, Any]:
    return _answer(market.splits())


@router.get("/fundamentals")
def export_fundamentals(tickers: str) -> dict[str, Any]:
    return _answer(company.fundamentals(_tickers(tickers)))


@router.get("/multiples")
async def export_multiples() -> dict[str, Any]:
    return _answer(await company.multiples())


@router.get("/dividends")
def export_dividends() -> dict[str, Any]:
    return _answer(company.dividends())


@router.get("/banks")
def export_banks() -> dict[str, Any]:
    return _answer(company.banks())


@router.get("/events")
def export_events() -> dict[str, Any]:
    return _answer(company.events())


@router.get("/portfolio")
def export_portfolio() -> dict[str, Any]:
    return _answer(portfolio.trades())
