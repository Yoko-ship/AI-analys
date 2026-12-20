"""Member reads tell the browser how long an answer stays fresh.

The browser's HTTP cache stays off for member data (`private, no-store`): its
cache is keyed by URL, not by the account, so a shared computer could show one
member's answer to the next. The app keeps answers in memory per account
instead, and it needs to know for how long; the route that produced the data is
the one place that knows, so the freshness it declares travels in X-Max-Age.
"""
from fastapi import APIRouter, Depends, FastAPI
from fastapi.responses import Response
from fastapi.testclient import TestClient
import pytest

import api
from server import http
from server.auth import access
from server.auth.member_routes import PrivateApiCacheMiddleware, include_member_router


@pytest.fixture
def member_app(monkeypatch):
    monkeypatch.setattr(access.identity.web_auth_store.sessions, 'get_user_by_token',
                        lambda token: object() if token == 'member' else None)
    router = APIRouter()

    @router.get('/api/declared-by-response')
    async def declared_by_response() -> Response:
        return Response('{}', media_type='application/json',
                        headers={'Cache-Control': 'public, max-age=15'})

    @router.get('/api/declared-by-route', dependencies=[Depends(http.fresh_for(300))])
    async def declared_by_route() -> dict:
        return {'ok': True}

    @router.get('/api/undeclared')
    async def undeclared() -> dict:
        return {'ok': True}

    @router.get('/api/declared-zero', dependencies=[Depends(http.fresh_for(0))])
    async def declared_zero() -> dict:
        return {'ok': True}

    app = FastAPI()
    app.add_middleware(PrivateApiCacheMiddleware)
    include_member_router(app, router)
    return TestClient(app)


MEMBER = {'Authorization': 'Bearer member'}


@pytest.mark.parametrize('path, seconds', [
    ('/api/declared-by-response', '15'),
    ('/api/declared-by-route', '300'),
])
def test_declared_freshness_reaches_the_app_while_the_http_cache_stays_off(member_app, path, seconds):
    response = member_app.get(path, headers=MEMBER)
    assert response.status_code == 200
    assert response.headers['cache-control'] == 'private, no-store'
    assert response.headers['x-max-age'] == seconds


@pytest.mark.parametrize('path', ['/api/undeclared', '/api/declared-zero'])
def test_an_answer_without_declared_freshness_is_never_kept(member_app, path):
    response = member_app.get(path, headers=MEMBER)
    assert response.status_code == 200
    assert 'x-max-age' not in response.headers


def test_a_refused_read_carries_no_freshness(member_app):
    response = member_app.get('/api/declared-by-route')
    assert response.status_code == 401
    assert 'x-max-age' not in response.headers


def _declared_seconds(path):
    for route in api.app.routes:
        if getattr(route, 'path', None) == path and 'GET' in getattr(route, 'methods', ()):
            for dependency in route.dependant.dependencies:
                seconds = getattr(dependency.call, 'fresh_for_seconds', None)
                if seconds is not None:
                    return seconds
    return None


# The reads a page switch repeats. Each answers from data a collector writes on
# a schedule (sessions, filings, the registry), so a few minutes in one tab
# never hides a change the reader could have seen sooner.
@pytest.mark.parametrize('path', [
    '/api/price-history/{ticker}', '/api/company/{ticker}/metrics', '/api/company/{ticker}/registry',
    '/api/dividends/{ticker}', '/api/securities/{ticker}/info', '/api/companies', '/api/securities',
    '/api/market/trade-stats', '/api/news/feed', '/api/v1/issuers/{issuer_id}/ai-report',
])
def test_page_reads_declare_how_long_they_stay_fresh(path):
    seconds = _declared_seconds(path)
    assert seconds and seconds > 0, path


def test_the_profile_is_kept_briefly_and_the_portfolio_not_at_all():
    # The shell and the board's saved screeners both read the profile as a page
    # opens; the member's own changes are non-GET requests, which drop every
    # kept answer in the app, so a short freshness only spares the repeat.
    assert 0 < _declared_seconds('/api/profile') <= 60
    assert _declared_seconds('/api/portfolio') is None
