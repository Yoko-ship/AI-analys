from __future__ import annotations

import os
import server.catalog.analysis as catalog_analysis
import server.catalog.service as catalog_service

from company_industries import display_sector
from company_catalog import COMPANY_CATALOG
from company_catalog import COMPANY_SECTORS
from fastapi import APIRouter
from fastapi import Depends
from fastapi import HTTPException
from fastapi import Header
from fastapi import Request
from fastapi.responses import Response
from functools import partial
from pydantic import BaseModel
from pydantic import Field
from pydantic import field_validator
from typing import Any
from typing import Literal
import asyncio
import company_imports
import functools
import openinfo_collector as openinfo_collector
import collectors.openinfo.documents as collectors_openinfo_documents
import provenance
import reports_catalog as catalog_store
import catalogue.settings as catalogue_settings
import catalogue.facts as catalogue_facts
import catalogue.filings as catalogue_filings
import catalogue.market_store as catalogue_market_store
import catalogue.settings as catalogue_settings
import catalogue.storage as catalogue_storage
import catalogue.sync as catalogue_sync
import requests
import securities_catalog as securities_store
import server.auth.access as auth_access
import server.auth.limits as auth_limits
import server.catalog.jobs as catalog_jobs
import server.http as http
import server.market.board as market_board
import server.market.dates as market_dates
import server.settings as settings
import web_auth as identity
import identity.users as identity_users
import identity.users as identity_users


router = APIRouter()


class CatalogSyncRequest(BaseModel):
    ticker: str | None = Field(default=None, max_length=40)
    force: bool = False


class AdminCompanyApproveRequest(BaseModel):
    company_name: str | None = Field(default=None, max_length=240)
    org_id: str | None = Field(default=None, max_length=80)
    isin: str | None = Field(default=None, max_length=20)
    sector: str | None = Field(default=None, max_length=40)
    logo_url: str | None = Field(default=None, max_length=1000)
    security_type: str | None = Field(default=None, max_length=40)
    share_type: str | None = Field(default=None, max_length=40)
    review_note: str | None = Field(default=None, max_length=2000)
    sync: bool = True


class AdminCompanyRejectRequest(BaseModel):
    note: str | None = Field(default=None, max_length=2000)


class AdminCompanyVisibilityRequest(BaseModel):
    visible: bool


def _annual_quarter(value: Any) -> Any:
    """An annual report is quarter 0; clients also send it as null or 4.

    The catalogue lists an annual filing with quarter 0, openinfo's cumulative
    fourth quarter is the same twelve months, and a client that leaves the
    field empty means the annual. Refusing those with a 422 (UZNGP's annual
    arrived as quarter=null) helped nobody.
    """
    if value is None or value == "":
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        return value
    return 0 if number == 4 else number


class CatalogAnalyzeRequest(BaseModel):
    ticker: str = Field(..., min_length=1, max_length=40)
    year: int = Field(..., ge=2000, le=2100)
    quarter: int = Field(default=0, ge=0, le=3)
    form: Literal["NSBU", "MSFO", "Audition"] = "NSBU"
    analysis_type: str = Field(default="financial", max_length=40)
    language: Literal["ru", "en", "uz"] = "ru"
    # Used by the quarter_compare / annual_compare / multi_company modes. These
    # fields used to sit on the Admin* models by mistake, so all three modes
    # died with AttributeError → HTTP 500 on every request.
    compare_ticker: str | None = Field(default=None, max_length=40)
    compare_year: int | None = Field(default=None, ge=2000, le=2100)
    compare_quarter: int | None = Field(default=None, ge=0, le=3)

    @field_validator("quarter", mode="before")
    @classmethod
    def _quarter(cls, value: Any) -> Any:
        value = _annual_quarter(value)
        return 0 if value is None else value

    @field_validator("compare_quarter", mode="before")
    @classmethod
    def _compare_quarter(cls, value: Any) -> Any:
        return _annual_quarter(value)


@router.get("/api/companies", dependencies=[Depends(http.fresh_for(300))])
async def api_companies() -> dict[str, Any]:
    # Static entries remain the migration fallback; companies approved in the
    # admin import flow override them and append newly discovered tickers.  This
    # is the list used by search and AI analysis, so approval becomes visible
    # without editing company_catalog.py or redeploying the application.
    approved = await asyncio.get_running_loop().run_in_executor(
        None, company_imports.approved_metadata_map)
    companies: dict[str, dict[str, Any]] = {
        ticker.upper(): {
            "company_name": name,
            "ticker": ticker.upper(),
            "sector": display_sector(ticker, COMPANY_SECTORS.get(ticker.upper(), "other"), name),
            "logo": securities_store.resolve_logo(ticker, settings.COMPANY_LOGOS) or "",
        }
        for name, ticker in COMPANY_CATALOG.items()
    }
    for ticker, item in approved.items():
        companies[ticker] = {
            "company_name": item.get("company_name") or ticker,
            "ticker": ticker,
            "sector": display_sector(ticker, item.get("sector") or "other", item.get("company_name")),
            "logo": item.get("logo_url") or companies.get(ticker, {}).get("logo", ""),
        }
    return {
        "ok": True,
        "count": len(companies),
        "companies": sorted(companies.values(), key=lambda item: item["ticker"]),
    }


