"""A catalogue page is ready before anyone opens it.

Measured on production on 2026-12-26: an issuer's page waited 0.9-2.0 s for its
figures, then a bank's comparison another 2.0-2.7 s and an industrial issuer's
analysis 2.0-2.2 s. The quality list had already drawn every issuer's page in
the background and thrown it away; the comparison read the same filings a
second and a third time; the analysis read the whole market twice for one
company, and its answer was never kept on PostgreSQL.
"""
import json
from copy import deepcopy
from pathlib import Path

import pytest

import dbx
import issuer_financials
import sector_report_service as service
from catalogue import read_batch
from reporting import read_cache, reads
from server.catalog import filing_checks, issuer_lines, issuer_service as svc, peer_pack

FIXTURES = Path(__file__).parent / 'fixtures'


@pytest.fixture
def site(monkeypatch):
    issuers = json.loads((FIXTURES / 'catalog_issuers.json').read_text(encoding='utf-8'))
    issuers.pop('_source', None)
    issuers = {t: issuers[t] for t in ('ABKZ', 'HMKB')}
    state = {'key': 'monday', 'reads': []}

    def columns(ticker, **kw):
        state['reads'].append(ticker)
        f = issuers[ticker]
        return {'template': f['kind'], 'columns': [{'key': k} for k in f['columns']],
                'rows': [{'id': line, 'cells': {k: {'value': x} for k, x in zip(f['columns'], values)}}
                         for line, values in f['lines'].items()]}
    monkeypatch.setattr(peer_pack, 'load_columns', columns)
    monkeypatch.setattr(peer_pack, 'fingerprint', lambda: state['key'])
    monkeypatch.setattr(peer_pack, 'build', lambda: {
        'version': state['key'], 'issuers': {t: {**f, 'name': t, 'sector': 'other'} for t, f in issuers.items()}})
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: {})
    monkeypatch.setattr(svc, 'share_classes', lambda ticker: [])
    monkeypatch.setattr(svc, '_cbu_stamp', lambda: 'none')
    monkeypatch.setattr(svc, '_bank_cbu', lambda co, issuers: {})
    monkeypatch.setattr(filing_checks, 'issuer_docs', lambda ticker: [])
    svc.clear()
    yield state
    svc.clear()


def test_the_quality_list_leaves_every_page_ready(site):
    cold = {t: (svc.statement(t), svc.compare(t)) for t in ('ABKZ', 'HMKB')}
    svc.clear()
    svc.registry()
    site['reads'].clear()
    ready = {t: (svc.statement(t), svc.compare(t)) for t in ('ABKZ', 'HMKB')}
    assert site['reads'] == [], 'a reader must not read filings the server has already read'
    assert ready == cold


def test_a_page_and_its_comparison_read_the_filings_once(site):
    svc.statement('HMKB')
    once = len(site['reads'])
    svc.compare('HMKB')
    svc.compare('HMKB', market={'HMKB': {'pe': 5}}, market_key='today')
    assert len(site['reads']) == once


def test_a_new_filing_is_never_hidden_by_a_ready_page(site):
    svc.registry()
    site['key'] = 'tuesday'
    site['reads'].clear()
    svc.statement('ABKZ')
    assert set(site['reads']) == {'ABKZ'}


def test_pages_drawn_while_a_filing_arrived_are_not_kept_for_the_new_state(site, monkeypatch):
    real = svc._registry_row

    def row(ticker):
        site['key'] = 'tuesday'
        return real(ticker)
    monkeypatch.setattr(svc, '_registry_row', row)
    svc.registry()
    assert svc._ready[0] == 'monday'


# ----------------------------------------------------------- the comparison
@pytest.fixture
def compared(site, monkeypatch, authenticated_reader):
    """The comparison's route over the two issuers, with today's prices and every calculation noted."""
    import api
    from fastapi.testclient import TestClient
    import catalogue.version as version
    from server.catalog import issuer_compare
    from server.metrics import base
    from server.terminal import market_table
    state = {**site, 'figures': 'monday', 'decision': '', 'pe': 5, 'made': []}
    real = issuer_compare.compare_view

    def compare_view(co, sector, group, sectors, market, cbu):
        if state.get('hold'):
            state['hold'].wait(5)
        state['made'].append((co.ticker, bool(market)))
        return real(co, sector, group, sectors, market, cbu)
    monkeypatch.setattr(issuer_compare, 'compare_view', compare_view)
    monkeypatch.setattr(version, 'recent', lambda: _figures(state['figures']))
    monkeypatch.setattr(version, 'reviews', lambda: state['decision'])
    monkeypatch.setattr(peer_pack, 'current', lambda: peer_pack.build())
    monkeypatch.setattr(base, 'current', lambda: {})
    monkeypatch.setattr(base, 'read', lambda: {})
    tables = {}
    monkeypatch.setattr(market_table, 'peek', lambda: tables.setdefault(
        state['pe'], {'rows': [{'ticker': 'HMKB', 'pe': state['pe']}, {'ticker': 'ABKZ', 'pe': 7}]}))
    client = TestClient(api.app)
    yield lambda ticker='HMKB', **asked: client.get(f'/api/catalog/issuer/{ticker}/compare', params=asked), state


