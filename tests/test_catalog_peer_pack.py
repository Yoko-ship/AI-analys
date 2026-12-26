"""One response carries every issuer's comparison lines (ТЗ каталога, «пакет аналогов»).

The issuer page compares a company with all industrial issuers or all banks.
Before this endpoint it had to ask for ~60 statement tables; now one read
returns the lines its formulas use, kept until a filing or a reviewed figure changes.
"""
import time

from fastapi import FastAPI
from fastapi.testclient import TestClient


def _cell(value):
    return {'value': value}


def _table(template, rows):
    columns = [{'key': '2024', 'label': '2024', 'end': '2024-12-31', 'basis': 'annual'},
               {'key': '2025', 'label': '2025', 'end': '2025-12-31', 'basis': 'annual'},
               {'key': 'asof:2026-09-30', 'label': '2026 · 9M', 'end': '2026-09-30', 'basis': 'ytd'},
               {'key': 'ttm:2026-09-30', 'label': 'TTM', 'end': '2026-09-30', 'basis': 'ttm'}]
    return {'ok': True, 'template': template, 'columns': columns,
            'rows': [{'id': row_id, 'cells': {key: _cell(value) for key, value in cells.items()}}
                     for row_id, cells in rows.items()]}


def _install(monkeypatch, fingerprint):
    from server.catalog import peer_pack
    peer_pack.clear()
    companies = [
        {'ticker': 'ABKZ', 'name': 'Andijon biokimyo', 'sector': 'manufacturing', 'kind': 'industry', 'tickers': ['ABKZ']},
        {'ticker': 'SQBN', 'name': 'Sanoat qurilish bank', 'sector': 'finance', 'kind': 'bank', 'tickers': ['SQBN']},
        {'ticker': 'ALSK', 'name': 'Alskom', 'sector': 'finance', 'kind': 'insurance', 'tickers': ['ALSK']},
        {'ticker': 'EMPT', 'name': 'No filings', 'sector': 'other', 'kind': 'industry', 'tickers': ['EMPT']},
    ]
    tables = {
        'ABKZ': _table('industry', {
            'F2:010': {'2024': 147678236, '2025': 142434170, 'asof:2026-09-30': 112957111, 'ttm:2026-09-30': 158112016},
            'F1:011': {'2024': 5000, '2025': None},
            'F1:999': {'2024': 1},  # a line no formula uses
        }),
        'SQBN': _table('bank', {
            'BANK_PL:11': {'2024': 0, '2025': 1880100000, 'asof:2026-09-30': 1207000000},
            'DERIVED:customer_funds': {'2025': 31452500000},
        }),
        'ALSK': _table('insurance', {
            'INSURANCE_PL:060': {'2024': 194765916.6, '2025': 183599960.8},
            'INSURANCE_PL:320': {'2024': 21848903.1, '2025': 26783463.7},
            'INSURANCE_BS:490': {'2024': 540773599.3},
            'DERIVED:total_liabilities': {'2024': 404749342.8},
            'INSURANCE_BS:590': {'2024': 167092264.2},  # a line no formula uses
        }),
        'EMPT': _table('industry', {}),
    }
    loads = []

    def load(ticker, **kwargs):
        loads.append((ticker, kwargs))
        return tables[ticker]

    monkeypatch.setattr(peer_pack, 'universe', lambda **_: companies)
    monkeypatch.setattr(peer_pack, 'load_columns', load)
    monkeypatch.setattr(peer_pack, 'fingerprint', lambda: fingerprint[0])
    monkeypatch.setattr(peer_pack, 'audit_badge', lambda ticker: {
        'status': 'blocking', 'blocking': 1, 'warnings': 2, 'metrics_withheld': ['balance'],
        'reasons': ['баланс не сходится'], 'last_run_at': '2026-12-19T04:31:48+00:00'})
    return peer_pack, loads


def test_pack_returns_only_comparison_lines_of_every_issuer_with_statements(monkeypatch):
    peer_pack, loads = _install(monkeypatch, ['v1'])
    pack = peer_pack.build()
    assert set(pack['issuers']) == {'ABKZ', 'SQBN', 'ALSK'}, 'issuers without lines are not peers'
    abkz = pack['issuers']['ABKZ']
    assert abkz['kind'] == 'industry' and abkz['sector'] == 'manufacturing'
    assert abkz['columns'] == ['2024', '2025', 'asof:2026-09-30'], 'TTM columns are never a reporting period'
    assert abkz['lines'] == {'F2:010': [147678236, 142434170, 112957111], 'F1:011': [5000, None, None]}
    sqbn = pack['issuers']['SQBN']
    assert sqbn['lines']['BANK_PL:11'] == [0, 1880100000, 1207000000], 'a filed zero stays a zero for the auditor'
    assert sqbn['lines']['DERIVED:customer_funds'] == [None, 31452500000, None]
    assert 'audit' not in abkz, 'the badge changes with every audit, so it is not kept with the lines'
    assert peer_pack.with_audit(pack)['issuers']['ABKZ']['audit'] == {'status': 'blocking', 'blocking': 1, 'warnings': 2, 'metrics_withheld': ['balance'],
                             'reasons': ['баланс не сходится'], 'last_run_at': '2026-12-19T04:31:48+00:00'}
    assert pack['unit'] == 'UZS_thousand'
    assert {kwargs['view'] for _, kwargs in loads} == {'full', 'template'}
    assert ('EMPT', 'template') not in {(t, kwargs['view']) for t, kwargs in loads}, 'no second read for non-peers'
    alsk = pack['issuers']['ALSK']
    assert alsk['kind'] == 'industry' and alsk['template'] == 'insurance', 'an insurer is compared as an enterprise'
    assert alsk['lines'] == {'F2:010': [194765916.6, 183599960.8, None], 'F2:270': [21848903.1, 26783463.7, None],
                             'F1:400': [540773599.3, None, None], 'F1:770': [404749342.8, None, None]}
    assert all(kwargs['form'] == 'NSBU' and kwargs['scope'] == 'separate' for _, kwargs in loads)


