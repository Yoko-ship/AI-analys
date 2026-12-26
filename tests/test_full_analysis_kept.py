"""A full analysis is shown at once while its successor is made.

Catalog pages waited 0.8-1.5 s for the analysis on production (2026-12-26).
Every refresh of the market board saves all securities again, and the time of
that save was part of the question, so analyses kept for 5 minutes were lost
after one.
"""
from copy import deepcopy
from threading import Event

import pytest

import catalogue.market_store as market_store
import issuer_financials
import sector_report_service as service
from reporting import read_cache, reads, store

ISSUER = {'id': '8', 'ticker': 'HMKB', 'tickers': ['HMKB', 'HMKBP'], 'isin': 'UZ7011340005',
          'security': {'ticker': 'HMKB', 'share_type': 'ordinary', 'last_price': 118.0, 'close_price': 116.0,
                       'last_trade_date': '2026-11-06', 'updated_at': '2026-12-25T16:31:58'},
          'index': {'org_id': '8', 'last_synced_at': '2026-10-17 12:20:48'}}
MINUTE = 60


@pytest.fixture
def site(monkeypatch):
    class Site:
        made, clock, revision, status, quotes, gate = [], 1000.0, 'monday', 'available', {}, None

        def read(self, issuer=ISSUER, period=None):
            return reads.read_report(deepcopy(issuer), 'nsbu', period, 'separate', 'ru')['n']

    site = Site()

    def make(issuer, *args, **kwargs):
        if site.gate:
            assert site.gate.wait(5)
        site.made.append(issuer['ticker'])
        return {'status': site.status, 'n': len(site.made), 'data_quality': []}
    site.made = []
    monkeypatch.setattr(service, 'sector_report', make)
    monkeypatch.setattr(service, 'public_report', deepcopy)
    monkeypatch.setattr(read_cache, 'monotonic', lambda: site.clock)
    monkeypatch.setattr(read_cache, 'BEHIND_DELAY_S', 0)
    monkeypatch.setattr(read_cache, '_revision', lambda *a: site.revision)
    monkeypatch.setattr(market_store, 'get_all_quotes', lambda: site.quotes)
    monkeypatch.setattr(market_store, 'get_all_listings', dict)
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda ticker: {**deepcopy(ISSUER), 'ticker': ticker})
    return site


def saved_again(**changed):
    issuer = deepcopy(ISSUER)
    issuer['security'].update(updated_at='2026-12-25T16:33:00', **changed)
    issuer['index']['last_synced_at'] = '2026-12-25 16:33:00'
    return issuer


def test_saving_the_same_prices_again_does_not_drop_a_kept_analysis(site):
    assert [site.read(), site.read(saved_again()), site.read(saved_again(last_price=119.0))] == [1, 1, 1]
    assert site.made == ['HMKB']


def test_another_share_class_is_another_analysis(site):
    site.read()
    assert site.read(saved_again(share_type='preferred')) == 2


def test_an_older_analysis_is_shown_while_the_next_is_made(site):
    site.read()
    site.clock += 40 * MINUTE
    site.gate = Event()
    assert [site.read(), site.read()] == [1, 1], 'nobody waits'
    site.gate.set()
    read_cache.settle()
    assert len(site.made) == 2, 'made once for them all'
    assert site.read() == 2


def test_a_changed_filing_or_decision_is_never_shown_late(site):
    site.read()
    site.revision = 'tuesday'
    assert site.read() == 2


@pytest.mark.parametrize('minutes, shown', [(10, 1), (16, 2)])
def test_a_changed_price_is_late_by_minutes_at_most(site, minutes, shown):
    site.quotes = {'UZ7011340005': {'isin': 'UZ7011340005', 'close_price': 116, 'updated_at': 'a'}}
    site.read()
    site.clock += minutes * MINUTE
    site.quotes = {'UZ7011340005': {'isin': 'UZ7011340005', 'close_price': 120, 'updated_at': 'b'}}
    assert site.read() == shown


def test_another_companys_price_changes_nothing(site):
    site.read()
    site.clock += 40 * MINUTE
    site.quotes = {'UZ7000000000': {'isin': 'UZ7000000000', 'close_price': 5}}
    assert site.read() == 1


def test_an_analysis_nobody_confirmed_for_hours_is_not_shown(site):
    site.read()
    site.clock += 181 * MINUTE
    assert site.read() == 2


def test_an_analysis_that_became_incomplete_is_not_hidden_behind_the_old_one(site):
    site.read()
    site.clock += 6 * MINUTE
    site.status = 'stale'
    assert site.read() == 1
    read_cache.settle()
    assert site.read() == 3, 'the reader sees the present state'


def test_a_failed_remake_leaves_the_kept_analysis(site, monkeypatch):
    site.read()
    site.clock += 6 * MINUTE

    def failed(*args, **kwargs):
        raise ValueError('no connection')
    monkeypatch.setattr(service, 'sector_report', failed)
    assert site.read() == 1
    read_cache.settle()
    assert site.read() == 1


