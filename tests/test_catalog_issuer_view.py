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
from server.catalog import issuer_lines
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
    ii, ni, ne = co.g('II', 5), co.g('NI', 5), co.g('NE', 5)
    # The owner: a bank's income statement starts from its total income, not from interest income.
    assert pl['bridge']['segs'][0]['l'] == 'Совокупный доход'
    assert segs['Совокупный доход']['v'] == pytest.approx(ii + ni) and segs['Совокупный доход']['share'] == pytest.approx(100)
    assert {x['l'] for x in segs['Совокупный доход']['sub']} == {'процентные', 'непроцентные'}
    assert segs['Чистый операционный доход']['v'] == pytest.approx(nii + ni - (ne or 0))
    flow = pl['flow']
    assert [c['l'] for c in flow['chain']] == ['Совокупный доход', 'Чистый операционный доход', 'Прибыль до налога', 'Чистая прибыль']
    assert flow['chain'][0]['v'] == pytest.approx(ii + ni) and flow['chain'][0]['share'] == pytest.approx(100)
    assert [(x['l'], x['v']) for x in flow['src']] == [('Процентные доходы', ii), ('Непроцентные доходы', ni)]
    assert flow['src'][0]['share'] == pytest.approx(ii / (ii + ni) * 100)
    assert [x['l'] for x in flow['steps'][0]['outs'] if not x['rest']] == ['Процентные расходы', 'Непроцентные расходы']
    assert all(c['share'] <= 100 for c in flow['chain']), 'no node is more than the whole'
    bs = v.balance_view(co)['periods'][5]
    assert bs['iea_share'] == pytest.approx(m.bank_checked(co)[5]['IEA'] / m.bank_checked(co)[5]['A'] * 100)
    view = v.statement_view(co)
    usd = v.convert_view(view, [{'flow': 10000.0, 'stock': 12500.0}] * co.grid['n'])['pl'][5]['flow']
    assert usd['src'][0]['v'] == pytest.approx(view['pl'][5]['flow']['src'][0]['v'] / 10000), 'its make-up in dollars too'
    assert usd['src'][0]['share'] == pytest.approx(view['pl'][5]['flow']['src'][0]['share'])


def test_dollar_view_divides_flows_by_the_average_and_balances_by_the_date_rate():
    co = load('ABKZ')
    view = v.statement_view(co)
    rates = [{'flow': 10000.0, 'stock': 12500.0}] * co.grid['n']
    usd = v.convert_view(view, rates)
    assert usd['lines']['F2010'][5] == pytest.approx(view['lines']['F2010'][5] / 10000)
    assert usd['lines']['F1400'][5] == pytest.approx(view['lines']['F1400'][5] / 12500)
    for k in ('rev', 'gp', 'op'):
        assert usd['hist'][5][k] == pytest.approx(view['hist'][5][k] / 10000)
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


def _banks(grid):
    """Two real banks and a third of the same lines: two are not a group."""
    return {**{t: load(t, grid) for t in ('SQBN', 'HMKB')}, 'BNK3': m.Issuer('BNK3', 'bank', grid, load('SQBN', grid).d)}


def test_bank_peers_and_overview_rank_hmkb_among_banks():
    grid = m.build_grid(GRID_KEYS)
    group = _banks(grid)
    pair = cmp.compare_view(group['HMKB'], 'bank', {t: group[t] for t in ('SQBN', 'HMKB')}, {}, {})['sel'][5]
    assert pair['peers']['cards']['roe'] is None and pair['peers']['med']['roe'] is None and pair['overview'] == [], 'one other bank is nobody to be ranked among'
    view = cmp.compare_view(group['HMKB'], 'bank', group, {}, {})
    rows, peers = view['sel'][5]['pools']['all']['rows'], view['sel'][5]['peers']
    assert rows['roe']['pmed'] == peers['med']['roe'] == peers['cards']['roe']['med'] is not None, 'one median on the card, in the table and among the ratios'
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
def _client(monkeypatch, columns, filings=()):
    from server.auth.access import _require_admin_user
    from server.catalog import filing_checks, peer_pack
    from server.catalog.routes import router
    svc.clear()
    monkeypatch.setattr(peer_pack, 'load_columns', columns)
    monkeypatch.setattr(peer_pack, 'fingerprint', lambda: 'fp')
    monkeypatch.setattr(filing_checks, 'issuer_docs', lambda ticker: list(filings))
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[_require_admin_user] = lambda: None
    return TestClient(app)


def _checks(client, ticker, ccy='UZS'):
    """The auditor's checks of the page: the administrator's address."""
    return client.get(f'/api/admin/catalog/issuer/{ticker}/quality?ccy={ccy}').json()['dq']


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


# ------------------------------------------- other templates, enterprise page
# UZAS (O'zbekinvest), NSBU insurance forms for 2024 and 2025, local copy 2026-11-07.
UZAS_COLUMNS = ['2024', '2025']
UZAS_LINES = {
    'INSURANCE_PL:060': [194765916.6, 183599960.8], 'INSURANCE_PL:070': [-60713976.4, -54884378.4],
    'INSURANCE_PL:080': [134051940.2, 128715582.4], 'INSURANCE_PL:090': [-131917953.6, -143604690.2],
    'INSURANCE_PL:140': [8650673.9, 32079491.2], 'INSURANCE_PL:150': [10784660.5, 17190383.4],
    'INSURANCE_PL:290': [25343213.2, 31865612.1], 'INSURANCE_PL:300': [-3494310.1, -5082148.4],
    'INSURANCE_PL:320': [21848903.1, 26783463.7],
    'INSURANCE_BS:130': [176248508.4, 172706954.8], 'INSURANCE_BS:480': [364525090.9, 190980937.9],
    'INSURANCE_BS:490': [540773599.3, 363687892.7], 'INSURANCE_BS:570': [136024256.5, 147418608.2],
    'INSURANCE_BS:720': [179270160.7, 128284176.5], 'INSURANCE_BS:730': [369342.2, 0],
    'INSURANCE_BS:930': [225109839.9, 87985108], 'DERIVED:total_liabilities': [404749342.8, 216269284.5],
}


def _table_of(template, columns, lines):
    return lambda t, **kw: {'template': template, 'columns': [{'key': k} for k in columns],
                            'rows': [{'id': line, 'cells': {k: {'value': x} for k, x in zip(columns, values)}}
                                     for line, values in lines.items()]}


