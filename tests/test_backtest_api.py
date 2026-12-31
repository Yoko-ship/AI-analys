"""GET /api/backtest/…: prepared in the background, read as other market data (docs/chart-backtest/contract.md)."""
import asyncio
from contextlib import closing
from datetime import date, timedelta
import sqlite3

import pytest
from fastapi.testclient import TestClient

import api
import catalogue.market_store as market_store
from catalogue.storage import get_catalog_conn
from server.backtest import prepared
from server.company import chart_events

ISIN = {'AAAA': 'UZ7000000001', 'BBBB': 'UZ7000000002', 'GONE': 'UZ7000000003', 'NEVR': 'UZ7000000004', 'BOND': 'UZ6000000001'}
REPORT = {'type': 'report', 'date': '2026-05-04', 'period': '2026Q1', 'period_end': '2026-03-31',
          'income': {'kind': 'revenue', 'value': 5.0}, 'net_income': 2.0}


def weekdays(count, last='2026-12-25'):
    day, days = date.fromisoformat(last), []
    while len(days) < count:
        if day.weekday() < 5:
            days.append(day.isoformat())
        day -= timedelta(days=1)
    return days[::-1]


def quotes(ticker, days, close=100.0):
    return [{'isin': ISIN[ticker], 'trade_date': d, 'open': close, 'high': close, 'low': close, 'close': close + i % 2,
             'quantity': 10, 'turnover': 10 * close, 'trade_count': 25} | {'high': close + 1} for i, d in enumerate(days)]


@pytest.fixture
def market(monkeypatch, tmp_path):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    monkeypatch.setattr(prepared, 'securities_map', lambda: {
        'AAAA': {'ticker': 'AAAA', 'company_name': 'Alfa bank', 'isin': ISIN['AAAA'], 'type': 'stock', 'display_sector': 'finance'},
        'BBBB': {'ticker': 'BBBB', 'name': 'Beta', 'isin': ISIN['BBBB'], 'type': 'stock', 'is_preferred': True},
        'GONE': {'ticker': 'GONE', 'name': 'Gone', 'isin': ISIN['GONE'], 'type': 'stock'},
        'NEVR': {'ticker': 'NEVR', 'name': 'Never traded', 'isin': ISIN['NEVR'], 'type': 'stock'},
        'BOND': {'ticker': 'BOND', 'name': 'Bond', 'isin': ISIN['BOND'], 'type': 'bond'}})

    async def badges(tickers):
        return {t: [REPORT] if t == 'AAAA' else [] for t in tickers}
    monkeypatch.setattr(chart_events, 'read_many', badges)
    days = weekdays(300)
    market_store.bulk_upsert_quote_history(quotes('AAAA', days) + quotes('BBBB', days[::2], 50.0) + quotes('GONE', days[:100])
                                           + quotes('BOND', [*days, '2026-12-26']))
    prepared.clear()
    yield days
    prepared.clear()


@pytest.fixture
def client(market, authenticated_reader):
    return TestClient(api.app)


def test_the_list_holds_every_share_the_ones_that_left_included(client, market):
    """§8.29. A bond's Saturday is no trading day of the shares."""
    body = client.get('/api/backtest/securities').json()
    assert body['ok'] and body['as_of'] == '2026-12-25'
    items = {i['ticker']: i for i in body['items']}
    assert list(items) == ['AAAA', 'BBBB', 'GONE', 'NEVR']
    assert items['AAAA'] == {'ticker': 'AAAA', 'name': 'Alfa bank', 'sector': 'finance', 'sector_label': 'Финансы и страхование', 'type': 'ordinary',
                             'price': 101, 'change_pct': 1.0, 'change_year_pct': items['AAAA']['change_year_pct'],
                             'level': 1, 'halted': False, 'last_trade': '2026-12-25', 'unplayable': None}
    assert items['NEVR']['unplayable'] == {'code': 'short', 'has': 0, 'need': 60}
    assert items['BBBB']['type'] == 'preferred' and items['BBBB']['halted'] is False
    assert (items['GONE']['halted'], items['GONE']['last_trade']) == (True, market[99])
    assert (items['NEVR']['price'], items['NEVR']['level'], items['NEVR']['last_trade'], items['NEVR']['halted']) == (None, None, None, False)
    assert client.get('/api/backtest/securities?lang=en').json()['items'][0]['sector_label'] == 'Finance and insurance'


