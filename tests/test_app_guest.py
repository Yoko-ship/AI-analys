"""The mobile app reads market data without an account; nothing else opens up.

The app asks for a guest pass once and sends it as X-App-Guest. The pass reads
what any free member can read, is paced, and stops working with one switch. The
website sends no pass, so its sign-in wall stays as test_member_access.py
describes it.
"""
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import api
import news_store
import server.auth.access as access
import server.auth.app_guest as app_guest
import server.auth.limits as limits


@pytest.fixture(autouse=True)
def guest_setup(monkeypatch, tmp_path):
    monkeypatch.setattr(app_guest, 'KEY_PATH', tmp_path / 'app_guest.key')
    monkeypatch.setitem(app_guest.settings.FEATURE_FLAGS, 'app_guest', True)
    monkeypatch.setattr(limits, '_rate_limiter', limits._SlidingWindowLimiter())
    monkeypatch.setattr(access.identity.web_auth_store.sessions, 'get_user_by_token', lambda _: None)
    monkeypatch.setattr(news_store, 'get_news_feed', lambda **kw: [])


@pytest.fixture
def client():
    return TestClient(api.app, raise_server_exceptions=False)


def issue(client, prefix='/api'):
    response = client.post(prefix + '/app/guest')
    assert response.status_code == 200, response.text
    assert response.headers['cache-control'] == 'no-store'
    return response.json()


@pytest.mark.parametrize('prefix', ['/api', '/api/v2'])
def test_a_pass_reads_member_data_and_the_answer_stays_private(client, prefix):
    data = issue(client, prefix)
    assert data['expires_at'] > time.time() + 7 * 86400
    response = client.get(prefix + '/news/feed', headers={'X-App-Guest': data['pass']})
    assert response.status_code == 200
    assert response.headers['cache-control'] == 'private, no-store'


def test_every_route_that_needs_a_person_still_refuses_a_pass(client):
    """Swept over the live route table, so a route added later is covered too."""
    from fastapi.routing import APIRoute

    def calls(dependant):
        for child in dependant.dependencies:
            yield child.call
            yield from calls(child)

    personal = {access._require_user, access._require_pro, access._require_admin, access._admin_gate,
                access._admin_panel_gate, access._control_gate, access._sector_analysis_gate}
    headers = {'X-App-Guest': issue(client)['pass']}
    seen = set()
    for route in api.app.routes:
        if not isinstance(route, APIRoute) or not route.path.startswith('/api/') or route.path.startswith('/api/v2/'):
            continue
        guarded = set(calls(route.dependant))
        for method in route.methods - {'HEAD'}:
            writes_member_data = app_guest._require_reader in guarded and method != 'GET'
            if not (guarded & personal or writes_member_data):
                continue
            if route.path == '/api/catalog/reports/queue':
                continue  # unreachable: /api/catalog/reports/{report_id} is registered first
            path = route.path.replace('{', '').replace('}', '')
            response = client.request(method, path, headers=headers)
            assert response.status_code in (401, 403, 503), (method, route.path, response.status_code)
            seen.add(route.path)
    assert {'/api/profile', '/api/favorites', '/api/favorites/toggle', '/api/favorites/order',
            '/api/favorites/{ticker}', '/api/portfolio', '/api/notifications',
            '/api/analyze', '/api/company/{ticker}/forecast', '/api/saved-comparisons',
            '/api/catalog/sync', '/api/market/technical', '/api/auth/me'} <= seen


def test_a_forged_altered_or_expired_pass_is_refused_and_asks_for_a_new_one(client, monkeypatch):
    good = issue(client)['pass']
    identity, expires, signature = good.split('.')
    for bad in ('x', 'a.b.c', '..', f'{identity}.{int(expires) + 86400}.{signature}',
                f'other.{expires}.{signature}', f'{identity}.{expires}.' + '0' * len(signature),
                f'{identity}.{expires}.\u00e9'.encode('latin-1')):
        response = client.get('/api/news/feed', headers={'X-App-Guest': bad})
        assert response.status_code == 401, bad
        assert response.headers['x-app-guest'] == 'renew'
        assert response.headers['cache-control'] == 'private, no-store'
    monkeypatch.setattr(app_guest, '_now', lambda: int(expires) + 1)
    assert client.get('/api/news/feed', headers={'X-App-Guest': good}).status_code == 401