def test_an_insurer_is_drawn_on_the_enterprise_page_by_what_its_lines_mean(monkeypatch):
    """Only banks have a page of their own; an insurer's forms are read as forms 1 and 2."""
    client = _client(monkeypatch, _table_of('insurance', UZAS_COLUMNS, UZAS_LINES))
    body = client.get('/api/catalog/issuer/UZAS/view').json()
    assert body['supported'] and body['kind'] == 'industry' and body['template'] == 'insurance'
    i = body['grid']['keys'].index('2024')
    lines = body['lines']
    assert lines['F2010'][i] == pytest.approx(194765.9166), 'net insurance revenue is the revenue'
    assert lines['F2020'][i] == pytest.approx(-60713.9764) and lines['F2270'][i] == pytest.approx(21848.9031)
    assert lines['F1400'][i] == pytest.approx(540773.5993) and lines['F1480'][i] == pytest.approx(136024.2565)
    assert lines['F1770'][i] == pytest.approx(404749.3428), 'liabilities include the net insurance reserves'
    assert body['hist'][i]['nm'] == pytest.approx(21848903.1 / 194765916.6 * 100)
    assert body['hist'][i]['gm'] == pytest.approx(134051940.2 / 194765916.6 * 100)
    assert not body['badBal'][i], 'assets = equity + liabilities'
    assert not [c for c in _checks(client, 'UZAS') if c['lvl'] == 'block'], 'the mapped forms reconcile'


def test_an_insurers_reserves_stay_in_its_funding_structure(monkeypatch):
    client = _client(monkeypatch, _table_of('insurance', UZAS_COLUMNS, UZAS_LINES))
    body = client.get('/api/catalog/issuer/UZAS/view').json()
    funding = body['bs']['periods'][body['grid']['keys'].index('2024')]['funding']
    assert funding['total'] == pytest.approx(540773.5993), 'equity and every liability, reserves included'
    other = next(p for p in funding['parts'] if p['l'] == 'Прочие обязательства')
    assert other['v'] == pytest.approx(179270.1607)
    assert sum(p['share'] for p in funding['parts']) == pytest.approx(100)


def test_sections_that_add_up_show_no_other_liabilities():
    # ABKZ 2025 as filed: long-term and current liabilities make up the total.
    co = m.issuer('ABKZ', 'industry', ['2025'], {'F1:400': [122461662], 'F1:480': [88552998], 'F1:490': [2454390],
                                                 'F1:600': [31454274], 'F1:770': [33908664]})
    funding = v.balance_view(co)['periods'][-1]['funding']
    assert [p['l'] for p in funding['parts']] == [n for n, _ in v.LIAB_PARTS]
    assert funding['total'] == pytest.approx(122461.662)


def test_leasing_funds_and_financial_companies_file_forms_1_and_2_and_get_the_page(monkeypatch):
    for template in ('leasing', 'fund', 'financial'):
        client = _client(monkeypatch, _table_of(template, ['2024', '2025'], {
            'F2:010': [50_000, 60_000], 'F2:270': [5_000, 6_000],
            'F1:400': [100_000, 120_000], 'F1:480': [40_000, 50_000], 'F1:770': [60_000, 70_000]}))
        body = client.get('/api/catalog/issuer/UZAL/view').json()
        assert body['supported'] and body['kind'] == 'industry' and body['template'] == template
        assert body['lines']['F2270'][-1] == pytest.approx(6.0)


def test_an_empty_long_term_line_is_what_the_total_leaves_after_current_liabilities():
    """ABKZ 2024 files total and current liabilities but no long-term line."""
    funding = v.balance_view(load('ABKZ'))['periods'][4]['funding']
    parts = {p['l']: p['v'] for p in funding['parts']}
    assert parts['Долгосрочные обязательства'] == pytest.approx(24229.473 - 21808.470)
    assert funding['total'] == pytest.approx(105671.409), 'equity and every liability'
    assert 'Прочие обязательства' not in parts


# ---------------------------------------------- «Аналоги» of a bank, by period
# Real CBU tables «на 1 января 2026» (cbu.uz), billions of sum.
CBU_STRUCTURE = {'kind': 'structure', 'date': '2026-01-01', 'unit': 'billion UZS',
                 'source_url': 'https://cbu.uz/upload/medialibrary/9aa/u5af4zrku662ymmov9r99jkje90603b8/Svedeniya-o-kreditakh-i-depozitakh-kommercheskikh-bankov.xlsx',
                 'rows': [{'name': 'Хамкор банк', 'ticker': 'HMKB', 'loans_bn': 23965.121245747083, 'deposits_bn': 15115.801871980138,
                           'household_loans_bn': 8621.25285258921, 'company_loans_bn': 15343.868393157873,
                           'household_deposits_bn': 8713.09519109523, 'company_deposits_bn': 6402.706680884909},
                          {'name': 'Узпромстройбанк', 'ticker': 'SQBN', 'loans_bn': 64935.56983261581, 'deposits_bn': 31452.54568453539,
                           'household_loans_bn': None, 'company_loans_bn': 55228.82160335569,
                           'household_deposits_bn': 10448.16973127239, 'company_deposits_bn': 21004.375953263},
                          {'name': 'Асака банк', 'ticker': None, 'household_loans_bn': 1.0, 'company_loans_bn': 1.0,
                           'household_deposits_bn': 1.0, 'company_deposits_bn': 1.0}]}
CBU_NPL = {'kind': 'npl', 'date': '2026-01-01', 'unit': 'billion UZS',
           'source_url': 'https://cbu.uz/upload/medialibrary/116/afmldre240a0v5oijqmmjlzprdpsv8jq/Informatsiya-o-problemnykh-kreditakh-kommercheskikh-bankov-_NPL_.xlsx',
           'rows': [{'name': 'Хамкор банк', 'ticker': 'HMKB', 'loans_bn': 23965.121245747083, 'npl_bn': 192.400459, 'npl_pct': 0.8028353248333511},
                    {'name': 'Узпромстройбанк', 'ticker': 'SQBN', 'loans_bn': 64935.56983261581, 'npl_bn': 1642.39739, 'npl_pct': 2.5292723144396856}]}


