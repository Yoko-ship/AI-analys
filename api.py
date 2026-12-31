from __future__ import annotations

from dotenv import load_dotenv

# Configuration must be loaded before project modules bind adapters.
load_dotenv()

from pathlib import Path

from server.auth.member_routes import include_member_router, PrivateApiCacheMiddleware
from fastapi import Depends
from fastapi import FastAPI
from fastapi import HTTPException
from fastapi import Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.responses import HTMLResponse
from fastapi.responses import Response
from fastapi.staticfiles import StaticFiles
from issuer_analysis_api import router as issuer_analysis_v1_router
from server.settings import PROJECT_ROOT
import admin_control.api as control_api
import marketing.api as marketing_api
from marketing import video_worker_api
import marketing.public_media as marketing_public_media
import analytics_api
import os
import sector_admin_api
import v3_api
import server.data_quality.routes as data_quality_routes
import server.accounts.notifications as accounts_notifications
import server.accounts.routes as accounts_routes
import server.audit.routes as audit_routes
import server.auth.access as auth_access
import server.backtest.member_routes as backtest_member_routes
import server.backtest.routes as backtest_routes
import server.auth.app_guest as app_guest
import server.auth.routes as auth_routes
import server.bonds.routes as bonds_routes
import server.catalog.routes as catalog_routes
import server.company.financial_routes as company_financial_routes
import server.company.history_routes as company_history_routes
import server.company.routes as company_routes
import server.comparison.routes as comparison_routes
import server.currency.routes as currency_routes
import server.http as http
import server.export.routes as export_routes
import server.ingestion.routes as ingestion_routes
import server.landing.routes as landing_routes
import server.hardening as hardening
import server.lifecycle as lifecycle
import server.market.routes as market_routes
import server.news.marketing_routes as news_marketing
import server.news.routes as news_routes
import server.research.routes as research_routes
import server.seo.routes as seo
import server.system.routes as system_routes
import server.terminal.routes as terminal_routes
from server.terminal.timing import JournalTimingMiddleware
import uzse_access  # noqa: F401 — refuses uzse.uz unless UZSE_ENABLED=1 (see the module)


def _cors_origins() -> list[str]:
    raw = os.getenv("CORS_ORIGINS", "*").strip()
    if not raw or raw == "*":
        return ["*"]
    return [item.strip() for item in raw.split(",") if item.strip()]


# ТЗ §10.10: /docs and /openapi.json describe every route including the ones
# authorisation protects, together with their request shapes. That is a fine
# thing to hand a developer on staging and a poor thing to publish.
_EXPOSE_SCHEMA = os.getenv("APP_ENV", "production").strip().lower() in {"local", "dev", "staging"}


app = FastAPI(
    title="UZ Stock Analyzer API", version="1.2.0",
    lifespan=lifecycle.lifespan,
    docs_url="/docs" if _EXPOSE_SCHEMA else None,
    redoc_url="/redoc" if _EXPOSE_SCHEMA else None,
    openapi_url="/openapi.json" if _EXPOSE_SCHEMA else None,
)


app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


include_member_router(app, issuer_analysis_v1_router)


WEB_SOURCE_DIR = (PROJECT_ROOT / "web")


WEB_DIST_DIR = WEB_SOURCE_DIR / "dist"


WEB_DIR = WEB_DIST_DIR if (WEB_DIST_DIR / "index.html").exists() else WEB_SOURCE_DIR


ASSET_DIR = WEB_DIR / "assets" if WEB_DIR == WEB_DIST_DIR else WEB_DIR


# Security headers on every response, and 500s that carry an error id instead
# of exception text (see server/hardening.py).
hardening.install(app, WEB_DIR / "index.html")
# Failed and slow API requests go to the terminal journal (server/terminal/).
app.add_middleware(JournalTimingMiddleware)
app.add_middleware(PrivateApiCacheMiddleware)
app.add_exception_handler(control_api.s.ControlError, control_api.control_error_handler)


class _ImmutableAssets(StaticFiles):
    """Content-hashed bundles, cached for a year (ТЗ §10.9).

    Vite writes the content hash into every asset filename, so `index-a1b2c3.js`
    can never change meaning — a new build is a new name. Serving it with no
    cache header at all, which is what happened before, made the browser
    revalidate a file that is immutable by construction on every single load.
    """

    def file_response(self, *args, **kwargs):  # type: ignore[override]
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return response


if ASSET_DIR.exists():
    app.mount("/assets", _ImmutableAssets(directory=ASSET_DIR), name="assets")


LOGO_DIR = (PROJECT_ROOT / "logos")


if LOGO_DIR.exists():
    app.mount("/logos", StaticFiles(directory=LOGO_DIR), name="logos")


app.include_router(analytics_api.public_router)


app.include_router(analytics_api.admin_router, dependencies=[Depends(auth_access._admin_panel_gate)])


include_member_router(app, terminal_routes.public_router)
app.include_router(terminal_routes.admin_router, dependencies=[Depends(auth_access._admin_panel_gate)])



app.include_router(control_api.router, dependencies=[Depends(auth_access._control_gate)])
app.include_router(marketing_api.router, dependencies=[Depends(auth_access._control_gate), Depends(marketing_api.owner_gate)])
app.include_router(marketing_public_media.router)
app.include_router(video_worker_api.router)
app.include_router(v3_api.router, dependencies=[Depends(auth_access._control_gate)])