def _pe(answer):
    body = answer.json()
    return body['years'][str(body['live'])]['at']['HMKB']['pe']


def test_a_comparison_is_ready_before_its_first_reader(compared):
    from server.catalog import compare_ready
    read, state = compared
    compare_ready.keep_ready()
    assert sorted(state['made']) == [('ABKZ', False), ('HMKB', False)]
    state['made'].clear()
    for ticker in ('ABKZ', 'hmkb'):
        answer = read(ticker)
        assert answer.status_code == 200 and answer.json() == json.loads(json.dumps(svc.compare(ticker)))
        assert 'max-age=300' in (answer.headers.get('cache-control') or '') or answer.headers.get('x-max-age') == '300'
    assert state['made'] == [('ABKZ', False), ('HMKB', False)], 'only the exact answer it is checked against'


def test_a_pass_that_finds_nothing_new_makes_nothing_and_one_pass_is_limited(compared):
    from server.catalog import compare_ready
    _, state = compared
    compare_ready.keep_ready(budget_s=0)
    assert state['made'] == []
    compare_ready.keep_ready()
    compare_ready.keep_ready()
    assert len(state['made']) == 2
    state['figures'] = 'tuesday'
    compare_ready.keep_ready()
    assert len(state['made']) == 4, 'and the next filing is read in before anyone asks'


def test_a_new_price_keeps_nobody_waiting_and_is_calculated_once(compared):
    import threading
    import time
    read, state = compared
    assert _pe(read(market='true')) == 5
    read()
    state['made'].clear()
    state['hold'], state['pe'] = threading.Event(), 6
    assert [_pe(read(market='true')) for _ in range(3)] == [5, 5, 5], 'the kept answer while the next is made'
    state['hold'].set()
    deadline = time.monotonic() + 5
    while _pe(read(market='true')) != 6 and time.monotonic() < deadline:
        time.sleep(.01)
    assert _pe(read(market='true')) == 6
    read()
    assert state['made'] == [('HMKB', True)], 'a price changes no comparison without prices'


def test_a_withdrawn_figure_is_never_compared_late(compared):
    read, state = compared
    read()
    state['decision'] = 'hold'
    read()
    assert len(state['made']) == 2


def test_a_comparison_that_cannot_be_made_says_why(compared, monkeypatch):
    from server.catalog import usd_rates
    read, _ = compared

    def absent(*_a, **_k):
        raise ValueError('no such issuer')
    monkeypatch.setattr(usd_rates, 'period_rates', lambda keys: (_ for _ in ()).throw(usd_rates.RatesUnavailable('off')))
    assert read(ccy='USD').status_code == 503
    assert read(ccy='EUR').status_code == 422
    monkeypatch.setattr(peer_pack, 'load_columns', absent)
    assert read('NOSUCH').status_code == 404


# ------------------------------------------------------------- the analysis
def test_one_companys_report_reads_the_market_once(monkeypatch):
    import catalogue.version as version
    state = ['monday']
    monkeypatch.setattr(version, 'read', lambda: _figures(state[0]))
    calls = []
    monkeypatch.setattr(issuer_financials, 'get_all_financials', lambda form: calls.append(form) or {'KVTS': {'org_type': 'jsc'}})
    issuer = {'ticker': 'KVTS', 'name': 'Kvarts'}
    with read_batch.scope():
        assert issuer_financials.classify_organization(issuer) == 'non_financial'
        assert issuer_financials.sector_template_code(issuer) == 'non_financial'
        issuer_financials.classify_organization(issuer, 'ifrs')
    assert calls == ['NSBU', 'MSFO']
    issuer_financials.classify_organization(issuer)
    assert len(calls) == 2, 'nor for the next company while the figures stand'
    state[0] = 'tuesday'
    issuer_financials.classify_organization(issuer)
    assert len(calls) == 3


