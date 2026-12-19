"""The issuer page's figures come ready from the server (ТЗ каталога; ТЗ §10.7).

Real NSBU lines of ABKZ, CBSK, AGMKP, SQBN and HMKB (uzstock.uz, 2026-12-19):
the bridge, flow, balance structure, peer ranks, dividends and the dollar
view the page now only formats.
"""
import json
from datetime import date
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server.catalog import issuer_compare as cmp
from server.catalog import issuer_model as m
from server.catalog import issuer_service as svc
from server.catalog import issuer_view as v
from server.catalog import usd_rates

FIXTURE = json.loads((Path(__file__).parent / 'fixtures' / 'catalog_issuers.json').read_text(encoding='utf-8'))
GRID_KEYS = ['2020', '2021', '2022', '2023', '2024', '2025', 'asof:2026-09-30']


def load(ticker, grid=None):
    f = FIXTURE[ticker]
    if grid is None:
        return m.issuer(ticker, f['kind'], f['columns'], f['lines'])
    return m.Issuer(ticker, f['kind'], grid, m.series(f['kind'], grid, f['columns'], f['lines']))


# ------------------------------------------------------------- own tabs
def test_abkz_bridge_runs_from_revenue_to_net_profit_with_shares_of_revenue():
    pl = v.industry_pl(load('ABKZ'), 5)
    segs = {s['l']: s for s in pl['bridge']['segs']}
    assert segs['Выручка']['v'] == pytest.approx(142434.17) and segs['Выручка']['share'] == pytest.approx(100)
    assert segs['Чистая прибыль']['share'] == pytest.approx(m.history(load('ABKZ'))[5]['nm'])
    # A step starts where the running sum ended: cost of sales falls from revenue to gross profit.
    cost = segs['Себестоимость']
    assert cost['b'] == pytest.approx(142434.17) and cost['a'] == pytest.approx(142434.17 - 114078.96)
    flow = pl['flow']
    assert 'error' not in flow and flow['chain'][0]['share'] == 100
    assert flow['chain'][-1]['share'] == pytest.approx(segs['Чистая прибыль']['share'])


def test_a_loss_on_any_step_stops_the_flow_but_not_the_bridge():
    chain = [('Выручка', 100.0), ('Валовая прибыль', -5.0)]
    assert v.flow(chain, [{'ins': [], 'outs': []}]) == {'error': 'loss'}
    # Unexplained differences above 0.3% of revenue are drawn as the rest.
    f = v.flow([('Выручка', 100.0), ('Валовая прибыль', 60.0)], [{'ins': [], 'outs': [('Себестоимость', 30.0)]}])
    assert f['steps'][0]['outs'][-1] == {'l': 'Прочие расходы', 'v': 10.0, 'rest': True}


def test_balance_structure_shares_add_up_and_change_since_the_first_sound_year():
    view = v.balance_view(load('ABKZ'))
    assert view['from'] == 0
    year = view['periods'][5]
    assert sum(p['share'] for p in year['funding']['parts']) == pytest.approx(100)
    assert all(p['dd'] is not None for p in year['assets']['parts'] if p['share'] is not None)
    assert all(p['dd'] is None for p in view['periods'][0]['assets']['parts'])


def test_a_broken_balance_has_no_structure():
    view = v.balance_view(load('CBSK'))
    assert view['periods'][1] is None, 'CBSK 2021 does not reconcile'


def test_hmkb_bank_bridge_and_earning_assets_share():
    co = load('HMKB')
    pl = v.bank_pl(co, 5)
    segs = {s['l']: s for s in pl['bridge']['segs']}
    nii = m.bank_checked(co)[5]['NII']
    assert segs['Чистый процентный доход']['v'] == pytest.approx(nii)
    assert segs['Процентные доходы']['share'] == pytest.approx(100)
    bs = v.balance_view(co)['periods'][5]
    assert bs['iea_share'] == pytest.approx(m.bank_checked(co)[5]['IEA'] / m.bank_checked(co)[5]['A'] * 100)


def test_dollar_view_divides_flows_by_the_average_and_balances_by_the_date_rate():
    co = load('ABKZ')
    view = v.statement_view(co)
    rates = [{'flow': 10000.0, 'stock': 12500.0}] * co.grid['n']
    usd = v.convert_view(view, rates)
    assert usd['lines']['F2010'][5] == pytest.approx(view['lines']['F2010'][5] / 10000)
    assert usd['lines']['F1400'][5] == pytest.approx(view['lines']['F1400'][5] / 12500)
    assert usd['hist'][5]['rev'] == pytest.approx(view['hist'][5]['rev'] / 10000)
    assert usd['hist'][5]['roe'] == view['hist'][5]['roe'], 'ratios stay as computed in sum'
    seg = usd['pl'][5]['bridge']['segs'][0]
    assert seg['v'] == pytest.approx(view['pl'][5]['bridge']['segs'][0]['v'] / 10000)
    assert usd['bs']['periods'][5]['assets']['parts'][0]['share'] == view['bs']['periods'][5]['assets']['parts'][0]['share']