def test_a_history_has_the_contract_s_shape(client, market):
    body = client.get('/api/backtest/history/aaaa').json()
    assert set(body) == {'ok', 'ticker', 'name', 'sector', 'sector_label', 'type', 'as_of', 'stale', 'candles', 'market_days', 'adjustments',
                         'unverified_days', 'rejected', 'halted', 'last_trade', 'dividends', 'reports'}
    assert (body['ticker'], body['stale'], body['halted'], body['rejected']) == ('AAAA', False, False, 0)
    assert body['market_days'] == market and len(body['candles']) == 300
    assert body['candles'][0] == [market[0], 100, 101, 100, 100, 10, 1000, 25]
    assert body['reports'] == [{'date': '2026-05-04', 'period': '2026Q1', 'income': 5.0, 'income_kind': 'revenue', 'net_income': 2.0,
                                'income_yoy': None, 'net_income_yoy': None}]
    empty = client.get('/api/backtest/history/NEVR').json()
    assert (empty['candles'], empty['last_trade'], empty['halted']) == ([], None, False)
    for unknown in ('BOND', 'NOPE'):
        assert client.get(f'/api/backtest/history/{unknown}').status_code == 404


def test_several_histories_come_in_one_bounded_answer(client):
    body = client.get('/api/backtest/histories?tickers=aaaa,BBBB,NOPE').json()
    assert set(body['items']) == {'AAAA', 'BBBB'}
    assert body['items']['AAAA'] == client.get('/api/backtest/history/AAAA').json()
    assert client.get('/api/backtest/histories?tickers=' + ','.join(f'A{i}' for i in range(21))).status_code == 422
    assert client.get('/api/backtest/histories').status_code == 422


def test_the_settings_are_served_as_configured(client):
    body = client.get('/api/backtest/settings').json()
    assert body['ok'] is True and body['dividend_tax_pct'] is None and body['settlement_days'] == 0
    assert '_comment' not in body


# ---------------------------------------------------------------- readiness

def counted(monkeypatch):
    reads, real = [], market_store.get_quote_history

    def read(isins, days=30, as_of=None):
        reads.append(list(isins))
        return real(isins, days, as_of)
    monkeypatch.setattr(market_store, 'get_quote_history', read)
    return reads


def test_readers_never_read_prices_or_calculate(client, monkeypatch):
    asyncio.run(prepared.prepare())
    reads = counted(monkeypatch)
    monkeypatch.setattr(prepared, '_share', None)    # what makes a history
    monkeypatch.setattr(prepared, '_inputs', None)
    for path in ('securities', 'history/AAAA', 'histories?tickers=AAAA,BBBB,GONE'):
        assert client.get('/api/backtest/' + path).status_code == 200
    assert reads == []


def test_only_a_share_whose_own_figures_changed_is_made_again(market, monkeypatch):
    asyncio.run(prepared.prepare())
    reads = counted(monkeypatch)
    market_store.bulk_upsert_quote_history(quotes('BBBB', market[::2], 50.0))
    asyncio.run(prepared.prepare())
    assert reads == [], 'the same rows saved again are no change'
    market_store.bulk_upsert_quote_history([{**quotes('BBBB', market[-2:-1], 50.0)[0], 'close': 50.5}])
    asyncio.run(prepared.prepare())
    prepared._market.get(prepared._inputs().key, current=True)
    assert reads == [[ISIN['BBBB']]]
    assert asyncio.run(prepared.read()).shares['BBBB'].price == 50.5