def test_nine_month_loan_and_deposit_growth_run_from_the_last_year_end():
    grid = m.build_grid(GRID_KEYS)
    h = m.history(load('HMKB', grid))
    assert h[6]['lg'] == pytest.approx((h[6]['NL'] / h[5]['NL'] - 1) * 100), 'nine months of 2026 against 31.12.2025, not annualised'
    assert h[6]['dg'] == pytest.approx((h[6]['DEP'] / h[5]['DEP'] - 1) * 100)
    assert h[5]['lg'] == pytest.approx((h[5]['NL'] / h[4]['NL'] - 1) * 100), 'a year against the year before'
    assert h[0]['lg'] is None, 'the first year has nothing to grow from'


def test_market_multiples_stand_only_beside_the_latest_period():
    grid = m.build_grid(GRID_KEYS)
    banks = {t: load(t, grid) for t in ('SQBN', 'HMKB')}
    market = {'HMKB': {'pe': 8.24, 'pb': 2.1, 'dy': 0.7}, 'SQBN': {'pe': 5.0, 'pb': 0.9, 'dy': 3.0}}
    view = cmp.compare_view(banks['HMKB'], 'bank', banks, {'SQBN': 'bank', 'HMKB': 'bank'}, market)
    assert view['live'] == 6, "a bank's latest period is its nine months"
    assert view['years'][6]['at']['HMKB']['pe'] == 8.24 and view['years'][6]['at']['HMKB']['dy'] == 0.7
    past = view['years'][5]['at']['HMKB']
    assert past['pe'] is None and past['pb'] is None and past['dy'] is None, "today's price says nothing of 2025"
    assert view['sel'][5]['peers']['med']['pe'] is None
    assert view['sel'][5]['pools']['all']['rows']['pe']['mv'] is None

    group = _group(grid)
    market = {'ABKZ': {'pe': 12.0, 'pb': 1.1, 'dy': 2.0, 'ep': 8.3, 'cg5': 14.0}, 'CBSK': {'pe': 8.3, 'pb': 1.88, 'dy': 7.36, 'ep': 12.0, 'cg5': 3.0}}
    view = cmp.compare_view(group['ABKZ'], 'chem', group, {'ABKZ': 'chem', 'CBSK': 'build', 'CBS2': 'build'}, market)
    assert view['live'] == 5, 'industrial peers compare nine months on the last year'
    assert view['years'][5]['at']['ABKZ']['pe'] == 12.0 and not {'ep', 'cagr'} & set(view['years'][5]['at']['ABKZ']), 'the growth of the market table is of net profit, not of revenue'
    old = view['years'][4]['at']['ABKZ']
    assert old['pe'] is None
    assert view['sel'][4]['peers']['all']['cards']['pe'] is None


def test_cbu_household_and_corporate_split_is_read_at_each_period_end():
    grid = m.build_grid(GRID_KEYS)
    assert cmp.cbu_day(grid, 5) == '2026-01-01', 'a year ends where the CBU table «на 1 января» of the next starts'
    assert cmp.cbu_day(grid, 6) == '2026-10-01'
    tables = {('structure', '2026-01-01'): CBU_STRUCTURE, ('npl', '2026-01-01'): CBU_NPL}
    cbu = cmp.cbu_at(grid, tables, {'HMKB': ['HMKB'], 'XSQB': ['XSQB', 'SQBN']})
    assert 6 not in cbu, 'no table on 1 October yet: nothing borrowed from another date'
    assert cbu[5]['date'] == '2026-01-01' and cbu[5]['src']['structure'] == CBU_STRUCTURE['source_url']
    h = cbu[5]['rows']['HMKB']
    assert h['HL'] == pytest.approx(8621252.85285258921) and h['CD'] == pytest.approx(6402706.680884909), 'millions of sum'
    assert h['hls'] == pytest.approx(8621.25285258921 / (8621.25285258921 + 15343.868393157873) * 100)
    assert h['hds'] == pytest.approx(8713.09519109523 / (8713.09519109523 + 6402.706680884909) * 100)
    assert h['npl'] == pytest.approx(0.8028353248333511)
    s = cbu[5]['rows']['XSQB']
    assert s['HL'] is None and s['hls'] is None and s['CL'] == pytest.approx(55228821.60335569), 'a withheld component stays withheld'
    assert set(cbu[5]['rows']) == {'HMKB', 'XSQB'}, 'a bank without a ticker is nobody on the page'

    banks = _banks(grid)
    third = {'date': '2026-01-01', 'rows': {'BNK3': {'hls': 20.0}, 'SQBN': {'hls': 30.0}}}
    held = cmp.cbu_at(grid, tables, {'HMKB': ['HMKB'], 'SQBN': ['SQBN']})
    held[5]['rows'] = {**third['rows'], 'HMKB': held[5]['rows']['HMKB']}
    view = cmp.compare_view(banks['HMKB'], 'bank', banks, {}, {}, held)
    row = view['years'][5]['at']['HMKB']
    assert row['HL'] == pytest.approx(8621252.85285258921) and row['npl'] == pytest.approx(0.8028353248333511)
    assert view['years'][5]['cbu'] == {'date': '2026-01-01', 'src': {'structure': CBU_STRUCTURE['source_url'], 'npl': CBU_NPL['source_url']}}
    assert view['years'][6]['cbu'] is None and view['years'][6]['at']['HMKB'].get('HL') is None
    assert view['sel'][5]['peers']['med']['hls'] is not None
    usd = cmp.convert_compare(view, [{'flow': 10000.0, 'stock': 12500.0}] * grid['n'])
    assert usd['years'][5]['at']['HMKB']['HL'] == pytest.approx(row['HL'] / 12500) and usd['years'][5]['at']['HMKB']['hls'] == row['hls']