def publish(ticker, issuer_id, lang='ru', standard='nsbu'):
    with store.connect() as c:
        c.execute('INSERT INTO sector_runs VALUES (?,?,?,?,?,?,?,?,?)',
                  (ticker + lang + standard, issuer_id, ticker, lang, standard, '2026Q3', 'available', '2026-12-01', '{}'))
        c.execute('INSERT INTO sector_publications VALUES (?,?,?,?)', (issuer_id, lang, standard, ticker + lang + standard))


def test_published_analyses_are_ready_before_the_first_reader(site):
    publish('HMKB', '8')
    publish('SQBN', '9')
    publish('KVTS', '10', standard='ifrs')
    reads.keep_ready()
    assert sorted(site.made) == ['HMKB', 'SQBN'], 'and an analysis nobody opened is not published'
    site.read()
    reads.keep_ready()
    assert len(site.made) == 2


def test_a_kept_analysis_is_made_again_before_a_reader_would_wait(site):
    site.read()
    site.clock += 6 * MINUTE
    reads.keep_ready()
    assert len(site.made) == 1, 'nothing has changed'
    site.clock += 6 * MINUTE
    site.quotes = {'UZ7011340005': {'isin': 'UZ7011340005', 'close_price': 120}}
    reads.keep_ready()
    assert len(site.made) == 2
    site.revision = 'tuesday'
    site.clock += 6 * MINUTE
    reads.keep_ready()
    assert len(site.made) == 3
    site.clock += 121 * MINUTE
    reads.keep_ready()
    assert len(site.made) == 4
    assert site.read() == 4 and len(site.made) == 4


def test_background_work_stops_at_its_share_of_the_minute(site, monkeypatch):
    for n in range(4):
        publish(f'T{n}', str(n))
    make = service.sector_report

    def slow(*args, **kwargs):
        site.clock += 3
        return make(*args, **kwargs)
    monkeypatch.setattr(service, 'sector_report', slow)
    reads.keep_ready(5)
    assert len(site.made) == 2
    reads.keep_ready(5)
    assert len(set(site.made)) == 4, 'and goes on where it stopped'


def test_one_that_cannot_be_kept_is_not_tried_every_minute(site):
    publish('HMKB', '8')
    site.status = 'quality_blocked'
    for _ in range(5):
        reads.keep_ready()
        site.clock += 6 * MINUTE
    assert len(site.made) == 1
    site.clock += 60 * MINUTE
    reads.keep_ready()
    assert len(site.made) == 2


def test_questions_nobody_asks_any_more_are_let_go(site):
    site.read(period='2025')
    site.clock += 25 * 60 * MINUTE
    reads.keep_ready()
    assert len(site.made) == 1


def test_figures_that_change_while_it_is_made_are_read_again_soon(site, monkeypatch):
    publish('HMKB', '8')
    revisions = iter(['before', 'after'])
    monkeypatch.setattr(read_cache, '_revision', lambda *a: next(revisions, 'after'))
    reads.keep_ready()
    site.clock += 6 * MINUTE
    reads.keep_ready()
    assert len(site.made) == 2, 'not after an hour'


def test_the_next_one_is_begun_after_the_reader_has_theirs(site, monkeypatch):
    """Both on one processor core: begun at once it slowed the answer it was
    meant to speed up."""
    monkeypatch.setattr(read_cache, 'BEHIND_DELAY_S', 60)
    site.read()
    site.clock += 6 * MINUTE
    assert site.read() == 1 and len(site.made) == 1
    read_cache.settle()
    assert len(site.made) == 2, 'whoever settles does not wait the minute'


URL = '/api/v1/issuers/{}/ai-report?standard=nsbu&scope=separate&lang=ru'


@pytest.fixture
def page(site, monkeypatch):
    """The route as a page asks it, and the companies looked up for it."""
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    import issuer_analysis_api
    looked_up, resolve = [], issuer_financials.resolve_issuer
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda ticker: looked_up.append(ticker) or resolve(ticker.upper()))
    app = FastAPI()
    app.include_router(issuer_analysis_api.router)
    client = TestClient(app)
    site.looked_up = looked_up
    site.get = lambda ticker='HMKB': client.get(URL.format(ticker))
    return site


def test_a_ready_analysis_is_sent_as_it_was_without_looking_anything_up(page):
    """Sending one that was ready still took the live server 0.5-0.8 s."""
    first = page.get()
    second, third = page.get(), page.get('hmkb')
    assert first.content == second.content == third.content and first.json()['n'] == 1
    plain = lambda answer: {k: v for k, v in answer.headers.items() if k != 'server-timing'}
    assert plain(first) == plain(second) and 'max-age=300' in second.headers['cache-control']
    assert page.looked_up == ['HMKB'], 'only the first reader needed the company'


def test_a_ready_analysis_is_held_back_like_any_other(page):
    page.get()
    page.revision = 'tuesday'
    assert page.get().json()['n'] == 2
    page.clock += 10 * MINUTE
    assert page.get().json()['n'] == 2, 'shown while the next is made'
    read_cache.settle()
    assert page.get().json()['n'] == 3
    page.clock += 181 * MINUTE
    assert page.get().json()['n'] == 4


