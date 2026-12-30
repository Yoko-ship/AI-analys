"""Drawings, the set of indicators and «Мои стратегии» in a member's profile (docs/chart-backtest/contract.md)."""
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import api
import server.auth.access as access
from tests.test_postgres_accounts import pg_store  # noqa: F401 — the disposable database

LINE = {'id': 'd1', 'tool': 'trend', 'points': [{'time': 1766620800, 'price': 100.5}, {'time': 1766707200, 'price': 101}],
        'splits': [['2024-11-26', 0.2]], 'color': '#ff6b7a'}
RULE = {'left': {'id': 'rsi', 'params': {'n': 14}}, 'op': 'xb', 'right': {'id': 'num', 'value': 30}}
STRATEGY = {'buy': [RULE], 'sell': [], 'buyMode': 'all', 'sellMode': 'any', 'hold': False,
            'stop': 8, 'take': 0, 'maxHold': 0, 'partPct': 50, 'partGain': 10.5}
SAVED = {'name': 'Тренд + RSI — моя', 'strategy': STRATEGY, 'result': {'net_pct': 24.1, 'where': 'URTS, D · 3Г'}}


# ---- what is refused before anything is stored

class Untouched:
    def __getattr__(self, name):
        raise AssertionError('an invalid request reached the store')


@pytest.fixture
def strict(monkeypatch, authenticated_reader):
    import web_auth
    monkeypatch.setattr(web_auth, 'web_auth_store', SimpleNamespace(charting=Untouched()))
    return TestClient(api.app)


@pytest.mark.parametrize('items', [
    [{**LINE, 'tool': 'virus'}], [{**LINE, 'more': 1}], [{**LINE, 'id': ''}], [{**LINE, 'color': 'red'}], [{**LINE, 'text': 'x' * 81}],
    [{**LINE, 'points': []}], [{**LINE, 'points': LINE['points'] * 201}], [LINE, LINE], [{**LINE, 'id': str(i)} for i in range(101)],
    [{**LINE, 'points': [{'time': 1, 'price': 'x'}]}], [{**LINE, 'splits': [['yesterday', 2]]}], 'text',
])
def test_drawings_that_cannot_be_drawn_are_refused(strict, items):
    assert strict.put('/api/chart-drawings/AAAA', json={'items': items, 'revision': None}).status_code == 422


def test_a_number_that_is_not_finite_is_refused(strict):
    body = '{"items":[{"id":"a","tool":"hline","points":[{"time":1,"price":1e999}],"splits":[]}]}'
    assert strict.put('/api/chart-drawings/AAAA', content=body, headers={'Content-Type': 'application/json'}).status_code == 422
    assert strict.put('/api/chart-drawings/not a ticker', json={'items': []}).status_code == 422


@pytest.mark.parametrize('body', [
    {**SAVED, 'name': ' '}, {**SAVED, 'name': 'x' * 61}, {**SAVED, 'user_id': 8}, {**SAVED, 'strategy': {**STRATEGY, 'extra': 1}},
    {**SAVED, 'strategy': {**STRATEGY, 'buy': [RULE] * 5}}, {**SAVED, 'strategy': {**STRATEGY, 'stop': -1}},
    {**SAVED, 'strategy': {**STRATEGY, 'buy': [{**RULE, 'op': 'eval'}]}}, {**SAVED, 'strategy': {**STRATEGY, 'buy': [{**RULE, 'right': {'id': 'num'}}]}},
    {**SAVED, 'strategy': {**STRATEGY, 'buy': []}}, {**SAVED, 'result': {'net_pct': 1, 'where': 'x' * 200}},
])
def test_strategies_that_cannot_be_run_are_refused(strict, body):
    assert strict.post('/api/backtest/strategies', json=body).status_code == 422


def test_the_set_of_indicators_is_short_plain_names(strict):
    for indicators in (['x' * 41], ['a b'], ['rsi', 'rsi'], [f'i{n}' for n in range(41)], [1]):
        assert strict.put('/api/chart-settings', json={'indicators': indicators}).status_code == 422


@pytest.mark.parametrize('method, path', [('GET', '/api/chart-drawings/AAAA'), ('PUT', '/api/chart-drawings/AAAA'), ('GET', '/api/chart-settings'),
                                          ('PUT', '/api/chart-settings'), ('GET', '/api/backtest/strategies'), ('POST', '/api/backtest/strategies'),
                                          ('PATCH', '/api/backtest/strategies/1'), ('DELETE', '/api/backtest/strategies/1')])
def test_members_only(monkeypatch, tmp_path, method, path):
    from server.auth import app_guest
    monkeypatch.setattr(app_guest, 'KEY_PATH', tmp_path / 'app_guest.key')
    monkeypatch.setitem(app_guest.settings.FEATURE_FLAGS, 'app_guest', True)
    monkeypatch.setattr(access.identity.web_auth_store.sessions, 'get_user_by_token', lambda _: None)
    client = TestClient(api.app)
    guest = {'X-App-Guest': client.post('/api/app/guest').json()['pass']}
    for headers in ({}, guest, {'Authorization': 'Bearer nobody'}):
        assert client.request(method, path, headers=headers, json={}).status_code == 401


def test_a_store_that_fails_says_so_and_nothing_else(monkeypatch, authenticated_reader):
    import web_auth

    def down(*_):
        raise RuntimeError('password=hunter2')
    monkeypatch.setattr(web_auth, 'web_auth_store', SimpleNamespace(charting=SimpleNamespace(strategies=down)))
    response = TestClient(api.app).get('/api/backtest/strategies')
    assert response.status_code == 503 and 'hunter2' not in response.text and response.headers['cache-control'].endswith('no-store')


# ---- in a real PostgreSQL