def test_bank_compare_reads_the_cbu_tables_of_its_period_ends(tmp_path, monkeypatch):
    from server.terminal import cbu
    monkeypatch.setenv('CBU_DATA_DB', str(tmp_path / 'cbu.sqlite3'))
    grid = m.build_grid(GRID_KEYS)
    pack = {'issuers': {t: {'kind': 'bank', 'sector': 'bank', 'name': t, 'tickers': [t], 'columns': FIXTURE[t]['columns'], 'lines': FIXTURE[t]['lines']}
                        for t in ('SQBN', 'HMKB')}}
    monkeypatch.setattr(svc, 'own_issuer', lambda ticker: (load('HMKB', grid), 'bank'))
    monkeypatch.setattr(svc.peer_pack, 'build', lambda: pack)
    monkeypatch.setattr(svc.peer_pack, 'fingerprint', lambda: 'f')
    svc.clear()
    before = svc.compare('HMKB')
    assert before['years'][5]['cbu'] is None
    cbu.save('structure', '2026-01-01', CBU_STRUCTURE)
    cbu.save('npl', '2026-01-01', CBU_NPL)
    cbu.save('structure', '2026-09-01', {**CBU_STRUCTURE, 'date': '2026-09-01'})
    after = svc.compare('HMKB')
    assert after['years'][5]['cbu']['date'] == '2026-01-01', 'a newly stored CBU table is not hidden by the cache'
    assert after['years'][5]['at']['HMKB']['npl'] == pytest.approx(0.8028353248333511)
    assert after['years'][6]['cbu'] is None, 'the table of 1 September is not the balance of 30 September'
    # The monthly sync stores the next table from another process while the page's answer is cached.
    stamp = cbu.stamp(cmp.CBU_KINDS)
    assert stamp == (('npl', '2026-01-01', 1, stamp[0][3]), ('structure', '2026-09-01', 2, stamp[1][3]))
    cbu.save('structure', '2026-10-01', {**CBU_STRUCTURE, 'date': '2026-10-01'})
    assert svc.compare('HMKB')['years'][6]['cbu']['date'] == '2026-10-01', 'one more table, one more answer'


def test_nine_month_growth_is_shown_but_not_judged_against_whole_years():
    grid = m.build_grid(GRID_KEYS)
    banks = {t: load(t, grid) for t in ('SQBN', 'HMKB')}
    view = cmp.compare_view(banks['HMKB'], 'bank', banks, {}, {})
    entry = view['sel'][6]
    row = entry['self']['lg']
    at = entry['ys'].index(6)
    assert row['hv'][at] == pytest.approx(m.history(banks['HMKB'])[6]['lg']), 'the nine months still show their growth'
    assert row['heat'][at] is None and row['trend'] is None, 'nine months of growth are not a slowdown against a year'
    years = [v for i, v in zip(entry['ys'], row['hv']) if i != 6 and v is not None]
    assert row['med'] == pytest.approx(cmp.median(years)), 'the usual level is of whole years'
    assert entry['self']['roe']['heat'][at] is not None, 'an annualised ratio is still judged'
    assert all(s['self'] is None for s in entry['overview'] if s['k'] in ('lg', 'dg') and s['last'] == 6)


def test_a_bank_without_non_interest_income_draws_no_bridge_that_does_not_add_up():
    # Review of 21.12.2026: MCBA's nine months of 2026 started «Мост» at
    # «Процентные расходы −4 023» and landed on a loss, with no total income
    # and nothing to say why. Without the total the views start from, neither
    # is drawn; the line that is missing is named instead.
    co = load('HMKB')
    co.d['NI'] = [None] * len(co.d['NI'])
    co._ok = co._hist = None
    pl = v.bank_pl(co, 5)
    assert pl['bridge'] is None and pl['flow'] == {'error': 'withheld'}
    assert pl['withheld'] == [{'code': 'NI', 'form': 'BANK_PL', 'line': '4е', 'filed': None, 'reason': None}]


def test_a_refuted_line_under_the_base_total_is_named_with_the_reason_the_statement_layer_gave():
    co = load('HMKB')
    j = co.grid['keys'].index('asof:2026-09-30')
    co.d['NI'][j] = None
    co.wr = {'NI': [None] * co.grid['n']}
    co.wr['NI'][j] = 'LINE_CHECK_FAILED'
    co._ok = co._hist = None
    pl = v.bank_pl(co, j)
    assert pl['bridge'] is None and pl['flow'] == {'error': 'withheld'}
    assert pl['withheld'] == [{'code': 'NI', 'form': 'BANK_PL', 'line': '4е', 'filed': None, 'reason': 'LINE_CHECK_FAILED'}]
    # A period whose total is known is drawn as before.
    assert v.bank_pl(co, 5)['bridge']['segs'][0]['l'] == 'Совокупный доход'


def test_an_enterprise_whose_revenue_is_refuted_draws_no_bridge():
    # JASM 2023, QATT and UZMK 9 мес. 2026: form 2 line 010 refuted (revenue
    # less cost of sales is not the filed gross profit).
    co = load('ABKZ')
    j = 5
    filed = co.d['F2010'][j]
    co.d['F2010'][j] = None
    co.w = {'F2010': [None] * co.grid['n']}
    co.wr = {'F2010': [None] * co.grid['n']}
    co.w['F2010'][j], co.wr['F2010'][j] = filed, 'SOURCE_GROSS_PROFIT_MISMATCH'
    pl = v.industry_pl(co, j)
    assert pl['bridge'] is None and pl['flow'] == {'error': 'withheld'}
    assert pl['withheld'] == [{'code': 'F2010', 'form': 'F2', 'line': '010', 'filed': filed, 'reason': 'SOURCE_GROSS_PROFIT_MISMATCH'}]


def test_the_reason_of_a_refuted_cell_is_kept_when_the_cell_holds_no_amount():
    # MCBA 9 мес. 2026: line 4е is `blocked` (LINE_CHECK_FAILED) with no value.
    template = {'columns': [{'key': '2026-09-30'}],
                'rows': [{'id': 'BANK_PL:4е', 'cells': {'2026-09-30': {'value': None, 'quality': 'blocked', 'reason': 'LINE_CHECK_FAILED'}}}]}
    full = {'columns': [], 'rows': []}
    slots = ['asof:2026-09-30']
    assert issuer_lines._refuted_lines(template, full, slots, 'reason') == {'BANK_PL:4е': ['LINE_CHECK_FAILED']}
    assert issuer_lines._refuted_lines(template, full, slots) == {}


def test_a_withheld_period_converts_to_dollars():
    co = load('ABKZ')
    j = 5
    co.d['F2010'][j] = None
    co.w = {'F2010': [None] * co.grid['n']}
    co.w['F2010'][j] = 12_000.0
    view = v.statement_view(co)
    rates = [{'flow': 12_000.0, 'stock': 12_000.0}] * co.grid['n']
    usd = v.convert_view(view, rates)['pl'][j]
    assert usd['bridge'] is None and usd['flow'] == {'error': 'withheld'}
    assert usd['withheld'][0]['filed'] == pytest.approx(1.0)