@router.get("/api/periods")
async def api_periods(company: str) -> dict[str, Any]:
    """Return the available annual years and quarterly periods for a specific company.

    Each company on openinfo.uz publishes its own reports independently. This endpoint
    fetches the actual published records so the frontend shows only periods that exist,
    not a static global list.
    """
    if not company or not company.strip():
        raise HTTPException(status_code=400, detail="company is required")
    try:
        loop = asyncio.get_running_loop()
        result = await loop.run_in_executor(None, partial(collectors_openinfo_documents.get_company_periods, company.strip()))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"OpenInfo request failed: {exc}") from exc
    except Exception as exc:
        http.logger.exception("Periods fetch failed for %s", company)
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return http._json_safe(result)


@router.get("/api/catalog/reports/summary")
def api_catalog_reports_summary(request: Request) -> Response:
    """Counters AND the issuer list from ONE query (Дополнение 1 §Б.5).

    The header said 85 companies and the list returned 73 because they were two
    queries nobody compared. Reading both from the same statement makes them
    unable to disagree, and the catalog's own age is a stated fact rather than a
    date the reader has to subtract from today.
    """
    payload = provenance.summary()
    payload["ok"] = True
    return http._etag_json(request, payload, max_age=120)


@router.get("/api/catalog/reports/{report_id}")
def api_catalog_report(report_id: int) -> dict[str, Any]:
    """One report: its parse state, the figures taken from it, and why it was
    rejected if it was. `used_by` answers the reverse question — is this report
    behind a number we publish?"""
    row = provenance.report(report_id)
    if not row:
        raise HTTPException(status_code=404, detail="report not found")
    return http._json_safe({"ok": True, **row})


@router.get("/api/catalog/reports/queue")
def api_catalog_queue(limit: int = 200,
                            _: None = Depends(auth_access._require_admin)) -> dict[str, Any]:
    """What has not been parsed — a work queue, not a shelf of links."""
    rows = provenance.queue(max(1, min(limit, 1000)))
    return http._json_safe({"ok": True, "count": len(rows), "items": rows})


@router.get("/api/coverage")
async def api_coverage() -> dict[str, Any]:
    """Data-coverage report: for every listed security, which datasets are filled.

    Shows price / volume / financials / reports coverage + resolution status and
    any sync error per ticker, plus a per-dataset summary — so gaps are visible
    and actionable instead of silent (ТЗ scalable-pipeline observability).

    Reports on the board we actually serve, not on the raw /stocks mirror: reading
    the mirror made this report blind to every security outside its fixed universe,
    which is to say blind to precisely the gap it exists to surface.
    """
    loop = asyncio.get_running_loop()
    try:
        shares, bonds = await asyncio.gather(market_board._build_board("stock"), market_board._build_board("bond"))
        stocks = list(shares.get("stocks") or []) + list(bonds.get("stocks") or [])
    except Exception as exc:
        http.logger.exception("coverage: board build failed")
        raise HTTPException(status_code=502, detail="Could not load the securities feed") from exc

    coverage = await loop.run_in_executor(None, catalogue_facts.get_catalog_coverage)

    items: list[dict[str, Any]] = []
    counts = {"price": 0, "volume": 0, "financials": 0, "financial_history": 0, "reports": 0, "resolved": 0}
    for stock in stocks:
        ticker = str(stock.get("ticker") or "").upper()
        cov = coverage.get(ticker, {})
        has_price = bool(stock.get("last_price") or stock.get("close_price"))
        has_volume = bool(stock.get("volume"))
        has_fin = bool(cov.get("has_financials"))
        has_reports = int(cov.get("reports") or 0) > 0
        resolved = bool(cov.get("org_id"))
        counts["price"] += has_price
        counts["volume"] += has_volume
        counts["financials"] += has_fin
        counts["financial_history"] += (cov.get("financial_history") or {}).get("status") == "COLLECTED"
        counts["reports"] += has_reports
        counts["resolved"] += resolved
        items.append({
            "ticker": ticker,
            "name": stock.get("name"),
            "type": stock.get("type"),
            "org_id": cov.get("org_id"),
            "resolved": resolved,
            "has_price": has_price,
            "has_volume": has_volume,
            "has_financials": has_fin,
            "financial_history": cov.get("financial_history"),
            "reports": int(cov.get("reports") or 0),
            "sync_error": cov.get("sync_error"),
        })

    total = len(items) or 1
    summary = {
        key: {"filled": val, "total": len(items), "pct": round(val / total * 100)}
        for key, val in counts.items()
    }
    items.sort(key=lambda r: (r["has_financials"], r["resolved"], r["ticker"]))
    # Consistency guard: net_income that disagrees with openinfo's own net_profit.
    try:
        flags = await loop.run_in_executor(None, catalogue_facts.audit_financials_consistency)
    except Exception:
        http.logger.exception("financials consistency audit failed")
        flags = []
    # Collector heartbeat: the last completed ingestion run (pushed as a meta
    # fact) — a silently dead collector shows up here as growing data age.
    collector: dict[str, Any] = {"last_run": None, "age_hours": None, "stale": None}
    try:
        meta = await loop.run_in_executor(None, partial(catalogue_facts.get_facts, "_collector", "meta"))
        fields = {f.get("field"): f.get("value_text") for f in meta}
        last_run = fields.get("last_run")
        status = fields.get("last_run_status")
        from datetime import datetime, timezone

        def _age(stamp: str | None) -> float | None:
            try:
                return (datetime.now(timezone.utc)
                        - datetime.fromisoformat(stamp)).total_seconds() / 3600 if stamp else None
            except ValueError:
                return None

        if last_run:
            age = _age(last_run)
            collector = {"last_run": last_run, "last_run_status": status,
                         "age_hours": round(age, 1) if age is not None else None,
                         "stale": age > 26 if age is not None else None}
        # A whole-run "ok" covers only the steps that run: --reconcile-only stamps
        # the heartbeat while the board's turnover stays frozen. Report each step
        # that stamps itself separately, with the session it last ingested.
        steps: dict[str, Any] = {}
        for field, value in fields.items():
            if not str(field).endswith("_last_run") or field == "last_run":
                continue
            name = str(field)[: -len("_last_run")]
            age = _age(value)
            steps[name] = {
                "last_run": value,
                "last_day": fields.get(f"{name}_last_day") or None,
                "age_hours": round(age, 1) if age is not None else None,
                "stale": age > 26 if age is not None else None,
            }
        if steps:
            collector["steps"] = steps
    except Exception:
        http.logger.exception("collector heartbeat read failed")
    return http._json_safe({
        "ok": True, "total": len(items), "summary": summary,
        "collector": collector,
        "financials_flags": flags, "securities": items,
    })