def test_the_background_pass_prepares_it(market, monkeypatch):
    from server.catalog import jobs
    done = []

    async def ready():
        done.append('backtest')
    monkeypatch.setattr(prepared, 'prepare', ready)
    asyncio.run(jobs._catalog_warm_once())
    assert done == ['backtest']


def test_a_failed_source_leaves_the_last_answer_with_its_date(client, monkeypatch):
    """§8.30, §4в.2: «Данные на …»."""
    assert client.get('/api/backtest/history/AAAA').json()['stale'] is False

    def down():
        raise RuntimeError('store unavailable')
    monkeypatch.setattr(prepared, '_stamps', down)
    with pytest.raises(RuntimeError):
        asyncio.run(prepared.prepare())
    body = client.get('/api/backtest/history/AAAA').json()
    assert (body['stale'], body['as_of'], len(body['candles'])) == (True, '2026-12-25', 300)
    prepared.clear()
    assert client.get('/api/backtest/history/AAAA').status_code == 503


def test_reading_and_preparing_write_nothing(client, tmp_path):
    asyncio.run(prepared.prepare())
    with closing(sqlite3.connect(tmp_path / 'catalog.db')) as watcher:
        version = lambda: watcher.execute('PRAGMA data_version').fetchone()[0]
        before = version()
        prepared.clear()
        asyncio.run(prepared.prepare())
        client.get('/api/backtest/history/AAAA')
        assert version() == before


def test_the_dividends_of_the_store_come_with_the_history(client, market):
    conn = get_catalog_conn()
    with conn:
        conn.execute("""INSERT INTO catalog_dividends (ticker, filing_id, decision_date, pub_date, ordinary_amount, preferred_amount)
                        VALUES ('BBBB', '7', '2026-06-01', '2026-06-02', 1, 5)""")
    conn.close()
    one, = client.get('/api/backtest/history/BBBB').json()['dividends']
    assert (one['amount'], one['decision'], one['record'], one['pay'], one['pay_estimated']) == (5, '2026-06-01', '2026-05-27', '2026-07-31', True)


def test_a_withdrawn_report_disappears_at_once(client, monkeypatch):
    assert client.get('/api/backtest/history/AAAA').json()['reports']

    async def none(tickers):
        return {t: [] for t in tickers}
    monkeypatch.setattr(chart_events, 'read_many', none)
    assert client.get('/api/backtest/history/AAAA').json()['reports'] == []


@pytest.mark.parametrize('path', ['settings', 'securities', 'history/AAAA', 'histories?tickers=AAAA'])
def test_a_guest_pass_reads_it_and_nobody_without_one(market, path, monkeypatch, tmp_path):
    from server.auth import app_guest
    monkeypatch.setattr(app_guest, 'KEY_PATH', tmp_path / 'app_guest.key')
    monkeypatch.setitem(app_guest.settings.FEATURE_FLAGS, 'app_guest', True)
    client = TestClient(api.app)
    assert client.get('/api/backtest/' + path).status_code == 401
    headers = {'X-App-Guest': client.post('/api/app/guest').json()['pass']}
    assert client.get('/api/backtest/' + path, headers=headers).status_code == 200


@pytest.mark.parametrize('curated', [True, False])
def test_only_an_event_with_its_own_filing_is_taken_without_the_ratio_test(client, market, monkeypatch, curated):
    import corporate_actions
    day = market[-3]
    event = corporate_actions.ShareAction(day, 3.0, 'bonus', 'https://example.test/')
    monkeypatch.setattr(corporate_actions, 'actions_for', lambda ticker: (event,) if ticker == 'AAAA' else ())
    monkeypatch.setattr(corporate_actions, 'CORPORATE_ACTIONS', {'AAAA': (event,)} if curated else {})
    prepared.clear()
    found = client.get('/api/backtest/history/AAAA').json()
    assert [a['ex_date'] for a in found['adjustments']] == [day]
    assert (day in found['unverified_days']) is not curated