# ------------------------------------------- lines the filing's own arithmetic refutes
ROOT = Path(__file__).parents[1]
QZSM = json.loads((ROOT / 'e2e' / 'fixtures' / 'qzsm-income-dashboard.json').read_text(encoding='utf-8'))['annual']
UZMK = json.loads((ROOT / 'tests' / 'fixtures' / 'financial_columns' / 'uzmk_income_history.json').read_text(encoding='utf-8'))['annual']


def recorded(ticker, table):
    """The issuer the page draws from a recorded statement table, refuted cells included."""
    none = {'columns': [], 'rows': []}
    slots, lines = issuer_lines._merged_lines(table, none)
    return m.issuer(ticker, 'industry', slots, lines, issuer_lines._refuted_lines(table, none, slots), issuer_lines._refuted_lines(table, none, slots, 'reason'))


def filed_at(view, key):
    i = view['grid']['keys'].index(key)
    return {code: (row[i]['v'], row[i]['reason']) for code, row in view['asFiled'].items() if row[i]}


def test_qzsm_profit_that_does_not_add_up_is_sent_as_filed_and_counted_nowhere():
    # Nine months of 2026: 240 = 6 403 562, 250 = 260 = 0, 270 = 4 691 715.
    co = recorded('QZSM', QZSM)
    view, j = v.statement_view(co), co.grid['index']['asof:2026-09-30']
    why = 'SOURCE_NET_PROFIT_MISMATCH'
    assert filed_at(view, 'asof:2026-09-30') == {'F2240': (pytest.approx(6403.562), why), 'F2250': (0, why), 'F2260': (0, why),
                                                 'F2270': (pytest.approx(4691.715), why)}
    assert view['lines']['F2270'][j] is None and view['lines']['F2240'][j] is None
    assert view['hist'][j]['nm'] is None and view['hist'][j]['roe'] is None and view['hist'][j]['np'] is None
    assert svc.with_eps(view, [{'ticker': 'QZSM', 'shares_outstanding': 1_000_000}])['eps'][j] is None
    assert all(row[i] is None for row in view['asFiled'].values() for i in range(j)), 'the sound years carry nothing'
    # The bridge is drawn as far as the report adds up; no loss is said of a period that filed a profit.
    assert view['pl'][j]['flow'] == {'error': 'missing', 'lines': ['Прибыль до налога', 'Чистая прибыль'], 'refuted': True}
    assert view['pl'][j]['bridge']['segs'][-1]['l'] == 'Операционная прибыль'


def test_uzmk_revenue_cost_and_gross_profit_are_sent_as_filed():
    # Openinfo quarter 19077: 010 = 5 430 335 106, 020 = −3 847 324 463, 030 = 942 389 976.
    co = recorded('UZMK', UZMK)
    view, j = v.statement_view(co), co.grid['index']['asof:2026-09-30']
    why = 'SOURCE_GROSS_PROFIT_MISMATCH'
    assert filed_at(view, 'asof:2026-09-30') == {'F2010': (pytest.approx(5430335.106), why), 'F2020': (pytest.approx(-3847324.463), why),
                                                 'F2030': (pytest.approx(942389.976), why)}
    assert view['pl'][j]['flow'] == {'error': 'withheld'} and view['hist'][j]['gm'] is None
    # The annual report of 2025 has the same fault in its profit.
    assert filed_at(view, '2025')['F2270'] == (pytest.approx(284061.318), 'SOURCE_NET_PROFIT_MISMATCH')
    assert view['lines']['F2270'][co.grid['index']['2025']] is None


def test_only_a_refusal_by_the_filings_own_arithmetic_is_sent_with_its_amount():
    def sent(line, reason, held=4_691_715, kind='industry'):
        co = m.issuer('X', kind, ['2024', '2025'], {line: [1_000, None]}, {line: [None, held]}, {line: [None, reason]})
        return filed_at(v.statement_view(co), '2025')
    for reason in ('UNDER_REVIEW', 'CONFLICTING_SOURCE_VALUES', 'INCONSISTENT_CUMULATIVE_INCOME', 'UNIT_UNRESOLVED', 'UNFILLED_BANK_LINE'):
        assert sent('F2:270', reason) == {'F2270': (None, reason)}, 'the reason alone'
    assert sent('F2:270', None) == {}
    # A withdrawn figure has a reason and no amount.
    assert sent('F2:270', 'SOURCE_NET_PROFIT_MISMATCH', None) == {'F2270': (None, 'SOURCE_NET_PROFIT_MISMATCH')}
    # A balance line and a bank's line are lines of the filing too.
    assert sent('F1:400', 'SOURCE_BALANCE_MISMATCH') == {'F1400': (pytest.approx(4691.715), 'SOURCE_BALANCE_MISMATCH')}
    assert sent('BANK_PL:4е', 'LINE_CHECK_FAILED', kind='bank') == {'NI': (pytest.approx(4691.715), 'LINE_CHECK_FAILED')}


def test_a_sound_bank_has_no_lines_sent_as_filed():
    assert v.statement_view(load('HMKB'))['asFiled'] == {}


def test_a_banks_flow_without_a_refused_profit_does_not_say_the_report_lacks_it():
    co = load('HMKB')
    co.d['PBT'] = [None if i == 5 else x for i, x in enumerate(co.d['PBT'])]
    assert v.statement_view(co)['pl'][5]['flow'] == {'error': 'missing', 'lines': ['Прибыль до налога']}
    co.wr = {'PBT': [None] * 5 + ['LINE_CHECK_FAILED', None]}
    assert v.statement_view(co)['pl'][5]['flow'] == {'error': 'missing', 'lines': ['Прибыль до налога'], 'refuted': True}