# ------------------------------------------------------------- peers
def _group(grid):
    group = {t: load(t, grid) for t in ('ABKZ', 'CBSK', 'AGMKP')}
    group['CBS2'] = m.Issuer('CBS2', 'industry', grid, load('CBSK', grid).d)
    return group


def test_peer_ranks_are_the_share_of_peers_beaten_inverted_when_lower_is_better():
    grid = m.build_grid(GRID_KEYS)
    group = _group(grid)
    at = cmp.peer_at(group, 'industry', 5, {'CBSK': {'pe': 8.3, 'pb': 1.88, 'dy': 7.36}})
    assert sorted(at) == ['ABKZ', 'CBS2', 'CBSK'], 'AGMKP has no 2025 report'
    s = {x['k']: x for x in cmp.scores(group['ABKZ'], 5, at, ['CBSK', 'CBS2'], cmp.SM)}
    assert s['roe']['peer'] == 0 and s['de']['peer'] == 0 and s['roe']['self'] == 0


def test_compare_view_gives_both_groups_for_every_selectable_period():
    grid = m.build_grid(GRID_KEYS)
    group = _group(grid)
    sectors = {'ABKZ': 'chem', 'CBSK': 'build', 'CBS2': 'build', 'AGMKP': 'metal'}
    view = cmp.compare_view(group['ABKZ'], 'chem', group, sectors, {})
    assert set(view['sel']) == set(m.avail_years(group['ABKZ']))
    nine = view['sel'][6]
    assert nine['year'] == 5, 'industrial peers compare a nine-month choice on the last year'
    assert nine['pools']['same']['quad'] == [], 'no sector peers'
    rows = nine['pools']['all']['rows']
    assert rows['roe']['pp']['word'] == 'worse' and rows['roe']['pp']['gd'] == 0
    assert rows['pe']['mv'] is None
    assert nine['self']['roe']['trend'] in {'up', 'dn', 'eq'}


def test_circular_matrix_needs_a_full_year_on_both_sides():
    grid = m.build_grid(FIXTURE['AGMKP']['columns'])
    group = _group(grid)
    at = cmp.peer_at(group, 'industry', 4, {})
    ms = tuple(x for x in cmp.SM if x[0] != 'er')
    assert cmp.chord_peers(group['AGMKP'], at, ['ABKZ', 'CBSK'], ms, 'rev')['reason'] == 'no_self'
    grid = m.build_grid(GRID_KEYS)
    group = _group(grid)
    at = cmp.peer_at(group, 'industry', 5, {})
    chord = cmp.chord_peers(group['ABKZ'], at, ['CBSK', 'CBS2'], ms, 'rev')
    assert chord['members'][0] == 'ABKZ' and chord['matched']
    r = chord['rivals'][0]
    assert chord['wins'][0][r['b']] == len(r['w']) and chord['wins'][r['b']][0] == len(r['l'])


def test_bank_peers_and_overview_rank_hmkb_among_banks():
    grid = m.build_grid(GRID_KEYS)
    group = {t: load(t, grid) for t in ('SQBN', 'HMKB')}
    view = cmp.compare_view(group['HMKB'], 'bank', group, {'SQBN': 'bank', 'HMKB': 'bank'}, {})
    assert view['sel'][6]['year'] == 6, 'banks compare nine months with nine months'
    assert view['sel'][6]['peers']['cards']['roe'] is None, 'SQBN filed no nine-month balance: nobody to rank against'
    entry = view['sel'][5]
    assert entry['peers']['cards']['roe']['gd'] in (0, 100)
    assert {s['k'] for s in entry['overview']} <= {k for k, _ in cmp.BSM}
    assert 'as' in view['years'][5]['at']['HMKB']


def test_dollar_peers_convert_amounts_only():
    grid = m.build_grid(GRID_KEYS)
    group = _group(grid)
    view = cmp.compare_view(group['ABKZ'], 'chem', group, {}, {})
    usd = cmp.convert_compare(view, [{'flow': 10000.0, 'stock': 12500.0}] * grid['n'])
    a, b = view['years'][5]['at']['ABKZ'], usd['years'][5]['at']['ABKZ']
    assert b['rev'] == pytest.approx(a['rev'] / 10000) and b['as'] == pytest.approx(a['as'] / 12500) and b['roe'] == a['roe']
    assert usd['sel'][5]['peers']['all']['med']['rev'] == pytest.approx(view['sel'][5]['peers']['all']['med']['rev'] / 10000)


