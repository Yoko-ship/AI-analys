"""Member data must not escape through APIs, aliases or crawler HTML."""
import pytest
from fastapi.testclient import TestClient

import api
import server.auth.access as access


def test_all_data_reads_require_a_member_including_future_routes():
    from fastapi.routing import APIRoute
    public = {'/api/config', '/api/campaigns/{key}/visit'}
    for route in api.app.routes:
        if not isinstance(route, APIRoute) or 'GET' not in route.methods:
            continue
        path = route.path.replace('/api/v2/', '/api/', 1)
        if not path.startswith('/api/') or path.startswith(('/api/auth/', '/api/admin/', '/api/marketing/media/')) or path in public:
            continue
        assert any(d.call is access._require_user for d in route.dependant.dependencies), route.path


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