def test_lines_sent_as_filed_convert_at_the_periods_average_rate():
    co = recorded('UZMK', UZMK)
    view, j = v.statement_view(co), co.grid['index']['asof:2026-09-30']
    usd = v.convert_view(view, [{'flow': 12_000.0, 'stock': 13_000.0}] * co.grid['n'])
    assert usd['asFiled']['F2010'][j] == {'v': pytest.approx(5430335.106 / 12_000), 'reason': 'SOURCE_GROSS_PROFIT_MISMATCH'}
    assert usd['asFiled']['F2010'][0] is None
    # Without a rate for the period there is no amount to show.
    assert v.convert_view(view, [None] * co.grid['n'])['asFiled']['F2010'][j] is None


def test_a_missing_node_of_the_flow_is_not_called_a_loss():
    step = [{'ins': [], 'outs': []}] * 2
    assert v.flow([('Выручка', 100.0), ('Валовая прибыль', None), ('Чистая прибыль', 5.0)], step) == {'error': 'missing', 'lines': ['Валовая прибыль']}
    assert v.flow([('Выручка', 100.0), ('Валовая прибыль', None), ('Чистая прибыль', -5.0)], step) == {'error': 'loss'}


def test_the_filed_equation_reaches_the_page_through_the_statement_layer():
    # observations.check → _refuted_lines → statement_view: the reason names stay joined up.
    from financial_columns import observations
    names = {'240': 'profit_before_tax', '250': 'income_tax', '260': 'other_profit_payments', '270': 'net_income'}
    rows = [{'source_form': 'F2', 'source_code': code, 'metric_id': name, 'standard': 'NSBU', 'scope': 'separate', 'source_version': 'q3',
             'period_start': '2026-01-01', 'period_end': '2026-09-30', 'quality': 'valid', 'value': value}
            for (code, name), value in zip(names.items(), ('6403562', '0', '0', '4691715'))]
    observations.check(rows)
    table = {'columns': [{'key': '2026-09-30', 'basis': 'ytd'}],
             'rows': [{'id': f"F2:{r['source_code']}", 'cells': {'2026-09-30': r}} for r in rows]}
    assert filed_at(v.statement_view(recorded('QZSM', table)), 'asof:2026-09-30')['F2270'] == (pytest.approx(4691.715), 'SOURCE_NET_PROFIT_MISMATCH')


def test_a_bank_balance_shows_securities_and_repo_instead_of_hiding_them_in_other():
    # TRSB 9 мес. 2026: reverse repo alone is 28% of assets and used to sit in «Прочее».
    co = load('HMKB')
    j = co.grid['keys'].index('2025')
    a = co.g('A', j)
    for code in ('S4', 'TS', 'TSN'):
        co.d.setdefault(code, [None] * co.grid['n'])
    # Line 4а is before reserves; the balance adds up from the net 4г (or line 4 when 4г is not filed).
    co.d['S4'][j], co.d['TS'][j], co.d['TSN'][j], co.d['REPO'][j] = 0.1 * a, 0.11 * a, 0.1 * a, 0.2 * a
    (_, parts), _ = v.bank_parts(co, j)
    got = dict(parts)
    assert got['Ценные бумаги'] == pytest.approx(0.1 * a) and got['РЕПО'] == pytest.approx(0.2 * a)
    assert sum(got.values()) == pytest.approx(a) or got['Прочее'] == 0


def test_a_bank_balance_takes_line_4_when_net_securities_are_not_filed():
    co = load('HMKB')
    j = co.grid['keys'].index('2025')
    for code in ('S4', 'TS', 'TSN'):
        co.d.setdefault(code, [None] * co.grid['n'])
    co.d['S4'][j], co.d['TS'][j], co.d['TSN'][j] = 581.8, 581.1, 0
    (_, parts), _ = v.bank_parts(co, j)
    assert dict(parts)['Ценные бумаги'] == pytest.approx(581.8)


def test_the_view_shows_the_issuers_own_filing_errors_in_both_currencies(monkeypatch):
    """Problem report 20.12.2026 §6: errors in the issuer's own report are shown
    in the data check, in the report's column, without changing a figure."""
    filing = {'period_end': '2025-12-31', 'rows': [
        {'source_form': 'BANK_BS', 'source_code': code, 'current': {'value': value, 'quality': 'valid'}}
        for code, value in (('14', 1_000_000_000), ('15', 600_000_000), ('16', 0), ('17', 0), ('18', 0), ('19', 0),
                            ('20', 0), ('21', 0), ('22', 0), ('23', 0), ('24', 0), ('25', 700_000_000))]}
    client = _client(monkeypatch, _columns_of('HMKB'), [filing])
    body = client.get('/api/catalog/issuer/HMKB/view').json()
    y = body['grid']['keys'].index('2025')
    found = [c for c in _checks(client, 'HMKB') if c['row'] == 'filing']
    assert [(c['y'], c['code'], c['src'], c['args']['line']) for c in found] == [(y, 'filing_sum', 'issuer', '25')]
    assert found[0]['args']['filed'] == pytest.approx(700_000) and found[0]['args']['computed'] == pytest.approx(600_000)
    # The figures are those of the filing as stored, untouched by the check.
    assert body['lines']['L'][y] == pytest.approx(m.issuer('HMKB', 'bank', FIXTURE['HMKB']['columns'], FIXTURE['HMKB']['lines']).g('L', y))
    monkeypatch.setattr(usd_rates, 'usd_rate', lambda day: 12_000.0)
    usd = [c for c in _checks(client, 'HMKB', 'USD') if c['row'] == 'filing']
    assert usd[0]['args']['line'] == '25' and usd[0]['args']['parts'][0] == '15'
    assert usd[0]['args']['filed'] == pytest.approx(700_000 / 12_000)


def test_a_bank_line_that_could_not_be_read_is_not_drawn_as_nought():
    # BRBN 2024: lines 2 and 3 carry one amount, the statement layer leaves both out.
    co = load('HMKB')
    j = co.grid['keys'].index('2025')
    co.d['CBU'][j] = co.d['IB'][j] = None
    co._ok = None
    (_, parts), _ = v.bank_parts(co, j)
    labels = [label for label, _ in parts]
    assert 'Прочее и непрочитанные строки' in labels and 'Прочее' not in labels
    assert 'Средства в ЦБ' not in labels and 'Другие банки' not in labels


