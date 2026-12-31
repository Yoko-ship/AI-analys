"""Member data must not escape through APIs, aliases or crawler HTML."""
import pytest
from fastapi.testclient import TestClient

import api
import server.auth.access as access


def test_all_data_reads_require_a_member_including_future_routes():
    from server.auth.app_guest import _require_reader
    from server.export.access import require_export_key
    from fastapi.routing import APIRoute
    # /api/landing is the home page's small public summary; what it may hold is
    # pinned in tests/test_landing_summary.py. /api/market/quotes-time is one
    # timestamp for the footer of every page (tests/test_trade_stats_freshness.py).
    public = {'/api/config', '/api/campaigns/{key}/visit', '/api/landing', '/api/market/quotes-time'}
    for route in api.app.routes:
        if not isinstance(route, APIRoute) or 'GET' not in route.methods:
            continue
        path = route.path.replace('/api/v2/', '/api/', 1)
        if not path.startswith('/api/') or path.startswith(('/api/auth/', '/api/admin/', '/api/marketing/media/')) or path in public:
            continue
        if path.startswith('/api/export/'):
            # Machine reads with their own key (tests/test_export_api.py).
            assert require_export_key in [d.call for d in route.dependant.dependencies], route.path
            continue
        assert any(d.call in (access._require_user, _require_reader) for d in route.dependant.dependencies), route.path


@pytest.mark.parametrize('prefix', ['/api', '/api/v2'])
@pytest.mark.parametrize('path', [
    '/market/stocks', '/market/summary', '/companies', '/securities',
    '/news/feed', '/news/item/1', '/news/calendar/events', '/bonds',
    '/currency/rates', '/price-history/UZTL', '/catalog/reports/summary',
    '/v1/issuers/KFSK/ai-report', '/terminal/screener', '/audit/badge/UZTL',
])
def test_data_requires_a_session(prefix, path, monkeypatch):
    monkeypatch.setattr(access.identity.web_auth_store.sessions, 'get_user_by_token', lambda _: None)
    client = TestClient(api.app, raise_server_exceptions=False)
    for headers in ({}, {'Authorization': 'Bearer expired-or-revoked'}, {'X-Admin-Secret': 'not-a-user'}):
        response = client.get(prefix + path, headers=headers)
        assert response.status_code == 401, (path, response.text[:200])
        assert response.headers.get('cache-control') == 'private, no-store'


@pytest.mark.parametrize('path', ['/', '/uz', '/market', '/uz/company/UZTL', '/news/1', '/catalog', '/feedback'])
def test_html_never_reads_member_data(path, monkeypatch, tmp_path):
    shell = tmp_path / 'index.html'
    shell.write_text('<html><head><title>UZStock</title></head><body><div id="root"></div></body></html>')
    monkeypatch.setattr(api, 'WEB_DIR', tmp_path)
    async def forbidden(*args, **kwargs):
        pytest.fail('Anonymous HTML tried to read member data')
    for name in ('_home_page', '_market_page', '_company_page', '_news_page'):
        monkeypatch.setattr(api.seo, name, forbidden)
    response = TestClient(api.app).get(path)
    assert response.status_code == 200
    if path not in ('/', '/uz'):
        assert 'noindex' in response.text


def test_news_sitemap_does_not_publish_member_headlines(monkeypatch):
    async def forbidden():
        pytest.fail('Public sitemap tried to load member news')
    monkeypatch.setattr(api.seo, 'news_sitemap_xml', forbidden)
    response = TestClient(api.app).get('/news-sitemap.xml')
    assert response.status_code == 200
    assert '<url>' not in response.text


def test_a_free_member_can_read_news_and_revocation_closes_access(monkeypatch):
    from types import SimpleNamespace
    import news_store
    user = SimpleNamespace(id=7, email='reader@example.test')
    monkeypatch.setattr(access.identity.web_auth_store.sessions, 'get_user_by_token',
                        lambda token: user if token == 'member' else None)
    monkeypatch.setattr(news_store, 'get_news_feed', lambda **kw: [])
    client = TestClient(api.app)
    response = client.get('/api/news/feed', headers={'Authorization': 'Bearer member'})
    assert response.status_code == 200
    assert response.headers['cache-control'] == 'private, no-store'
    user = None
    assert client.get('/api/news/feed', headers={'Authorization': 'Bearer member'}).status_code == 401


def test_collector_reads_require_the_machine_credential_and_do_not_unlock_member_routes(monkeypatch):
    import news_store
    monkeypatch.setenv('ADMIN_API_SECRET', 'collector-test-credential')
    monkeypatch.setattr(news_store, 'get_news_feed', lambda **kw: [])
    client = TestClient(api.app)
    path = '/api/admin/collector/news/feed'
    for prefix in ('/api', '/api/v2'):
        url = path.replace('/api', prefix, 1)
        assert client.get(url).status_code == 401
        assert client.get(url, headers={'X-Admin-Secret': 'wrong'}).status_code == 401
        response = client.get(url, headers={'X-Admin-Secret': 'collector-test-credential'})
        assert response.status_code == 200
        assert response.headers['cache-control'] == 'private, no-store'
    assert client.get('/api/news/feed', headers={'X-Admin-Secret': 'collector-test-credential'}).status_code == 401
    assert client.get('/api/admin/collector/profile', headers={'X-Admin-Secret': 'collector-test-credential'}).status_code == 404


def test_collector_transport_uses_a_separate_route_and_does_not_follow_redirects(monkeypatch):
    from collectors.api import get
    calls = []
    monkeypatch.setenv('ADMIN_API_SECRET', 'collector-test-credential')
    result = object()
    def transport(url, **kwargs):
        calls.append((url, kwargs))
        return result
    assert get('https://uzstock.uz/api/market/stocks?type=bond', transport=transport, timeout=60) is result
    assert calls == [('https://uzstock.uz/api/admin/collector/market/stocks?type=bond', {
        'headers': {'X-Admin-Secret': 'collector-test-credential'}, 'allow_redirects': False, 'timeout': 60})]


@pytest.mark.parametrize('path', [
    '/market/stocks', '/market/financials', '/market/ratios', '/market/audit',
    '/coverage', '/securities', '/bonds', '/news/feed', '/facts/UZTL', '/terminal/screener',
    '/terminal/filing-metrics', '/company/UZTL/financials/columns',
])
def test_service_data_is_never_an_anonymous_bypass(path, monkeypatch):
    monkeypatch.setenv('ADMIN_API_SECRET', 'collector-test-credential')
    client = TestClient(api.app)
    for prefix in ('/api', '/api/v2'):
        assert client.get(prefix + '/admin/collector' + path).status_code == 401