@router.get("/api/facts/{ticker}")
async def api_facts(ticker: str, dataset: str | None = None) -> dict[str, Any]:
    """Generic fact store for a ticker's issuer (adapter-landed data).

    Resolves the ticker to its issuer org and returns every stored fact, grouped
    by dataset/field. New source adapters surface here automatically.
    """
    ticker = ticker.strip().upper()
    loop = asyncio.get_running_loop()
    index = await loop.run_in_executor(None, partial(catalogue_filings.get_company_index, ticker))
    org_id = (index or {}).get("org_id")
    if not org_id:
        return {"ok": True, "ticker": ticker, "org_id": None, "facts": []}
    facts = await loop.run_in_executor(None, partial(catalogue_facts.get_facts, org_id, dataset))
    grouped: dict[str, dict[str, list]] = {}
    for f in facts:
        grouped.setdefault(f["dataset"], {}).setdefault(f["field"], []).append(
            {"period": f["period"], "value": f["value_num"] if f["value_num"] is not None else f["value_text"], "unit": f["unit"], "source": f["source"]}
        )
    return http._json_safe({"ok": True, "ticker": ticker, "org_id": org_id, "count": len(facts), "datasets": grouped})


@router.get("/api/listings/feed")
async def api_listings_feed(inactive_days: int = 30) -> dict[str, Any]:
    """Listing / delisting feed (ТЗ §3.2, item 7): who recently appeared on the
    exchange and who has gone quiet (no trades anywhere → possible delisting).

    The registry (catalog_listings, pushed by the collector) says when it last saw
    a trade, but its answer is only as good as openinfo's conclusions history —
    which is blank for securities that are trading daily. Flagging on that field
    alone put actively traded lines under "возможный делистинг", so the live
    exchange feed and the trade-stats cache are consulted too and the freshest of
    the three decides. A security is inactive only when *no* source has seen it
    trade inside the window."""
    from datetime import datetime, timedelta

    loop = asyncio.get_running_loop()
    try:
        listings, live_dates, stats = await asyncio.gather(
            loop.run_in_executor(None, catalogue_market_store.get_all_listings),
            loop.run_in_executor(None, market_dates._live_last_trade_dates),
            loop.run_in_executor(None, catalogue_market_store.get_all_trade_stats),
        )
    except Exception as exc:
        http.logger.exception("listings feed read failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc

    def _mk(tk: str, lst: dict[str, Any]) -> dict[str, Any]:
        isin = str(lst.get("isin") or "").upper()
        candidates = (
            market_dates._iso_trade_date(lst.get("last_trade_date")),
            live_dates.get(tk.upper()),
            market_dates._iso_trade_date(((stats or {}).get(isin) or {}).get("trade_date")),
        )
        known = [d for d in candidates if d]
        return {
            "ticker": tk,
            "name": lst.get("name"),
            "isin": lst.get("isin"),
            "share_type": lst.get("share_type"),
            "listing_date": lst.get("listing_date") or None,
            "last_trade_date": max(known) if known else None,
            "market_cap": lst.get("market_cap"),
        }

    items = [_mk(tk, lst) for tk, lst in (listings or {}).items()]
    # Recently listed — those with a known listing date, newest first (ISO dates sort lexically).
    listed = sorted((i for i in items if i["listing_date"]), key=lambda i: i["listing_date"], reverse=True)
    # Delisting candidates — nothing has seen a trade inside the window.
    cutoff = (datetime.now() - timedelta(days=max(1, inactive_days))).strftime("%Y-%m-%d")
    inactive = sorted(
        (i for i in items if not i["last_trade_date"] or i["last_trade_date"] < cutoff),
        key=lambda i: (i["last_trade_date"] or ""),
    )
    return http._json_safe({"ok": True, "count": len(items), "listed": listed, "inactive": inactive, "inactive_days": inactive_days})


@router.get("/api/admin/catalog/issuers")
async def api_admin_catalog_issuers(
    _: None = Depends(auth_access._require_admin),
) -> dict[str, Any]:
    """The issuer catalog — ticker, name and openinfo `org_id` — for a collector that has no
    catalog database of its own.

    The scheduled news collector runs in a container with an empty filesystem (a Railway
    volume mounts to exactly one service), so without this it falls back to the static ticker
    list and, worse, cannot attribute openinfo filings at all — `org_id` is what maps a filing
    to a ticker. Read-only.
    """
    import reports_catalog as rc
    import catalogue.ratios as catalogue_ratios
    import catalogue.settings as catalogue_settings
    import catalogue.dynamics as catalogue_dynamics
    import catalogue.facts as catalogue_facts
    import catalogue.filings as catalogue_filings
    import catalogue.financial_store as catalogue_financial_store
    import catalogue.market_store as catalogue_market_store
    import catalogue.parsing as catalogue_parsing
    import catalogue.ratios as catalogue_ratios
    import catalogue.settings as catalogue_settings
    import catalogue.sources as catalogue_sources
    import catalogue.storage as catalogue_storage
    import catalogue.sync as catalogue_sync

    def _read() -> list[dict[str, Any]]:
        conn = catalogue_storage.get_catalog_conn()
        rows = conn.execute(
            "SELECT ticker, company_name, org_id FROM catalog_companies ORDER BY ticker"
        ).fetchall()
        conn.close()
        return [{"ticker": r["ticker"], "company_name": r["company_name"],
                 "org_id": r["org_id"]} for r in rows if r["ticker"]]

    loop = asyncio.get_running_loop()
    try:
        issuers = await loop.run_in_executor(None, _read)
    except Exception as exc:
        http.logger.exception("issuer catalog read failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return {"ok": True, "count": len(issuers),
            "with_org_id": sum(1 for i in issuers if i.get("org_id")), "issuers": issuers}


@router.get("/api/admin/companies")
def api_admin_companies(
    status: str | None = None,
    _: identity_users.WebUser = Depends(auth_access._require_admin_user),
) -> dict[str, Any]:
    """Review queue for securities discovered from UZSE and OpenInfo."""
    try:
        return http._json_safe(company_imports.list_imports(status))
    except company_imports.CompanyImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/api/admin/companies/discover")
async def api_admin_companies_discover(
    force: bool = False,
    current_user: identity_users.WebUser = Depends(auth_access._require_admin_user),
) -> dict[str, Any]:
    """Refresh the queue from the authoritative exchange/OpenInfo sources."""
    try:
        result = await asyncio.get_running_loop().run_in_executor(
            None,
            partial(company_imports.refresh_candidates, force=force, actor=current_user.email),
        )
        return http._json_safe(result)
    except (requests.RequestException, LookupError) as exc:
        raise HTTPException(status_code=502, detail=f"Company discovery failed: {exc}") from exc


@router.get("/api/admin/companies/{ticker}/preview")
async def api_admin_company_preview(
    ticker: str,
    refresh: bool = True,
    current_user: identity_users.WebUser = Depends(auth_access._require_admin_user),
) -> dict[str, Any]:
    """Resolve one ticker and return the exact facts an admin will approve."""
    try:
        result = await asyncio.get_running_loop().run_in_executor(
            None,
            partial(company_imports.preview_import, ticker, refresh=refresh,
                    actor=current_user.email),
        )
        return http._json_safe({"ok": True, "company": result})
    except company_imports.CompanyImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except requests.RequestException as exc:
        raise HTTPException(status_code=502, detail=f"OpenInfo is unavailable: {exc}") from exc


@router.post("/api/admin/companies/{ticker}/approve")
async def api_admin_company_approve(
    ticker: str,
    payload: AdminCompanyApproveRequest,
    current_user: identity_users.WebUser = Depends(auth_access._require_admin_user),
) -> dict[str, Any]:
    """Publish a reviewed candidate and optionally start its first sync."""
    try:
        company = await asyncio.get_running_loop().run_in_executor(
            None,
            partial(company_imports.approve_import, ticker,
                    payload.model_dump(exclude={"sync"}, exclude_none=True),
                    actor=current_user.email),
        )
        # An approved OpenInfo org ID directly resolves the corresponding
        # data-quality mapping finding; the document sync may continue in the
        # background without keeping a now-fixed mapping marked as open.
        import data_quality
        await asyncio.get_running_loop().run_in_executor(
            None, partial(data_quality.resolve_issuer_mapping_issue, ticker, current_user.email))
        started = catalog_jobs._schedule_company_sync(ticker) if payload.sync else False
        return http._json_safe({"ok": True, "company": company,
                           "sync_started": started, "sync_requested": payload.sync})
    except company_imports.CompanyImportError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/api/admin/companies/{ticker}/reject")
async def api_admin_company_reject(
    ticker: str,
    payload: AdminCompanyRejectRequest,
    current_user: identity_users.WebUser = Depends(auth_access._require_admin_user),
) -> dict[str, Any]:
    try:
        company = await asyncio.get_running_loop().run_in_executor(
            None,
            partial(company_imports.reject_import, ticker, actor=current_user.email,
                    note=payload.note),
        )
        return http._json_safe({"ok": True, "company": company})
    except company_imports.CompanyImportError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.patch("/api/admin/companies/{ticker}/visibility")
async def api_admin_company_visibility(
    ticker: str,
    payload: AdminCompanyVisibilityRequest,
    current_user: identity_users.WebUser = Depends(auth_access._require_admin_user),
) -> dict[str, Any]:
    """Reversibly include or exclude an approved issuer from the public catalog."""
    try:
        company = await asyncio.get_running_loop().run_in_executor(
            None,
            partial(company_imports.set_catalog_visibility, ticker, payload.visible,
                    actor=current_user.email),
        )
        return http._json_safe({"ok": True, "company": company,
                           "visible": payload.visible,
                           "affected_tickers": company.get("affected_tickers", 1)})
    except company_imports.CompanyImportError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/api/admin/companies/{ticker}/sync")
async def api_admin_company_sync(
    ticker: str,
    _: identity_users.WebUser = Depends(auth_access._require_admin_user),
) -> dict[str, Any]:
    metadata = (await asyncio.to_thread(company_imports.approved_metadata_map)).get(ticker.upper())
    if not metadata:
        raise HTTPException(status_code=409, detail="Approve the company before syncing it")
    started = catalog_jobs._schedule_company_sync(ticker)
    return {"ok": True, "ticker": ticker.upper(), "started": started}


@router.post("/api/admin/catalog/register")
async def api_admin_catalog_register(_: None = Depends(auth_access._require_admin)) -> dict[str, Any]:
    """Register the catalog's issuers and reports in the provenance registry.

    Idempotent, and safe to run at any time: a report already registered keeps
    the state it reached, so this never resets something already parsed.
    """
    from catalogue.refresh import backfill_report_links

    loop = asyncio.get_running_loop()
    result = await loop.run_in_executor(None, provenance.sync_from_catalog)
    # Figures cached before provenance existed are linked to the filing they were
    # read from — the mapping is deterministic, so nothing has to be re-downloaded.
    # `seed=False`: the registry was just synced on the line above, and running
    # it twice per request is half of why this endpoint outlasted the collector's
    # 120s timeout and turned the daily run red.
    backfilled = await loop.run_in_executor(
        None, functools.partial(backfill_report_links, seed=False))
    return {"ok": True, **result, "backfilled": backfilled}


@router.post("/api/admin/catalog-sync")
async def api_admin_catalog_sync(
    force: bool = False,
    _: None = Depends(auth_access._require_admin),
) -> dict[str, Any]:
    """Trigger this deployment's own full catalog sync in the background.

    openinfo is reachable from the deployment itself (verify via
    /api/admin/openinfo-probe), so the org map, report catalog and sync-error
    states can be rebuilt in place — including the self-healing purge for
    tickers whose issuer resolution changed. Returns immediately; progress is
    visible in /api/coverage.
    """
    if catalog_jobs._admin_catalog_sync_running.is_set():
        return {"ok": True, "started": False, "detail": "catalog sync already running"}

    def _run() -> None:
        catalog_jobs._admin_catalog_sync_running.set()
        try:
            res = catalogue_sync.sync_all(force=force)
            http.logger.info("admin catalog sync done: %s",
                        {k: res.get(k) for k in ("total", "synced", "skipped") if isinstance(res, dict)})
        except Exception:
            http.logger.exception("admin catalog sync failed")
        finally:
            catalog_jobs._admin_catalog_sync_running.clear()

    asyncio.get_running_loop().run_in_executor(None, _run)
    return {"ok": True, "started": True, "force": force}


@router.post("/api/admin/catalog-watch")
async def api_admin_catalog_watch(
    hours: int = catalog_jobs.CATALOG_WATCH_WINDOW_HOURS,
    stale: int = catalog_jobs.CATALOG_WATCH_BATCH,
    force: bool = False,
    _: None = Depends(auth_access._require_admin),
) -> dict[str, Any]:
    """Run the hourly catalog pass now, and answer with what it did.

    Both halves of it: the issuers openinfo says filed in the last ``hours``,
    and the ``stale`` issuers that have gone longest without a sync. Deliberately
    NOT the full sweep — that one runs for minutes and belongs behind
    /api/admin/catalog-sync, which returns immediately and reports to the log.
    """
    from catalogue.sync import sync_recent_filings, sync_stale_companies

    hours = max(1, min(int(hours), 24 * 30))
    stale = max(0, min(int(stale), 100))
    loop = asyncio.get_running_loop()
    try:
        filings = await loop.run_in_executor(
            None, partial(sync_recent_filings, hours=hours, force=force))
        stragglers = await loop.run_in_executor(
            None, partial(sync_stale_companies, limit=stale,
                          older_than_hours=catalog_jobs.CATALOG_FULL_SYNC_HOURS))
    except Exception as exc:
        http.logger.exception("admin catalog watch failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return {"ok": True, "filings": http._json_safe(filings), "stale": http._json_safe(stragglers)}


# ---------------------------------------------------------------------------
# Report Catalog endpoints
# ---------------------------------------------------------------------------

@router.get("/api/catalog/status", dependencies=[Depends(http.fresh_for(60))])
def api_catalog_status() -> dict[str, Any]:
    try:
        return {"ok": True, **catalogue_filings.get_catalog_stats()}
    except Exception as exc:
        http.logger.exception("Catalog status failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/api/catalog/companies", dependencies=[Depends(http.fresh_for(300))])
def api_catalog_companies() -> dict[str, Any]:
    try:
        companies = catalogue_filings.list_companies_with_stats()
        approved = company_imports.approved_metadata_map()
        visible_companies = []
        for c in companies:
            ticker = str(c.get("ticker") or "").upper()
            member_metadata = [approved.get(str(member or "").upper())
                               for member in (c.get("tickers") or [ticker])]
            reviewed_members = [item for item in member_metadata if item]
            if reviewed_members and not any(bool(item.get("catalog_visible", 1))
                                            for item in reviewed_members):
                continue
            imported = approved.get(ticker) or {}
            c["company_name"] = imported.get("company_name") or c.get("company_name")
            c["logo"] = imported.get("logo_url") or securities_store.resolve_logo(ticker, settings.COMPANY_LOGOS) or ""
            c["sector"] = display_sector(ticker, imported.get("sector") or COMPANY_SECTORS.get(ticker, "other"),
                                         c.get("company_name"))
            visible_companies.append(c)
        return {"ok": True, "count": len(visible_companies), "companies": visible_companies}
    except Exception as exc:
        http.logger.exception("Catalog companies list failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/api/catalog/index/{ticker}", dependencies=[Depends(http.fresh_for(300))])
def api_catalog_index(ticker: str) -> dict[str, Any]:
    try:
        index = catalogue_filings.get_company_index(ticker.upper())
        return {"ok": True, **index}
    except Exception as exc:
        http.logger.exception("Catalog index failed for %s", ticker)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# A reader's refresh reaches openinfo, which blocks hosts that scrape it. So a
# reader's request respects the freshness window (a fresh issuer costs nothing
# upstream) and is paced per account; only an administrator forces a re-fetch.
CATALOG_SYNC_PER_USER_PER_HOUR = int(os.getenv("CATALOG_SYNC_PER_USER_PER_HOUR", "10"))


@router.post("/api/catalog/sync")
async def api_catalog_sync(
    request: Request,
    payload: CatalogSyncRequest,
    current_user: identity_users.WebUser = Depends(auth_access._require_user),
    x_admin_secret: str | None = Header(default=None),
) -> dict[str, Any]:
    # A single-ticker sync is a bounded refresh any signed-in user may run; the
    # FULL catalog scrape is minutes of upstream traffic and admin-only
    # (X-Admin-Secret, same as /api/admin/catalog-sync).
    if not payload.ticker:
        auth_access._require_admin(x_admin_secret)
    force = payload.force
    if payload.ticker and await asyncio.to_thread(auth_access._admin_role, current_user) != "administrator":
        force = False
        bucket = f"catalog-sync:{current_user.id}"
        if not auth_limits._rate_limiter.allow(bucket, CATALOG_SYNC_PER_USER_PER_HOUR, 3600.0):
            raise auth_limits._rate_limited("window", auth_limits._rate_limiter.retry_after(bucket, 3600.0),
                                            auth_limits.request_language(request))
    loop = asyncio.get_running_loop()
    try:
        if payload.ticker:
            ticker = payload.ticker.upper()
            imported = (await asyncio.to_thread(company_imports.approved_metadata_map)).get(ticker) or {}
            company_name = (catalogue_settings._TICKER_TO_NAME.get(ticker)
                            or imported.get("company_name"))
            if not company_name:
                raise HTTPException(status_code=404, detail=f"Unknown ticker: {ticker}")
            result = await loop.run_in_executor(
                None, partial(catalogue_sync.sync_company, ticker, company_name, force=force,
                              org_id=imported.get("org_id"))
            )
        else:
            result = await loop.run_in_executor(
                None, partial(catalogue_sync.sync_all, force=payload.force)
            )
        return {"ok": True, **http._json_safe(result)}
    except HTTPException:
        raise
    except Exception as exc:
        http.logger.exception("Catalog sync failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# One deadline for a catalogue analysis. The work is local reads only, so it
# finishes in well under a second; the limit exists so that a stuck read comes
# back as a JSON error the page can show, never as the proxy's HTML timeout.
CATALOG_ANALYZE_TIMEOUT_SECONDS = float(os.getenv("CATALOG_ANALYZE_TIMEOUT_SECONDS", "25"))


def _catalog_sectors(approved: dict[str, Any]) -> dict[str, Any]:
    return {**COMPANY_SECTORS,
            **{t: item.get("sector") for t, item in approved.items() if item.get("sector")}}


async def _catalog_run(language: str, func, *args) -> dict[str, Any]:
    """Run catalogue work off the loop; every outcome is a JSON response."""
    loop = asyncio.get_running_loop()
    try:
        return http._json_safe(await asyncio.wait_for(
            loop.run_in_executor(None, partial(func, *args)), timeout=CATALOG_ANALYZE_TIMEOUT_SECONDS))
    except asyncio.TimeoutError as exc:
        raise HTTPException(status_code=504, detail=catalog_analysis.tr(
            language, "Анализ не уложился в отведённое время. Повторите запрос через минуту.",
            "Tahlil ajratilgan vaqtga sig‘madi. Bir daqiqadan so‘ng qayta urinib ko‘ring.",
            "The analysis did not finish in time. Please retry in a minute.")) from exc


@router.post("/api/catalog/analyze")
async def api_catalog_analyze(
    payload: CatalogAnalyzeRequest,
    current_user: identity_users.WebUser = Depends(auth_access._require_user),
) -> dict[str, Any]:
    """Every issuer, bank or factory, is analysed from the verified filing cache.

    The organization kind (bank, insurer, fund, other financial, industry) is
    resolved before any figure is chosen; see :mod:`server.catalog.service`.
    """
    ticker = payload.ticker.upper()
    try:
        loop = asyncio.get_running_loop()
        approved = await loop.run_in_executor(None, company_imports.approved_metadata_map)
        return await _catalog_run(payload.language, catalog_service.analyze, payload, approved,
                                  _catalog_sectors(approved))
    except HTTPException:
        raise
    except Exception as exc:
        http.logger.exception("Catalog analyze failed for %s", ticker)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/api/catalog/peers/{ticker}", dependencies=[Depends(http.fresh_for(300))])
async def api_catalog_peers(ticker: str, year: int, quarter: int | None = 0, form: str = "NSBU",
                            language: str = "ru") -> dict[str, Any]:
    """Issuers a «Сравнение компаний» may be run against for one filing period."""
    language = language if language in ("ru", "uz", "en") else "ru"
    quarter = _annual_quarter(quarter) or 0
    if form not in ("NSBU", "MSFO") or not 2000 <= year <= 2100 or not 0 <= quarter <= 3:
        raise HTTPException(status_code=422, detail="Unsupported period")
    try:
        loop = asyncio.get_running_loop()
        approved = await loop.run_in_executor(None, company_imports.approved_metadata_map)
        return await _catalog_run(language, catalog_service.peers, ticker, form, year, quarter, approved,
                                  _catalog_sectors(approved))
    except HTTPException:
        raise
    except Exception as exc:
        http.logger.exception("Catalog peers failed for %s", ticker)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.get("/api/admin/companies/search")
async def api_admin_companies_search(
    q: str,
    limit: int = 12,
    _: identity_users.WebUser = Depends(auth_access._require_admin_user),
) -> dict[str, Any]:
    """Small, live issuer lookup used by operational admin controls."""
    return http._json_safe({"ok": True, "items": await asyncio.get_running_loop().run_in_executor(
        None, partial(company_imports.search_companies, q, limit))})


@router.get("/api/catalog/peer-pack")
async def api_catalog_peer_pack() -> dict[str, Any]:
    """Comparison lines of every industrial issuer and bank (issuer page ratios, peers, data quality)."""
    from server.catalog import peer_pack
    try:
        return http._json_safe(peer_pack.for_reader(await peer_pack.abuild()))
    except Exception as exc:
        http.logger.exception("Catalog peer pack failed")
        raise HTTPException(status_code=500, detail="Peer comparison is unavailable") from exc


def _issuer_ccy(ccy: str) -> str:
    if ccy not in ("UZS", "USD"):
        raise HTTPException(status_code=422, detail="Unsupported currency")
    return ccy


def _issuer_errors(label: str, ticker: str):
    from server.catalog import issuer_service, usd_rates

    class _Guard:
        def __enter__(self):
            return self

        def __exit__(self, kind, exc, tb):
            if exc is None or isinstance(exc, HTTPException):
                return False
            if isinstance(exc, issuer_service.NotFiled):
                raise HTTPException(status_code=404, detail="No NSBU statements") from exc
            if isinstance(exc, usd_rates.RatesUnavailable):
                raise HTTPException(status_code=503, detail="CBU dollar rates are unavailable") from exc
            http.logger.exception("Catalog issuer %s failed for %s", label, ticker)
            raise HTTPException(status_code=500, detail=f"Issuer {label} is unavailable") from exc
    return _Guard()


@router.get("/api/catalog/issuer/{ticker}/view", dependencies=[Depends(http.fresh_for(300))])
async def api_catalog_issuer_view(ticker: str, ccy: str = "UZS") -> dict[str, Any]:
    """Every figure of the issuer page's own tabs, for every period (ТЗ каталога эмитентов)."""
    from server.catalog import issuer_service, issuer_view
    ccy = _issuer_ccy(ccy)
    with _issuer_errors("view", ticker):
        return http._json_safe(issuer_view.for_reader(await asyncio.to_thread(issuer_service.statement, ticker, ccy)))


@router.get("/api/admin/catalog/issuer/{ticker}/quality", dependencies=[Depends(http.fresh_for(0))])
async def api_admin_catalog_issuer_quality(ticker: str, ccy: str = "UZS",
                                           _: identity_users.WebUser = Depends(auth_access._require_admin_user)) -> dict[str, Any]:
    """The auditor's tables of the «Качество данных» tab: every check of the page's lines."""
    from server.catalog import issuer_service
    ccy = _issuer_ccy(ccy)
    with _issuer_errors("quality", ticker):
        view = await asyncio.to_thread(issuer_service.statement, ticker, ccy)
        return http._json_safe({"ok": True, "supported": view["supported"], "ccy": ccy, **{k: view.get(k) or [] for k in ("dq", "audit", "auditIssuer")}})


@router.get("/api/catalog/issuer/{ticker}/quarters", dependencies=[Depends(http.fresh_for(300))])
async def api_catalog_issuer_quarters(ticker: str, ccy: str = "UZS") -> dict[str, Any]:
    """«Кварталы» of the statement tables: three-month income and quarter-end balances."""
    from server.catalog import issuer_service
    ccy = _issuer_ccy(ccy)
    with _issuer_errors("quarters", ticker):
        return http._json_safe(await asyncio.to_thread(issuer_service.quarters, ticker, ccy))


@router.get("/api/catalog/issuer/{ticker}/compare", dependencies=[Depends(http.fresh_for(300))])
async def api_catalog_issuer_compare(ticker: str, request: Request, ccy: str = "UZS", market: bool = False) -> Response:
    """The issuer among its peers for every period; `market` adds today's multiples."""
    from server.catalog import compare_ready
    ccy = _issuer_ccy(ccy)
    with _issuer_errors("compare", ticker):
        return http._etag_bytes(request, await compare_ready.compare(ticker, ccy, market), max_age=300)


@router.get("/api/catalog/issuer/{ticker}/analysis", dependencies=[Depends(http.fresh_for(300))])
async def api_catalog_issuer_analysis(ticker: str, request: Request, ccy: str = "UZS") -> Response:
    """«Анализ» of «Обзор»: a text on the latest report, written by rules from the page's own figures."""
    from server.catalog import compare_ready
    ccy = _issuer_ccy(ccy)
    with _issuer_errors("analysis", ticker):
        return http._etag_bytes(request, await compare_ready.analysis(ticker, ccy), max_age=300)


@router.get("/api/catalog/issuer/{ticker}/calculation-checks", dependencies=[Depends(http.fresh_for(300))])
async def api_catalog_issuer_calculation_checks(ticker: str) -> dict[str, Any]:
    """«Проверка расчётов» of the «Качество данных» tab, in the page's own words."""
    from server.audit import surfaces
    with _issuer_errors("calculation checks", ticker):
        return http._json_safe({"ok": True, **await asyncio.to_thread(surfaces.told, ticker)})


@router.get("/api/admin/catalog/issuer-registry", dependencies=[Depends(http.fresh_for(0))])
async def api_admin_catalog_issuer_registry(_: identity_users.WebUser = Depends(auth_access._require_admin_user)) -> dict[str, Any]:
    """«Реестр расхождений»: every issuer's data check, for the «Качество данных» tab."""
    from server.catalog import issuer_service
    try:
        return http._json_safe({"ok": True, "rows": await issuer_service.aregistry()})
    except Exception as exc:
        http.logger.exception("Catalog issuer registry failed")
        raise HTTPException(status_code=500, detail="Issuer registry is unavailable") from exc


@router.get("/api/catalog/issuer/{ticker}/dividends", dependencies=[Depends(http.fresh_for(300))])
async def api_catalog_issuer_dividends(ticker: str) -> dict[str, Any]:
    """«Дивиденды»: decisions, the yield on today's price and the deposit comparison."""
    import dividends as dividends_store
    from server.catalog import issuer_service
    from server.terminal import market_table, service as terminal
    with _issuer_errors("dividends", ticker):
        stored = await asyncio.to_thread(dividends_store.dividends_for, ticker.upper())
        # One row is needed: while the market table is still being built after a
        # start, this company's alone is calculated.
        screener = await asyncio.to_thread(market_table.peek) or market_table.alone(await terminal.own_row(ticker))
        return http._json_safe(issuer_service.dividends(ticker.upper(), stored.get("items") or [],
                                                        issuer_service.market_map(screener).get(ticker.upper()), screener.get("deposit") or screener.get("deposit_rate")))