def test_the_view_names_a_refuted_balance_with_its_filed_totals(monkeypatch):
    """Review of §4.1 (OCBK, 9 months 2026): the statement layer refutes the
    three totals (`blocked`). The page leaves the period out and the data check
    says why, with the amounts as filed, instead of «баланс не прочитан»."""
    keys = ['2025', '2026-09-30']
    filed = {'BANK_BS:14': (12_201_759_000, 14_620_710_893), 'BANK_BS:25': (11_180_788_000, 13_322_924_733),
             'BANK_BS:30': (1_020_971_000, 266_359_743), 'BANK_PL:11': (150_000_000, 266_359_743),
             'BANK_PL:1л': (1_500_000_000, 1_200_000_000)}

    def cell(line, k, v):
        blocked = k == '2026-09-30' and line.startswith('BANK_BS')
        return {'value': v, 'quality': 'blocked' if blocked else 'valid', 'reason': 'SOURCE_BALANCE_MISMATCH' if blocked else None}

    def columns(t, **kw):
        return {'template': 'bank', 'columns': [{'key': k} for k in keys],
                'rows': [{'id': line, 'cells': {k: cell(line, k, v) for k, v in zip(keys, vs)}} for line, vs in filed.items()]}

    client = _client(monkeypatch, columns)
    body = client.get('/api/catalog/issuer/OCBK/view').json()
    y = body['grid']['keys'].index('asof:2026-09-30')
    bal = [c for c in _checks(client, 'OCBK') if c['y'] == y and c['row'] == 'bal']
    assert [(c['lvl'], c['code']) for c in bal] == [('block', 'balance_refuted')]
    assert bal[0]['args']['equity_is_profit'] and bal[0]['args']['pct'] == pytest.approx(7.05, abs=0.01)
    assert bal[0]['args']['reasons'] == {'14': 'SOURCE_BALANCE_MISMATCH', '25': 'SOURCE_BALANCE_MISMATCH', '30': 'SOURCE_BALANCE_MISMATCH'}
    # The refuted totals stay out of the figures.
    assert body['bs']['periods'][y] is None and body['lines']['A'][y] is None
    monkeypatch.setattr(usd_rates, 'usd_rate', lambda day: 12_000.0)
    usd = next(c for c in _checks(client, 'OCBK', 'USD') if c['code'] == 'balance_refuted')
    assert usd['args']['assets'] == pytest.approx(14_620_710.893 / 12_000) and usd['args']['refuted'] == ['14', '25', '30']
    assert usd['args']['equity_is_profit'] is True and usd['args']['pct'] == pytest.approx(7.05, abs=0.01)


def test_a_banks_total_income_is_as_filed_with_the_currency_result_beside_it():
    """HMKB 2024 (Openinfo report 360): 4 354 bn of interest and 7 587 bn of
    non-interest income, 1л + 4е, whatever currency dealing they hold."""
    co = load('HMKB')
    j = co.grid['keys'].index('2024')
    gross = v.bank_pl(co, j)
    for code, value in (('FXI', 6_155_438.451), ('FXE', 5_496_941.603)):
        co.d.setdefault(code, [None] * co.grid['n'])[j] = value
    co._ok = co._hist = None
    pl = v.bank_pl(co, j)
    segs = {s['l']: s for s in pl['bridge']['segs']}
    ii, ni, ne = co.g('II', j), 7_587_296.069, 5_826_948.504
    assert segs['Совокупный доход']['v'] == pytest.approx(ii + ni)
    assert {x['l']: x['v'] for x in segs['Совокупный доход']['sub']}['непроцентные'] == pytest.approx(ni)
    assert segs['Непроцентные расходы']['v'] == pytest.approx(-ne)
    old = {s['l']: s for s in gross['bridge']['segs']}
    assert segs['Чистый операционный доход']['v'] == pytest.approx(old['Чистый операционный доход']['v'])
    assert segs['Чистая прибыль']['v'] == pytest.approx(old['Чистая прибыль']['v'])
    flow = pl['flow']
    assert flow['chain'][0]['v'] == pytest.approx(ii + ni)
    assert dict((x['l'], round(x['share'], 1)) for x in flow['src']) == {'Процентные доходы': 36.5, 'Непроцентные доходы': 63.5}
    assert [x['v'] for x in flow['steps'][0]['outs'] if x['l'] == 'Непроцентные расходы'] == [pytest.approx(ne)]
    assert flow['chain'][1]['v'] == pytest.approx(gross['flow']['chain'][1]['v'])
    # The table reads the same lines, in dollars too.
    view = v.statement_view(co)
    assert view['checked'][j]['NI'] == pytest.approx(ni)
    usd = v.convert_view(view, [{'flow': 10000.0, 'stock': 12500.0}] * co.grid['n'])
    assert usd['checked'][j]['NI'] == pytest.approx(ni / 10000) and usd['checked'][j]['FX'] == pytest.approx(658_496.848 / 10000)


def test_a_period_whose_revenue_is_withheld_still_has_its_income_statement():
    # Review of 21.12.2026: UZMK 9 мес. 2026 and JASM 2023 have form 2 filed
    # with only line 010 refuted; the page said «нет отчёта о прибылях» and
    # showed another year. A period has an income statement when any of its
    # lines was filed, drawn or refuted; one rule for every tab (plFiled).
    co = load('ABKZ')
    j = 5
    filed = co.d['F2010'][j]
    co.d['F2010'][j] = None
    co.w = {'F2010': [None] * co.grid['n']}
    co.w['F2010'][j] = filed
    view = v.statement_view(co)
    assert view['plFiled'][j] is True and view['pl'][j]['withheld']
    # Every line refuted is still a filed report.
    for code in [c for c in co.d if c.startswith('F2')]:
        co.d[code][j] = None
    assert v.statement_view(co)['plFiled'][j] is True
    # No line at all, filed or refuted: no income statement.
    co.w = {}
    assert v.statement_view(co)['plFiled'][j] is False
    rates = [{'flow': 12_000.0, 'stock': 12_000.0}] * co.grid['n']
    assert v.convert_view(v.statement_view(co), rates)['plFiled'] == v.statement_view(co)['plFiled']


def test_a_bank_period_with_its_total_income_withheld_has_its_income_statement():
    co = load('HMKB')
    j = co.grid['keys'].index('asof:2026-09-30')
    co.d['NI'][j] = None
    co._ok = co._hist = None
    assert v.statement_view(co)['plFiled'][j] is True


# ── EPS and D/E of the overview ─────────────────────────────────────────────

