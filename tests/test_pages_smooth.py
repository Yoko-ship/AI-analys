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


@pytest.fixture
def ticker_news(monkeypatch):
    calls, state = [], {'stories': 'same', 'decisions': 0}
    monkeypatch.setattr(news_store, 'get_news_for_ticker',
                        lambda ticker, **asked: calls.append((ticker, asked)) or [{'id': len(calls), 'title': 't'}])
    monkeypatch.setattr(news_store, 'get_news_sentiment', lambda ticker, **_: {'ticker': ticker, 'count': 1})
    monkeypatch.setattr(news_store, 'feed_state', lambda: state['stories'])
    monkeypatch.setattr(news_store, 'decisions', lambda: state['decisions'])
    return calls, state


def test_a_companys_news_is_read_once_while_no_story_changed(ticker_news):
    calls, _ = ticker_news
    first = client.get('/api/news/ticker/hmkb?limit=30&days=90')
    again = client.get('/api/news/ticker/HMKB')
    assert first.status_code == 200 and first.json() == again.json() and len(calls) == 1
    assert first.json()['ticker'] == 'HMKB' and first.json()['count'] == 1 and first.json()['sentiment']['count'] == 1
    assert first.headers.get('x-max-age') == '60' or 'max-age=60' in (first.headers.get('cache-control') or '')
    client.get('/api/news/ticker/SQBN')
    assert [ticker for ticker, _ in calls] == ['HMKB', 'SQBN']


def test_a_new_story_or_an_editors_decision_shows_in_a_companys_news_at_once(ticker_news):
    calls, state = ticker_news
    shown = lambda: client.get('/api/news/ticker/HMKB').json()['items'][0]['id']  # noqa: E731
    assert shown() == 1
    state['stories'] = 'a story later'
    assert shown() == 2
    state['decisions'] = 1
    assert shown() == 3


def test_other_questions_about_a_companys_news_are_answered_directly(ticker_news):
    calls, _ = ticker_news
    for _ in range(2):
        client.get('/api/news/ticker/HMKB?limit=5')
        client.get('/api/news/ticker/HMKB?exclude_news_id=7')
    assert [asked['limit'] for _, asked in calls] == [5, 30, 5, 30]
    assert calls[1][1]['exclude_news_id'] == 7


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
    from server.company import chart_events, summaries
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
    monkeypatch.setattr(chart_events, 'prepare', ready('badges'))
    monkeypatch.setattr(summaries, 'prepare', ready('summaries'))
    asyncio.run(jobs._catalog_warm_once())
    assert {'news', 'bonds', 'comparison', 'badges', 'summaries'} <= set(done)


# ----------------------------------------------------------- a company's page
@pytest.fixture
def badges(monkeypatch):
    from server.company import chart_events
    calls, state = [], {'key': 'k', 'floor': 'f'}
    monkeypatch.setattr(chart_events, 'load', lambda ticker: calls.append(ticker) or [{'type': 'report', 'n': len(calls)}])
    monkeypatch.setattr(chart_events, '_tickers', lambda: ['HMKB', 'UZTL'])
    monkeypatch.setattr(chart_events, '_state', lambda: (state['key'], state['floor']))
    monkeypatch.setattr('catalogue.version.reviews', lambda: state['floor'])
    chart_events.clear()
    yield calls, state
    chart_events.clear()


def _badges(ticker):
    return client.get(f'/api/company/{ticker}/chart-events').json()['items']


def test_chart_badges_are_ready_before_the_page_is_opened(badges):
    from server.company import chart_events
    calls, state = badges
    asyncio.run(chart_events.prepare())
    assert calls == ['HMKB', 'UZTL']
    assert _badges('uztl') == [{'type': 'report', 'n': 2}] and len(calls) == 2
    assert _badges('NEW') and calls[2:] == ['NEW'], 'one that is not prepared is read when asked for'
    state['floor'] = 'a figure was withdrawn'
    assert _badges('HMKB')[0]['n'] == 4, 'never from the list made before the decision'


def test_one_broken_company_leaves_the_other_badges(badges, monkeypatch):
    from server.company import chart_events
    calls, _ = badges
    monkeypatch.setattr(chart_events, 'load', lambda ticker: 1 / 0 if ticker == 'HMKB' else calls.append(ticker) or [])
    asyncio.run(chart_events.prepare())
    assert _badges('UZTL') == [] and calls == ['UZTL']


def test_a_new_dividend_moves_the_badges(tmp_path, monkeypatch):
    from catalogue.storage import get_catalog_conn
    from server.company import chart_events
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'badges.db'))
    before = chart_events._state()
    conn = get_catalog_conn()
    with conn:
        conn.execute("INSERT INTO catalog_dividends (ticker, filing_id, decision_date, ordinary_amount) VALUES ('T', '1', '2026-01-02', 5)")
    conn.close()
    after = chart_events._state()
    assert after[0] != before[0] and after[1] == before[1]