def test_pack_is_rebuilt_only_when_its_fingerprint_changes(monkeypatch):
    state = ['v1']
    peer_pack, loads = _install(monkeypatch, state)
    first = peer_pack.build()
    count = len(loads)
    assert peer_pack.build() == first
    assert len(loads) == count, 'an unchanged catalogue is served from the cache'
    state[0] = 'v2'
    assert peer_pack.build() == first, 'nobody waits for the rebuild'
    end = time.monotonic() + 5
    while time.monotonic() < end and peer_pack.build()['version'] != 'v2':
        time.sleep(.005)
    assert peer_pack.build()['version'] == 'v2' and len(loads) == 2 * count, 'a new filing version rebuilds the pack'


def test_route_serves_the_pack(monkeypatch):
    peer_pack, _ = _install(monkeypatch, ['v1'])
    from server.catalog.routes import router
    app = FastAPI()
    app.include_router(router)
    response = TestClient(app).get('/api/catalog/peer-pack')
    assert response.status_code == 200
    body = response.json()
    assert body['ok'] is True and set(body['issuers']) == {'ABKZ', 'SQBN', 'ALSK'}


def test_year_to_date_income_comes_from_the_template_view(monkeypatch):
    """HMKB on 2026-12-19: the full view keeps the 9-month column as a balance
    date («asof:», income empty); only the template view carries January–
    September income, under the bare date key. Without it every bank scored
    against «0 banks» for 9 months 2026."""
    from server.catalog import peer_pack
    peer_pack.clear()
    template = {'ok': True, 'template': 'bank',
                'columns': [{'key': '2025', 'basis': 'annual'}, {'key': '2026-09-30', 'basis': 'ytd'}],
                'rows': [{'id': 'BANK_PL:11', 'cells': {'2025': _cell('1704969118'), '2026-09-30': _cell('1480422343')}},
                         {'id': 'BANK_BS:1', 'cells': {'2025': _cell('100'), '2026-09-30': _cell(None)}}]}
    full = {'ok': True, 'template': 'bank',
            'columns': [{'key': '2025', 'basis': 'annual'}, {'key': 'asof:2026-09-30', 'basis': 'as_of'},
                        {'key': 'ttm:2026-09-30', 'basis': 'ttm'}],
            'rows': [{'id': 'BANK_PL:11', 'cells': {'2025': _cell('1704969118'), 'asof:2026-09-30': _cell(None),
                                                    'ttm:2026-09-30': _cell('1917587479')}},
                     {'id': 'BANK_BS:1', 'cells': {'2025': _cell('100'), 'asof:2026-09-30': _cell('120')}},
                     {'id': 'BANK_BS:4а', 'cells': {'2025': _cell('7'), 'asof:2026-09-30': _cell('9')}}]}
    monkeypatch.setattr(peer_pack, 'universe', lambda **_: [
        {'ticker': 'HMKB', 'name': 'Hamkorbank', 'sector': 'finance', 'kind': 'bank', 'tickers': ['HMKB', 'HMKBP']}])
    monkeypatch.setattr(peer_pack, 'load_columns', lambda ticker, **kw: template if kw['view'] == 'template' else full)
    monkeypatch.setattr(peer_pack, 'fingerprint', lambda: 'hmkb')
    monkeypatch.setattr(peer_pack, 'audit_badge', lambda ticker: {})
    hmkb = peer_pack.build()['issuers']['HMKB']
    assert hmkb['columns'] == ['2025', 'asof:2026-09-30']
    assert hmkb['lines']['BANK_PL:11'] == [1704969118, 1480422343], 'January–September income is kept'
    assert hmkb['lines']['BANK_BS:1'] == [100, 120], 'an empty template cell does not hide the full view value'
    assert hmkb['lines']['BANK_BS:4а'] == [7, 9], 'lines only the full view has are kept'


def test_a_cell_the_statement_layer_blocked_is_not_a_value():
    # OCBK 9 мес. 2026: line 30 carries the period's net income; the data layer
    # blocks it, and the catalogue must not draw it as equity.
    table = {'columns': [{'key': '2025', 'basis': 'annual'}, {'key': 'asof:2026-09-30', 'basis': 'asof'}],
             'rows': [{'id': 'BANK_BS:30', 'cells': {
                 '2025': {'value': '1020971144', 'quality': 'valid'},
                 'asof:2026-09-30': {'value': '266359743', 'quality': 'blocked'}}},
                 {'id': 'BANK_BS:14', 'cells': {
                     '2025': {'value': '12201759000', 'quality': 'warn'},
                     'asof:2026-09-30': {'value': '14620711000'}}}]}
    from server.catalog import peer_pack
    values, _ = peer_pack._values(table, {'BANK_BS:30', 'BANK_BS:14'})
    assert values['BANK_BS:30'] == {'2025': 1020971144.0, 'asof:2026-09-30': None}
    assert values['BANK_BS:14'] == {'2025': 12201759000.0, 'asof:2026-09-30': 14620711000.0}