@pytest.fixture
def members(pg_store, monkeypatch):  # noqa: F811
    import web_auth
    monkeypatch.setattr(web_auth, 'web_auth_store', pg_store)
    client = TestClient(api.app)

    def join(name):
        user, token = pg_store.accounts.register_user(f'{name}@example.test', 'example-pass-123')
        return user, lambda method, path, body=None: client.request(method, path, json=body, headers={'Authorization': 'Bearer ' + token})
    return pg_store, join


def test_drawings_are_kept_for_every_share_and_no_device_overwrites_another(members):
    _, join = members
    (_, alice), (_, bob) = join('alice'), join('bob')
    path = '/api/chart-drawings/aaaa'
    assert alice('GET', path).json() == {'ok': True, 'items': [], 'revision': 0}
    assert alice('PUT', path, {'items': [LINE], 'revision': None}).json() == {'ok': True, 'items': [LINE], 'revision': 1}
    other = alice('PUT', path, {'items': [], 'revision': 0})
    assert other.status_code == 409, 'a device that has not seen the line must not erase it'
    assert alice('GET', '/api/chart-drawings/AAAA').json() == {'ok': True, 'items': [LINE], 'revision': 1}
    assert alice('PUT', path, {'items': [], 'revision': 1}).json()['revision'] == 2
    assert alice('PUT', path, {'items': [LINE], 'revision': 1}).status_code == 409, 'a deletion is a change too'
    assert alice('GET', '/api/chart-drawings/BBBB').json()['items'] == [] == bob('GET', path).json()['items']


def test_two_first_saves_at_once_keep_one(members):
    from concurrent.futures import ThreadPoolExecutor
    _, join = members
    _, alice = join('racer')
    with ThreadPoolExecutor(4) as pool:
        codes = sorted(pool.map(lambda i: alice('PUT', '/api/chart-drawings/AAAA', {'items': [{**LINE, 'id': f'd{i}'}], 'revision': 0}).status_code, range(4)))
    assert codes == [200, 409, 409, 409]


def test_the_set_of_indicators_comes_back(members):
    _, join = members
    _, alice = join('settings')
    assert alice('GET', '/api/chart-settings').json() == {'ok': True, 'settings': {'indicators': []}}
    assert alice('PUT', '/api/chart-settings', {'indicators': ['ma50', 'rsi']}).json() == {'ok': True, 'settings': {'indicators': ['ma50', 'rsi']}}
    assert alice('GET', '/api/chart-settings').json()['settings']['indicators'] == ['ma50', 'rsi']


def test_strategies_are_saved_renamed_replaced_and_deleted_by_their_owner(members):
    """§8.20."""
    _, join = members
    (_, alice), (_, bob) = join('author'), join('stranger')
    item = alice('POST', '/api/backtest/strategies', SAVED).json()['item']
    assert {k: item[k] for k in SAVED} == SAVED and isinstance(item['id'], str)
    path = '/api/backtest/strategies/' + item['id']
    again = alice('POST', '/api/backtest/strategies', {**SAVED, 'name': 'ТРЕНД + RSI — МОЯ', 'result': None}).json()['item']
    assert again['id'] == item['id'] and again['result'] is None, 'the same name replaces'
    second = alice('POST', '/api/backtest/strategies', {**SAVED, 'name': 'Second'}).json()['item']
    assert [i['id'] for i in alice('GET', '/api/backtest/strategies').json()['items']] == [second['id'], item['id']]
    renamed = alice('PATCH', path, {'name': 'Renamed'}).json()['item']
    assert renamed['name'] == 'Renamed' and renamed['strategy'] == STRATEGY and renamed['revision'] == again['revision'] + 1
    assert [i['name'] for i in alice('GET', '/api/backtest/strategies').json()['items']] == ['Second', 'Renamed'], 'a rename moves nothing'
    assert alice('PATCH', path, {'name': 'second'}).status_code == 409, 'two of one name could not be told apart'
    assert alice('PATCH', path, {'name': 'Late', 'revision': item['revision']}).status_code == 409
    assert alice('PATCH', path, {}).status_code == 422
    assert bob('PATCH', path, {'name': 'Mine'}).status_code == 404 == bob('DELETE', path).status_code
    assert bob('GET', '/api/backtest/strategies').json()['items'] == []
    assert alice('DELETE', path).status_code == 200 and alice('DELETE', path).status_code == 404


def test_fifty_strategies_and_no_more(members):
    _, join = members
    _, alice = join('collector')
    codes = [alice('POST', '/api/backtest/strategies', {**SAVED, 'name': f'S{n}'}).status_code for n in range(51)]
    assert codes == [200] * 50 + [422]
    assert alice('POST', '/api/backtest/strategies', {**SAVED, 'name': 's7'}).status_code == 200, 'replacing one is not a new one'


def test_the_export_holds_them_and_they_go_with_the_account(members):
    store, join = members
    user, alice = join('leaver')
    alice('PUT', '/api/chart-drawings/AAAA', {'items': [LINE]})
    alice('PUT', '/api/chart-settings', {'indicators': ['rsi']})
    alice('POST', '/api/backtest/strategies', SAVED)
    exported = store.profile.export_user_data(user.id)
    assert exported['chart']['drawings'] == {'AAAA': [LINE]} and exported['chart']['indicators'] == ['rsi']
    assert exported['chart']['strategies'][0]['name'] == SAVED['name']
    assert store.profile.delete_account(user.id, user.email, password='example-pass-123')
    with store.database.connect() as conn:
        for table in ('web_chart_drawings', 'web_chart_settings', 'web_backtest_strategies'):
            assert conn.execute(f'SELECT COUNT(*) AS n FROM {table}').fetchone()['n'] == 0