def test_opening_a_share_does_not_read_every_figure_again(badges, monkeypatch):
    from server.company import chart_events
    asyncio.run(chart_events.prepare())
    monkeypatch.setattr(chart_events, '_state', lambda: 1 / 0)
    assert _badges('UZTL'), 'only the decisions are checked while a reader waits'


# ------------------------------------------------- the analysis on that page
SUMMARY = '/api/v1/issuers/{}/ai-report?standard=nsbu&scope=separate&lang={}&summary=true'


@pytest.fixture
def analyses(monkeypatch):
    import issuer_analysis_api
    from server.company import summaries
    calls, state = [], {'floor': 'f'}

    def snapshot(issuer, *_):
        if issuer['ticker'] == 'BROKEN':
            raise RuntimeError('unreadable')
        calls.append(issuer['ticker'])
        return {'organization_type': 'insurance' if issuer['ticker'] == 'INS' else 'bank'}
    monkeypatch.setattr(issuer_analysis_api.financials, 'resolve_issuer', lambda t: {'ticker': t.upper()})
    monkeypatch.setattr(issuer_analysis_api.financials, 'financial_snapshot', snapshot)
    monkeypatch.setattr(issuer_analysis_api.financials, 'classify_organization', lambda issuer, *_: 'insurance' if issuer['ticker'] == 'INS' else 'bank')
    monkeypatch.setattr(issuer_analysis_api.summary_card, 'build', lambda issuer, _snapshot, standard, period, scope, lang:
                        {'of': issuer['ticker'], 'lang': lang, 'period': period, 'n': len(calls)})
    monkeypatch.setattr(summaries, '_tickers', lambda: ['HMKB', 'BROKEN', 'INS'])
    monkeypatch.setattr(summaries, '_floor', lambda: state['floor'])
    monkeypatch.setattr('catalogue.version.fingerprint', lambda: 'k')
    summaries.clear()
    yield calls, state
    summaries.clear()


def test_the_short_analysis_is_ready_in_every_language(analyses):
    from server.company import summaries
    calls, state = analyses
    asyncio.run(summaries.prepare())
    assert calls == ['HMKB'], 'one reading of the figures serves the three languages'
    for lang in ('ru', 'uz', 'en'):
        assert client.get(SUMMARY.format('hmkb', lang)).json() == {'of': 'HMKB', 'lang': lang, 'period': None, 'n': 1}
    assert len(calls) == 1
    assert client.get(SUMMARY.format('HMKB', 'ru') + '&period=2025').json()['period'] == '2025'
    assert len(calls) == 2, 'another period is another question'
    state['floor'] = 'a report was withdrawn'
    assert client.get(SUMMARY.format('HMKB', 'ru')).json()['n'] == 3


def test_an_analysis_that_needs_a_download_is_read_when_asked(analyses):
    # An insurer's workbook comes from openinfo: a failed download must be
    # tried again by the next reader, not kept.
    from server.company import summaries
    calls, _ = analyses
    asyncio.run(summaries.prepare())
    client.get(SUMMARY.format('INS', 'ru'))
    client.get(SUMMARY.format('INS', 'ru'))
    assert calls.count('INS') == 2, 'and the background work downloads nothing'


def test_one_short_analysis_reads_each_source_once(analyses, monkeypatch):
    # 58 reads of one issuer's corrections for one page (2026-12-26).
    import issuer_analysis_api
    from catalogue import read_batch
    reads = []

    def snapshot(*_):
        for _i in range(3):
            read_batch.get('corrections', lambda: reads.append(1))
        return {'organization_type': 'bank'}
    monkeypatch.setattr(issuer_analysis_api.financials, 'financial_snapshot', snapshot)
    assert client.get(SUMMARY.format('HMKB', 'ru')).status_code == 200
    assert len(reads) == 1


def test_reading_the_last_audit_writes_nothing(tmp_path, monkeypatch):
    # Each read of the market's ratios saved all the audit rules again, twice.
    import audit.store as audit
    import dbx
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'audit.db'))
    run = audit.start_run('test')
    audit.latest_run()
    writes, execute = [], dbx.Cursor.execute

    def watched(self, sql, *args):
        if not sql.lstrip().upper().startswith(('SELECT', 'PRAGMA')):
            writes.append(sql)
        return execute(self, sql, *args)
    monkeypatch.setattr(dbx.Cursor, 'execute', watched)
    assert run and audit.latest_run() is None and audit.find_findings(ticker='HMKB') == []
    assert writes == []
