"""News, the bond list and the company comparison open from prepared answers.

Measured on production on 2026-12-26: the news list took 1.3-1.5 s and then
1.9-2.1 s on every visit, a comparison 1.9-2.2 s, the bond list 7.6 s when
nobody had opened it for a while. Each visit repeated the whole calculation.
"""
import asyncio
import json
import threading
import time

import pytest
from fastapi.testclient import TestClient

import api
import news_store
from server.catalog import jobs

client = TestClient(api.app)
pytestmark = pytest.mark.usefixtures('authenticated_reader')


def _until(check):
    for _ in range(300):
        if check():
            return True
        time.sleep(.01)
    return False


@pytest.fixture
def news(monkeypatch):
    calls = []

    def feed(**asked):
        calls.append(asked)
        asked['notes'].update(publishers=['A'], total=1)
        return [{'id': len(calls), 'title': 't'}]
    monkeypatch.setattr(news_store, 'get_news_feed', feed)
    monkeypatch.setattr(news_store, 'feed_state', lambda: 'same')
    return calls


def test_a_second_visit_reads_the_news_already_prepared(news):
    first = client.get('/api/news/feed?limit=60&days=30')
    again = client.get('/api/news/feed?limit=60&days=30')
    assert first.status_code == 200 and first.json() == again.json() and len(news) == 1
    assert 'max-age=60' in (first.headers.get('cache-control') or '') or first.headers.get('x-max-age') == '60'
    client.get('/api/news/feed?limit=60&days=7')
    assert len(news) == 2 and news[1]['days'] == 7


def test_new_stories_replace_the_prepared_list(news, monkeypatch):
    client.get('/api/news/feed')
    monkeypatch.setattr(news_store, 'feed_state', lambda: 'a story later')
    assert _until(lambda: client.get('/api/news/feed').json()['items'][0]['id'] == 2)


def test_an_editors_correction_is_never_shown_late(news, monkeypatch):
    client.get('/api/news/feed')
    monkeypatch.setattr(news_store, 'decisions', lambda: 1)
    assert client.get('/api/news/feed').json()['items'][0]['id'] == 2


def test_every_write_to_the_news_moves_its_state(tmp_path, monkeypatch):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'news.db'))
    story = {'url': 'https://e.uz/1', 'source': 'E', 'source_id': 'e', 'lang': 'ru', 'title': 'Новость',
             'published_at': '2026-12-26T10:00:00', 'relevant': True, 'relevance_score': .9, 'type': 'market'}
    seen = [news_store.feed_state()]
    for write in (lambda: news_store.upsert_news([story]),
                  lambda: news_store.set_image_urls({story['url']: 'https://e.uz/1.jpg'}),
                  lambda: news_store.set_translations({story['url']: {'en': 'News of the day', 'uz': 'Kun yangiligi'}}),
                  lambda: news_store.set_snippets({story['url']: 'Коротко о главном'}),
                  lambda: news_store.set_details({story['url']: {'ru': 'Подробно. ' * 60}})):
        write()
        seen.append(news_store.feed_state())
    assert len(set(seen)) == len(seen)


# ---------------------------------------------------------- the comparison
@pytest.fixture
def comparison(monkeypatch):
    from server.comparison import prepared, service
    calls, state = [], {'key': 'k', 'floor': 'f'}
    monkeypatch.setattr(service, 'compare', lambda *asked: calls.append(asked) or {'ok': True, 'n': len(calls)})
    monkeypatch.setattr(prepared, '_state', lambda: (state['key'], state['floor']))
    prepared.clear()
    yield calls, state
    prepared.clear()


def test_a_comparison_is_calculated_once_while_nothing_changed(comparison):
    calls, state = comparison
    path = '/api/company-comparison?tickers=HMKB,SQBN'
    assert client.get(path).json()['n'] == client.get(path).json()['n'] == 1
    assert client.get('/api/company-comparison?tickers=hmkb, sqbn').json()['n'] == 1, 'the same companies'
    state['key'] = 'a new filing'
    assert _until(lambda: client.get(path).json()['n'] == 2)
    state['floor'] = 'a figure was withdrawn'
    assert client.get(path).json()['n'] == 3


def test_a_wrong_company_is_still_named(comparison, monkeypatch):
    from server.comparison import service

    def unknown(*_):
        raise service.UnknownCompany('Unknown company')
    monkeypatch.setattr(service, 'compare', unknown)
    assert client.get('/api/company-comparison?tickers=NOSUCH').status_code == 404
    assert client.get('/api/company-comparison?tickers=A,B,C,D,E').status_code == 422
    assert client.get('/api/company-comparison?tickers=HMKB&period=soon').status_code == 422


# ------------------------------------------------------------- the bond list
def test_the_bond_list_is_served_while_the_next_one_is_prepared(monkeypatch):
    from server.bonds import prepared
    gate, calls = threading.Event(), []

    def build():
        calls.append(1)
        if len(calls) > 1:
            gate.wait(5)
        return json.dumps({'ok': True, 'n': len(calls)}).encode()
    monkeypatch.setattr(prepared, '_list', prepared.LastGood(build, max_age=0))
    assert client.get('/api/bonds').json()['n'] == 1
    assert client.get('/api/bonds').json()['n'] == 1, 'nobody waits for the second'
    gate.set()
    assert _until(lambda: client.get('/api/bonds').json()['n'] >= 2)


def test_the_pages_are_prepared_before_anyone_opens_them(monkeypatch):
    from server.bonds import prepared as bonds
    from server.catalog import issuer_service, peer_pack
    from server.comparison import prepared as comparison
    from server.market import multiples
    from server.news import prepared as news
    from server.terminal import market_table
    done = []

    def ready(name, fails=False):
        async def run():
            done.append(name)
            if fails:
                raise RuntimeError('one that fails must not cost the others')
        return run
    for module, name in ((multiples, 'prepare'), (market_table, 'aread'), (peer_pack, 'abuild'), (issuer_service, 'aregistry')):
        monkeypatch.setattr(module, name, ready('old'))
    monkeypatch.setattr(news, 'prepare', ready('news', fails=True))
    monkeypatch.setattr(bonds, 'prepare', ready('bonds'))
    monkeypatch.setattr(comparison, 'prepare', ready('comparison'))
    asyncio.run(jobs._catalog_warm_once())
    assert {'news', 'bonds', 'comparison'} <= set(done)