def test_debt_to_equity_is_all_liabilities_on_equity_and_blank_without_sound_equity():
    industry, bank = load('ABKZ'), load('HMKB')
    i = industry.grid['ytd']
    got = v.statement_view(industry)['de'][i]
    assert got == pytest.approx(industry.g('F1770', i) / industry.g('F1480', i))
    k = bank.grid['ytd']
    assert v.statement_view(bank)['de'][k] == pytest.approx(36_204_146.303 / 8_185_132.247)
    bank = load('HMKB')
    bank.d['L'] = [x * 1.5 if x else x for x in bank.d['L']]   # no longer adds up
    assert v.statement_view(bank)['de'][k] is None
    industry = load('ABKZ')
    industry.d['F1480'] = [None if x is None else -abs(x) for x in industry.d['F1480']]
    assert set(v.statement_view(industry)['de']) == {None}


def test_eps_divides_the_shown_periods_profit_by_every_share_class():
    co = load('HMKB')
    view = {**v.statement_view(co), 'supported': True}
    classes = [{'ticker': 'HMKB', 'shares_outstanding': 125_289_246_000}, {'ticker': 'HMKBP', 'shares_outstanding': 4_040_550_000}]
    k = co.grid['ytd']
    shown = svc.with_eps(view, classes)
    assert shown['eps'][k] == pytest.approx(1_480_422_343_000 / 129_329_796_000)
    # Dollars follow the converted profit; the share count is never converted.
    dollars = v.convert_view(view, [{'flow': 12000, 'stock': 12100}] * co.grid['n'])
    assert svc.with_eps(dollars, classes)['eps'][k] == pytest.approx(shown['eps'][k] / 12000)
    # A class without a count, or no count at all, gives no figure.
    assert set(svc.with_eps(view, [classes[0], {'ticker': 'HMKBP', 'shares_outstanding': None}])['eps']) == {None}
    assert set(svc.with_eps(view, [])['eps']) == {None}
    # SQBN 2024 was filed in single sums: that profit is not shown, nor its EPS.
    sqb = load('SQBN')
    bad = sqb.grid['index']['2024']
    assert svc.with_eps(v.statement_view(sqb), classes)['eps'][bad] is None


def test_share_classes_are_grouped_by_issuer_and_an_unread_registry_leaves_a_dash(monkeypatch):
    import catalogue.market_store as market_store
    import securities_catalog
    monkeypatch.setattr(securities_catalog, 'get_securities_map', lambda: {
        'HMKB': {'name': 'Hamkorbank', 'type': 'stock'}, 'HMKBP': {'name': 'Hamkorbank', 'type': 'stock', 'is_preferred': True},
        'HMKB1': {'name': 'Hamkorbank', 'type': 'bond'}})
    monkeypatch.setattr(market_store, 'get_all_listings', lambda: {'HMKB': {'shares_outstanding': 100}, 'HMKBP': {'shares_outstanding': 5},
                                                                    'HMKB1': {'shares_outstanding': 7}})
    svc.clear()
    assert sorted(c['shares_outstanding'] for c in svc.share_classes('HMKBP')) == [5, 100]
    svc.clear()
    monkeypatch.setattr(market_store, 'get_all_listings', lambda: 1 / 0)
    assert svc.share_classes('HMKB') == []
    svc.clear()


def test_the_issuers_own_multiples_stand_whatever_its_returns_and_the_chosen_year_are():
    """UTGA, KSCM: no ROE and no margin, yet a price and a P/B. UZML: the page opened on 2024 and said «нет свежей цены»."""
    grid = m.build_grid(GRID_KEYS)
    group = _group(grid)
    group['CBSK'].d = {k: v for k, v in group['CBSK'].d.items() if k not in ('F2270', 'F2010')}
    me = group['CBSK']
    me.twelve = {'end': '2026-09-30', 'base': {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}, 'old': False, 'old_balance': False, 'metrics': {}, 'flows': {}}
    market = {'ABKZ': {'pe': 12.0, 'pb': 1.1}, 'CBS2': {'pe': 9.0, 'pb': 1.4}, 'CBSK': {'pe': None, 'pb': 27.5, 'marks': {'pe': {'value': None, 'status': 'loss'}}}}
    view = cmp.compare_view(me, 'build', group, {t: 'build' for t in group}, market)
    own = view['years'][view['live']]['at']['CBSK']
    assert own['pb'] == 27.5 and own['marks']['pe']['status'] == 'loss'
    for sel in view['sel'].values():
        assert sel['pools']['all']['rows']['pb']['mv'] == 27.5, "today's price stands beside every year"
    others = cmp.compare_view(group['ABKZ'], 'build', group, {t: 'build' for t in group}, market)
    assert 'CBSK' not in others['years'][others['live']]['at'], 'nothing of its own to compare with'


def test_the_page_opens_on_the_twelve_months_the_market_reads():
    co = load('ABKZ', m.build_grid(GRID_KEYS))
    co.d = {**co.d, 'F2270': [*co.d['F2270'][:6], None]}
    assert m.auto_year(co) == 5
    co.twelve = {'base': {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}}
    assert m.auto_year(co) == (6 if 6 in m.avail_years(co) else 5)


def test_every_line_a_check_took_off_reaches_the_page_not_only_the_first_total():
    # Review of 27.12.2026: UZMK filed its profit of 2025, a check refused it, and the page said the report has no such line.
    co = load('HMKB')
    j = co.grid['keys'].index('2025')
    kept = co.d['NP'][j]
    co.wr = {'NP': [None] * co.grid['n'], 'PR': ['LINE_CHECK_FAILED'] * co.grid['n']}
    co.wr['NP'][j] = 'SOURCE_NET_PROFIT_MISMATCH'
    assert kept is not None and 'NP' not in v.statement_view(co)['held'], 'a line that is drawn after all is not one taken off'
    co.d['NP'][j] = None
    co._ok = co._hist = None
    assert v.statement_view(co)['held']['NP'] == [j]


def test_a_banks_balance_is_judged_by_the_banks_own_lines():
    # Every period of every bank read as «баланс не сходится»: the rule asked for an enterprise's line 400.
    co = load('HMKB')
    checked = [c['bal'] for c in m.bank_checked(co)]
    assert any(checked) and v.statement_view(co)['badBal'] == [not ok for ok in checked]