# ------------------------------------------------------------- dollars
def test_period_rates_average_month_ends_and_take_the_balance_date(monkeypatch):
    seen = []

    def rate(day):
        seen.append(day)
        return 12000.0 + int(day[5:7])

    monkeypatch.setattr(usd_rates, 'usd_rate', rate)
    monkeypatch.setattr(usd_rates, 'today', lambda: date(2026, 12, 19))
    year, nine = usd_rates.period_rates(['2025', 'asof:2026-09-30'])
    assert year['stock'] == 12012 and year['flow'] == pytest.approx(12000 + 6.5)
    assert nine['stock'] == 12009 and nine['flow'] == pytest.approx(12005)
    assert '2025-02-28' in seen and '2026-09-30' in seen


def test_a_missing_rate_converts_nothing(monkeypatch):
    def broken(day):
        raise OSError('cbu.uz down')

    monkeypatch.setattr(usd_rates, 'usd_rate', broken)
    with pytest.raises(usd_rates.RatesUnavailable):
        usd_rates.period_rates(['2025'])


# ------------------------------------------------------------- dividends
def test_dividend_yield_only_for_a_payment_within_a_year():
    items = [{'decision_date': '2026-06-10', 'ordinary_amount': '120'}, {'decision_date': '2024-05-01', 'ordinary_amount': '0'},
             {'decision_date': '2023-05-01', 'ordinary_amount': '80'}]
    out = svc.dividends('X', items, {'price': 2400, 'ep': 9.5}, 18.0, today=date(2026, 12, 19))
    assert out['yield'] == pytest.approx(5) and out['gap'] == pytest.approx(-13)
    assert out['paid'] == 2 and out['since'] == 2023 and out['years'][-1] == {'y': 2026, 'v': 120}
    late = svc.dividends('X', items, {'price': 2400}, 18.0, today=date(2027, 8, 1))
    assert late['yield'] is None and late['yieldNote'] == 'no_recent'


def test_the_deposit_rate_names_the_month_it_is_for():
    """The footnote says which CBU month the deposit rate is (prototype: «за октябрь 2026»)."""
    out = svc.dividends('X', [], {'price': 2400}, {'value': 17.13, 'period': '2026-10'}, today=date(2026, 12, 19))
    assert out['deposit'] == pytest.approx(17.13) and out['depositPeriod'] == '2026-10'
    assert svc.dividends('X', [], {'price': 2400}, None)['depositPeriod'] is None
    # SDMX monthly periods also come as «2026-M10»; anything else names no month.
    assert svc.dividends('X', [], {}, {'value': 17.1, 'period': '2026-M10'})['depositPeriod'] == '2026-10'
    assert svc.dividends('X', [], {}, {'value': 17.1, 'period': '2026-Q3'})['depositPeriod'] is None


# ------------------------------------------------------------- routes
def _client(monkeypatch, columns):
    from server.catalog import peer_pack
    from server.catalog.routes import router
    svc.clear()
    monkeypatch.setattr(peer_pack, 'load_columns', columns)
    monkeypatch.setattr(peer_pack, 'fingerprint', lambda: 'fp')
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


def _columns_of(ticker):
    f = FIXTURE[ticker]

    def columns(t, **kw):
        return {'template': f['kind'], 'columns': [{'key': k} for k in f['columns']],
                'rows': [{'id': line, 'cells': {k: {'value': x} for k, x in zip(f['columns'], values)}}
                         for line, values in f['lines'].items()]}
    return columns


def test_view_route_serves_every_period_and_rejects_unknown_currency(monkeypatch):
    client = _client(monkeypatch, _columns_of('ABKZ'))
    body = client.get('/api/catalog/issuer/ABKZ/view').json()
    assert body['supported'] and body['grid']['keys'] == GRID_KEYS and len(body['pl']) == 7
    assert body['hist'][5]['roe'] == pytest.approx(m.history(load('ABKZ'))[5]['roe'])
    assert client.get('/api/catalog/issuer/ABKZ/view?ccy=EUR').status_code == 422


def test_view_route_says_when_a_template_is_not_drawn_and_when_nothing_is_filed(monkeypatch):
    client = _client(monkeypatch, lambda t, **kw: {'template': 'insurance', 'columns': [], 'rows': []})
    assert client.get('/api/catalog/issuer/ALSK/view').json() == {'ok': True, 'kind': 'insurance', 'supported': False}
    client = _client(monkeypatch, lambda t, **kw: {'template': 'industry', 'columns': [], 'rows': []})
    assert client.get('/api/catalog/issuer/EMPT/view').status_code == 404


def test_view_route_reports_unavailable_dollar_rates(monkeypatch):
    client = _client(monkeypatch, _columns_of('ABKZ'))
    monkeypatch.setattr(usd_rates, 'usd_rate', lambda day: (_ for _ in ()).throw(OSError('down')))
    assert client.get('/api/catalog/issuer/ABKZ/view?ccy=USD').status_code == 503