@pytest.fixture
def report_on_postgres(monkeypatch):
    calls, state = [], {'key': 'monday'}
    monkeypatch.setattr(service, 'sector_report', lambda *a, **k: calls.append(a) or {
        'status': 'available', 'ratios': [{'value': 1}], 'data_quality': []})
    monkeypatch.setattr(service, 'public_report', deepcopy)
    monkeypatch.setattr(read_cache.dbx, 'backend', lambda: dbx.POSTGRES)
    monkeypatch.setattr(read_cache, '_prices', lambda issuer: 'the same')
    monkeypatch.setattr(read_cache.catalogue_version, 'read', lambda: _figures(state['key']))
    monkeypatch.setattr(read_cache, '_decisions', lambda issuer, standard, scope, lang: state.get('decision'))
    read_cache._entries.clear()
    yield calls, state
    read_cache._entries.clear()


def _figures(key):
    from catalogue.version import State
    return State(key, {'day': key}, {}, {}, {})


def _read(standard='nsbu', scope='separate'):
    return reads.read_report({'id': '1', 'ticker': 'KVTS'}, standard, None, scope, 'ru')


def test_a_ready_report_is_kept_on_postgres_until_its_figures_or_a_decision_change(report_on_postgres):
    calls, state = report_on_postgres
    _read()['ratios'].clear()
    assert _read()['ratios'] == [{'value': 1}] and len(calls) == 1
    state['key'] = 'tuesday'
    _read()
    assert len(calls) == 2
    state['decision'] = 'hold'
    _read()
    assert len(calls) == 3


@pytest.mark.parametrize('standard, scope', [('ifrs', 'separate'), ('nsbu', 'consolidated')])
def test_reports_the_catalogues_key_does_not_cover_are_not_kept_on_postgres(report_on_postgres, standard, scope):
    calls, _ = report_on_postgres
    _read(standard, scope), _read(standard, scope)
    assert len(calls) == 2


def test_a_report_hands_its_connections_back():
    """Each `with connect()` opened a new connection and created the schema again
    (~20 ms on PostgreSQL, five times in one report), because none was returned."""
    from reporting import store
    with store.connect() as first:
        pool = first._pool
        opened = pool.created
    for _ in range(3):
        with store.connect() as connection:
            connection.execute('SELECT COUNT(*) FROM sector_jobs').fetchone()
    assert pool.created == opened


def test_a_failed_write_is_rolled_back_and_its_connection_returned():
    from reporting import store
    with pytest.raises(ZeroDivisionError):
        with store.connect() as connection:
            pool, opened = connection._pool, connection._pool.created
            connection.execute("INSERT INTO sector_jobs VALUES ('a','T','e','queued',0,'now',NULL,'now')")
            1 / 0
    with store.connect() as connection:
        assert connection.execute('SELECT COUNT(*) AS n FROM sector_jobs').fetchone()['n'] == 0
    assert pool.created == opened


def _parse(version):
    """A job as another process runs it: one filing read, however often it is asked."""
    from catalogue import snapshots
    known = version in snapshots._parsed_forms
    snapshots._parsed_form(version, [{}])
    return known


def test_a_filing_another_process_parsed_is_not_parsed_again(monkeypatch):
    """Parsing filings was two thirds of an analysis's first open (measured
    2026-12-26), after the background batch had parsed the same ones."""
    from catalogue import snapshots
    from server import parallel
    monkeypatch.setenv('CATALOG_PROCESSES', '2')
    versions = [f'v{i}' for i in range(8)]
    assert [known for known, _ in parallel.each(_parse, versions)] == [False] * 8
    assert set(versions) <= set(snapshots._parsed_forms), 'readers here reuse what was parsed there'
    assert [known for known, _ in parallel.each(_parse, versions)] == [True] * 8, 'and so does the next batch'