app.include_router(sector_admin_api.router, dependencies=[Depends(auth_access._sector_analysis_gate)])


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/")
async def index(request: Request) -> Response:
    return await _spa_shell("", authorization=request.headers.get('authorization'))


async def _spa_shell(full_path: str, query: dict[str, str] | None = None, authorization: str | None = None) -> Response:
    """Serve static public HTML or a snapshot for an authenticated caller.

    Browsers send their bearer token with API reads after the SPA loads.
    Ordinary navigation and crawlers receive no embedded member data.
    """
    index_path = WEB_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend is not built yet")
    if authorization:
        auth_access._require_user(authorization)
    try:
        meta = await (seo.page_meta(full_path, query) if authorization else seo.public_page_meta(full_path, query))
        page = seo.render(seo.template(index_path), meta)
    except Exception:
        http.logger.warning("seo: serving the bare shell for /%s", full_path, exc_info=True)
        return FileResponse(index_path, media_type="text/html; charset=utf-8", status_code=503,
                            headers={"Cache-Control": "no-store", "Retry-After": "60"})
    # A path the app has no page for still gets the shell (the app opens its home
    # page there), but with a 404 so search engines drop it instead of indexing it.
    headers = {"Cache-Control": "no-store"}
    if meta.status == 503:
        headers["Retry-After"] = "60"
    return HTMLResponse(page, status_code=meta.status, headers=headers)


# ---------------------------------------------------------------------------
# ТЗ §10.11 — v2 lives BESIDE v1, and v1 is switched off only after the
# acceptance set passes. Every /api route is therefore also reachable under
# /api/v2 with the same handler: no fork, no second implementation, nothing to
# drift. Clients migrate at their own pace and a rollback is a URL, not a
# release.
#
# Registered here, before the SPA catch-all: FastAPI matches in registration
# order, and a catch-all added first would swallow every v2 path.
# ---------------------------------------------------------------------------

def _mount_v2_alias() -> int:
    from fastapi.routing import APIRoute

    aliased = 0
    for route in list(app.router.routes):
        if not isinstance(route, APIRoute):
            continue
        path = route.path
        if not path.startswith("/api/") or path.startswith("/api/v2/"):
            continue
        app.router.add_api_route(
            f"/api/v2{path[len('/api'):]}",
            route.endpoint,
            methods=list(route.methods or []),
            response_model=route.response_model,
            status_code=route.status_code,
            dependencies=list(route.dependencies or []),
            summary=route.summary,
            description=route.description,
            # Out of the schema: one route documented twice reads as two
            # different endpoints, which is the confusion this alias avoids.
            include_in_schema=False,
            name=f"{route.name}__v2" if route.name else None,
            route_class_override=type(route),
        )
        aliased += 1
    return aliased


from collection_ops import routes as collection_routes

app.include_router(collection_routes.router)
include_member_router(app, research_routes.router)
app.include_router(auth_routes.router)
app.include_router(app_guest.router)
app.include_router(accounts_routes.router)
include_member_router(app, catalog_routes.router)
include_member_router(app, comparison_routes.router)
app.include_router(ingestion_routes.router)
app.include_router(news_marketing.router)
app.include_router(news_marketing.workspace.public)
include_member_router(app, news_routes.router)
include_member_router(app, market_routes.router)
include_member_router(app, currency_routes.router)
include_member_router(app, bonds_routes.router)
app.include_router(system_routes.router)
include_member_router(app, audit_routes.router)
include_member_router(app, company_routes.router)
include_member_router(app, company_financial_routes.router)
include_member_router(app, company_history_routes.router)
include_member_router(app, backtest_routes.router)
include_member_router(app, backtest_member_routes.router)
app.include_router(accounts_notifications.router)
include_member_router(app, data_quality_routes.router)
# Public on purpose: the home page's small summary (tests/test_landing_summary.py).
app.include_router(landing_routes.router)
# Public too: one timestamp, the quote time in the footer of every page.
app.include_router(market_routes.public_router)
app.include_router(seo.router)

app.include_router(export_routes.router)

API_V2_ROUTES = _mount_v2_alias()


http.logger.info("api: %d routes also served under /api/v2", API_V2_ROUTES)


@app.get("/{full_path:path}")
async def spa_fallback(full_path: str, request: Request) -> Response:
    """Serve the SPA shell for client-side routes (/market, /heatmap, /catalog…).

    Registered last so real API and static routes match first; unknown /api
    paths still resolve to a JSON 404 instead of the HTML shell.
    """
    if full_path == "api" or full_path.startswith(("api/", "assets/", "logos/")) or full_path == "health":
        raise HTTPException(status_code=404, detail="Not found")
    # Files Vite copies from frontend/public into the dist root (favicons,
    # bank logos) have no mount of their own. Without this every one of them
    # came back as the HTML shell with a 200 — Google could not fetch the
    # favicon and the «Курсы банков» logos never loaded.
    public_file = _public_file(full_path)
    if public_file is not None:
        return FileResponse(public_file, headers={"Cache-Control": "public, max-age=86400"})
    return await _spa_shell(full_path, dict(request.query_params), request.headers.get('authorization'))


def _public_file(full_path: str) -> Path | None:
    """A real file under WEB_DIR for `full_path`, never one outside it."""
    if not full_path or full_path.endswith("/"):
        return None
    root = WEB_DIR.resolve()
    try:
        candidate = (root / full_path).resolve()
    except (OSError, ValueError):
        return None
    if candidate == root / "index.html" or not candidate.is_relative_to(root) or not candidate.is_file():
        return None
    return candidate