def test_a_pass_never_rescues_a_rejected_account_session(client):
    # The app must learn that the person was signed out, not silently read on.
    headers = {'X-App-Guest': issue(client)['pass'], 'Authorization': 'Bearer expired'}
    response = client.get('/api/news/feed', headers=headers)
    assert response.status_code == 401
    assert 'x-app-guest' not in response.headers


def test_the_switch_closes_issued_passes_as_well_as_new_ones(client, monkeypatch):
    headers = {'X-App-Guest': issue(client)['pass']}
    monkeypatch.setitem(app_guest.settings.FEATURE_FLAGS, 'app_guest', False)
    assert client.post('/api/app/guest').status_code == 404
    assert client.get('/api/news/feed', headers=headers).status_code == 401


def test_passes_survive_a_restart(client, monkeypatch):
    headers = {'X-App-Guest': issue(client)['pass']}
    app_guest._load_key.cache_clear()
    assert client.get('/api/news/feed', headers=headers).status_code == 200


def test_reads_are_paced_per_pass_and_per_address(client, monkeypatch):
    monkeypatch.setattr(app_guest, 'READS_PER_PASS', 2)
    monkeypatch.setattr(app_guest, 'READS_PER_ADDRESS', 3)
    first, second = ({'X-App-Guest': issue(client)['pass']} for _ in range(2))
    assert [client.get('/api/news/feed', headers=first).status_code for _ in range(3)] == [200, 200, 429]
    # A fresh pass is not a fresh allowance for the same address.
    assert [client.get('/api/news/feed', headers=second).status_code for _ in range(2)] == [200, 429]
    limited = client.get('/api/news/feed', headers={**second, 'X-UI-Language': 'ru'})
    assert int(limited.headers['retry-after']) > 0
    assert 'Превышен лимит' in limited.json()['detail']


def test_issuing_is_paced_per_address(client, monkeypatch):
    monkeypatch.setattr(app_guest, 'PASSES_PER_ADDRESS', 2)
    assert [client.post('/api/app/guest').status_code for _ in range(3)] == [200, 200, 429]


def test_member_sessions_are_untouched_by_the_guest_limits(client, monkeypatch):
    monkeypatch.setattr(app_guest, 'READS_PER_ADDRESS', 1)
    monkeypatch.setattr(access.identity.web_auth_store.sessions, 'get_user_by_token',
                        lambda _: SimpleNamespace(id=7, email='reader@example.test'))
    headers = {'Authorization': 'Bearer member'}
    assert [client.get('/api/news/feed', headers=headers).status_code for _ in range(3)] == [200] * 3


def test_an_unwritable_data_directory_closes_the_feature_not_the_site(client, monkeypatch, tmp_path):
    monkeypatch.setattr(app_guest, 'KEY_PATH', tmp_path / 'missing' / 'app_guest.key')
    app_guest._load_key.cache_clear()
    assert client.post('/api/app/guest').status_code == 503


@pytest.mark.parametrize('path', ['/api/company/{n}/registry', '/api/v2/company/{n}/registry',
                                  '/api/news/corporate-events/detail?source={n}',
                                  '/api/market/stocks?refresh=true&n={n}'])
def test_reads_that_reach_another_service_have_their_own_small_allowance(client, monkeypatch, path):
    # Each of these calls the tax registry, the filing source or the exchange
    # feed, so an anonymous loop would spend our standing with them.
    import corporate_events
    import server.market.board as board
    import soliq_company
    reached = []

    async def rebuilt(*args, **kwargs):
        reached.append(1)
        return {}

    monkeypatch.setattr(soliq_company, 'fetch_company_registry', lambda ticker: reached.append(1) or {})
    monkeypatch.setattr(corporate_events, 'refresh_document', lambda source: reached.append(1) or {})
    monkeypatch.setattr(board, '_cached_market_board', rebuilt)
    monkeypatch.setattr(app_guest, 'UPSTREAM_READS_PER_ADDRESS', 2)
    headers = {'X-App-Guest': issue(client)['pass']}
    assert [client.get(path.format(n=n), headers=headers).status_code for n in range(3)] == [200, 200, 429]
    assert len(reached) == 2
    assert client.get('/api/news/feed', headers=headers).status_code == 200