def test_one_request_checks_the_figures_once(monkeypatch):
    # Each check reads a dozen tables; one full analysis made three.
    import catalogue.version as version
    from catalogue import read_batch
    from reporting import read_cache
    checks = []
    monkeypatch.setattr(version, 'read', lambda: checks.append(1) or _figures('same'))
    monkeypatch.setattr(issuer_financials, 'get_all_financials', lambda form: {'KVTS': {'org_type': 'jsc'}})
    monkeypatch.setattr(read_cache.dbx, 'backend', lambda: 'postgres')
    monkeypatch.setattr(read_cache, '_prices', lambda issuer: 'the same')
    issuer = {'id': '1', 'ticker': 'KVTS', 'name': 'KVTS'}
    monkeypatch.setattr(read_cache, '_decisions', lambda *_: [])
    with read_batch.scope():
        read_cache.get_or_build(issuer, 'nsbu', None, 'separate', 'ru',
                                lambda: ({'type': issuer_financials.classify_organization(issuer)}, True))
    assert len(checks) == 2, 'before, and again after: figures may change while a report is made'


# -------------------------------------------------- «Анализ» made of it
@pytest.fixture
def analysed(compared, monkeypatch):
    """The same two issuers, with every text written noted."""
    import api
    from fastapi.testclient import TestClient
    from server.catalog import issuer_text
    state, texts = compared[1], []
    real = issuer_text.build
    monkeypatch.setattr(issuer_text, 'build', lambda ticker, *a, **kw: texts.append(ticker) or real(ticker, *a, **kw))
    monkeypatch.setattr(svc, 'quarters', lambda ticker, ccy='UZS': {'ok': True, 'supported': True, 'keys': [], 'lines': {}})
    state['texts'] = texts
    client = TestClient(api.app)
    yield lambda ticker='HMKB', **asked: client.get(f'/api/catalog/issuer/{ticker}/analysis', params=asked), state


def test_an_analysis_is_ready_before_its_first_reader(analysed):
    from server.catalog import compare_ready
    read, state = analysed
    compare_ready.keep_texts_ready()
    assert sorted(state['texts']) == ['ABKZ', 'HMKB'] and len(state['made']) == 2, 'from the comparison that is kept, not a second one'
    state['reads'].clear()
    for ticker in ('ABKZ', 'hmkb'):
        answer = read(ticker)
        assert answer.status_code == 200 and answer.json()['ticker'] == ticker.upper() and answer.json()['headline']
        assert read(ticker).text == answer.text
    assert len(state['texts']) == 2 and len(state['made']) == 2 and state['reads'] == [], 'a reader calculates nothing and reads no filing'


def test_an_analysis_pass_is_limited_and_makes_nothing_twice(analysed):
    from server.catalog import compare_ready
    _, state = analysed
    compare_ready.keep_texts_ready(budget_s=0)
    assert state['texts'] == []
    compare_ready.keep_texts_ready()
    compare_ready.keep_texts_ready()
    assert len(state['texts']) == 2
    state['pe'] = 6
    compare_ready.keep_texts_ready()
    assert len(state['texts']) == 2, 'a price is not in the text'
    state['figures'] = state['key'] = 'tuesday'
    compare_ready.keep_texts_ready()
    assert len(state['texts']) == 4


def test_a_reader_keeps_the_analysis_while_a_filing_is_read_in_but_not_a_withdrawn_figure(analysed, monkeypatch):
    import threading
    import time
    from server.catalog import issuer_text
    read, state = analysed
    assert read().status_code == 200
    counted, hold = issuer_text.build, threading.Event()

    def slow(*a, **kw):
        hold.wait(5)
        return {**counted(*a, **kw), 'headline': 'Новый отчёт.'}
    monkeypatch.setattr(issuer_text, 'build', slow)
    state['figures'] = state['key'] = 'tuesday'
    assert read().json()['headline'] != 'Новый отчёт.', 'another filing keeps nobody waiting'
    hold.set()
    deadline = time.monotonic() + 5
    while read().json()['headline'] != 'Новый отчёт.' and time.monotonic() < deadline:
        time.sleep(.01)
    monkeypatch.setattr(issuer_text, 'build', lambda *a, **kw: {**counted(*a, **kw), 'headline': 'Строка снята.'})
    state['decision'] = 'withdrawn'
    assert read().json()['headline'] == 'Строка снята.', 'a withdrawn figure is never served late'


def test_an_unknown_issuer_or_currency_is_refused_as_by_its_neighbours(analysed, monkeypatch):
    from server.catalog import usd_rates
    read, _ = analysed
    assert read(ccy='EUR').status_code == 422
    monkeypatch.setattr(usd_rates, 'usd_rate', lambda day: 12500.)
    assert read(ccy='USD').json()['ccy'] == 'USD'

    def missing(*a, **kw):
        raise svc.NotFiled('none')
    monkeypatch.setattr(svc, '_compared', missing)
    assert read('ABKZ').status_code == 404
