"""Each figure is stored with its period, dates, status, reason and inputs (ТЗ §2)."""
import json

import pytest

import catalogue.storage as catalogue_storage
from server.metrics import ledger, market

TTM = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}


def record(**over):
    metrics = {k: {'value': v, 'status': 'ok', 'marks': []} for k, v in {'gm': 40., 'om': 20., 'nm': 14., 'roe': 25., 'roa': 10., 'ic': 4., 'at': .7}.items()}
    return {'kind': 'industry', 'end': '2026-09-30', 'base': TTM, 'old': False, 'old_balance': False, 'issuer': 'AAA', 'flows': {'rev': 1000., 'gp': 400., 'op': 200., 'int': -50., 'np': 140.},
            'average': {'E': 560., 'A': 1400.}, 'metrics': metrics, **over}


def item(price=8., **over):
    pe = {'value': price, 'mark': 'ok', 'marks': [], 'period': TTM, 'market_date': '2026-12-25', 'inputs': {'issuer_market_cap': 1120e6, 'ttm_net_income': 140e6}}
    return {'ticker': 'AAA', 'pe': {**pe, **over}, 'pb': {**pe, 'value': 2., 'period': {'kind': 'date', 'end': '2026-09-30'}}, 'ps': None}


@pytest.fixture
def table(tmp_path, monkeypatch):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    monkeypatch.setenv('DATABASE_BACKEND', 'sqlite')
    catalogue_storage.get_catalog_conn().close()

    def read():
        conn = catalogue_storage.get_catalog_conn()
        try:
            return {(r['ticker'], r['metric']): dict(r) for r in conn.execute('SELECT * FROM unified_metrics').fetchall()}
        finally:
            conn.close()
    return read


def test_a_figure_is_stored_with_all_it_rests_on(table):
    ledger.keep([item()], {'AAA': record()})
    pe, roe = table()['AAA', 'pe'], table()['AAA', 'roe']
    assert (pe['value'], pe['period'], pe['report_date'], pe['price_date'], pe['status'], pe['reason']) == (8., '12 мес. до сентября 2026', '2026-09-30', '2026-12-25', 'ok', None)
    assert json.loads(pe['inputs']) == {'issuer_market_cap': 1120., 'ttm_net_income': 140.}
    assert json.loads(roe['inputs']) == {'np': 140., 'average_E': 560.} and roe['price_date'] is None
    assert table()['AAA', 'pb']['period'] == 'на 30.09.2026' and ('AAA', 'ps') not in table()


def test_only_what_changed_is_written(table, monkeypatch):
    assert ledger.keep([item()], {'AAA': record()}) == 9
    assert ledger.keep([item()], {'AAA': record()}) == 0
    assert ledger.keep([item(price=9.)], {'AAA': record()}) == 1  # a new price moves the P/E alone
    assert ledger.keep([], {}) == 9 and table() == {}


def test_the_reason_is_in_words_and_every_status_has_one(table):
    from unified import status
    ledger.keep([item(value=None, mark='loss', marks=['loss'])], {'AAA': record(base={'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'})})
    assert table()['AAA', 'pe']['reason'] == 'убыток за 12 месяцев' and table()['AAA', 'roe']['period'] == '2025'
    said = {v for k, v in vars(status).items() if k.isupper() and isinstance(v, str)} - {'ok'}
    assert said == set(ledger.REASONS)


def test_the_markets_roe_no_longer_carries_the_old_inputs():
    old = {'value': 33., 'status': 'ok', 'calculation_status': 'CALCULATED', 'inputs': {'annualised_net_income': 1.6e8, 'return_equity': 5e8}}
    out = market.overlay({'roe': old, 'net_margin': old}, record())
    assert out['roe']['inputs'] == {'net_income_12m': 140e6, 'average_equity': 560e6}
    assert out['net_margin']['inputs'] == {'net_income_12m': 140e6, 'revenue_12m': 1000e6}
    assert market.overlay({'roe': old}, record(flows={}, average={}))['roe']['inputs'] == {}