def test_the_next_one_reads_the_company_again(page):
    page.get()
    page.clock += 10 * MINUTE
    page.get()
    read_cache.settle()
    assert page.looked_up == ['HMKB', 'HMKB']


def test_an_analysis_made_ready_ahead_is_sent_directly(page):
    publish('HMKB', '8')
    reads.keep_ready()
    page.looked_up.clear()
    assert page.get().json()['n'] == 1 and page.looked_up == []


@pytest.fixture
def workbooks(site, monkeypatch, tmp_path):
    """Each analysis reads the workbook of its own company."""
    from collectors.openinfo import cache, settings
    monkeypatch.setattr(settings, 'EXCEL_CACHE_PATH', tmp_path / 'workbooks.json')
    make = service.sector_report

    def reading(issuer, *args, **kwargs):
        cache._get_excel_cache(issuer['ticker'])
        cache.retained_filing_workbook(issuer['ticker'])
        if site.during:
            site.during.pop()()
        return make(issuer, *args, **kwargs)
    site.during = []
    monkeypatch.setattr(service, 'sector_report', reading)
    return cache


def test_another_companys_saved_workbook_drops_nothing(site, workbooks):
    """The background worker saves workbooks all day, and each one dropped every
    kept analysis: on production almost every visit made its own again."""
    workbooks._set_excel_cache('HMKB', {'v': 1})
    site.read()
    workbooks._set_excel_cache('KVTS', {'v': 1})
    assert site.read() == 1
    workbooks._set_excel_cache('HMKB', {'v': 2})
    assert site.read() == 2


def test_a_workbook_that_was_missing_is_noticed_when_it_comes(site, workbooks):
    site.read()
    workbooks._set_excel_cache('HMKB', {'v': 1})
    assert site.read() == 2


def test_a_workbook_that_changes_while_it_is_read_is_read_again(site, workbooks):
    workbooks._set_excel_cache('HMKB', {'v': 1})
    site.during.append(lambda: workbooks._set_excel_cache('HMKB', {'v': 2}))
    site.read()
    assert site.read() == 2
    assert site.read() == 2


FILED = {'ok': True, 'parser_version': 'v5', 'financial_revision': 'r1', 'content_sha256': 'c1',
         'sheets': [{'rows': [1]}], 'warnings': []}


@pytest.mark.parametrize('happens', ['read again', 'asked for', 'archived'])
def test_a_workbook_saved_again_with_nothing_new_drops_nothing(site, workbooks, monkeypatch, happens):
    """The worker reads each filing again daily, notes when it tried, and moves
    the oldest of more than 500 to the archive: four of eight companies lost
    their analysis within ten minutes (production, 2026-12-26 12:42)."""
    workbooks._set_excel_cache('HMKB', FILED)
    site.read()
    if happens == 'read again':
        workbooks._set_excel_cache('HMKB', dict(FILED))
    elif happens == 'asked for':
        assert workbooks.claim_excel_refresh('HMKB', 'r1')
    else:
        monkeypatch.setattr(workbooks, 'KEPT', 1)
        workbooks._set_excel_cache('KVTS', FILED)
        assert not (workbooks.entries_dir() / workbooks._entry_name('HMKB')).exists()
    assert site.read() == 1
    workbooks._set_excel_cache('HMKB', {**FILED, 'content_sha256': 'c2', 'sheets': [{'rows': [2]}]})
    assert site.read() == 2


def test_a_workbook_whose_check_failed_is_part_of_the_answer(site, workbooks):
    workbooks._set_excel_cache('HMKB', FILED)
    site.read()
    workbooks.failed_excel_refresh('HMKB')
    assert site.read() == 2


def test_the_language_most_read_is_prepared_first(monkeypatch):
    from reporting import reads, store
    asked = []
    monkeypatch.setattr(store, 'published', lambda standard: [('A', 'en'), ('A', 'ru'), ('B', 'en'), ('B', 'ru')])
    monkeypatch.setattr(read_cache, 'due', lambda published: asked.extend((q[0], q[4]) for q in published) or [])
    reads.keep_ready()
    assert asked == [('A', 'ru'), ('B', 'ru'), ('A', 'en'), ('B', 'en')]


def test_the_answer_says_where_its_time_went(page):
    """In numbers the browser shows, because the live server cannot be watched."""
    page.revision = ('figures', 'files', 'decisions')
    assert 'new' in page.get().headers['server-timing']
    kept = page.get().headers['server-timing']
    assert 'check;dur=' in kept and 'kept' in kept
    page.revision = ('figures', 'files', 'a decision')
    changed = page.get().headers['server-timing']
    assert 'decisions' in changed and 'make;dur=' in changed
    page.revision = ({'day': '1', 'catalog_ratios': '1', 'facts': '1'}, 'files', 'a decision')
    page.get()
    page.revision = ({'day': '1', 'catalog_ratios': '2', 'facts': '1'}, 'files', 'a decision')
    assert 'desc="catalog_ratios"' in page.get().headers['server-timing'], 'which table of the figures'
