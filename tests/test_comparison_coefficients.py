"""The Catalogue's coefficients on /compare: the same figures, in the comparison's units, with a reason for each gap."""
from datetime import date, timedelta
from io import BytesIO

import pytest

from server.catalog import coefficients as catalogue
from server.catalog import issuer_model
from server.comparison import coefficients, routes, updates
from tests.test_catalog_coefficients import bank, blocked, filed, made_up, nine_months, struck
from tests.test_company_comparison import source  # noqa: F401 — the stored filings of the comparison

YEAR = '2025-12-31'
MARKET = {'market_cap': 9e12, 'market_cap_reason': None, 'issuer_shares': 1e6, 'issuer_par': None, 'dividends_12m': {'total': 3e6, 'decisions': 1}}
NAME = {code: name for code, (name, _) in coefficients.NAMES.items()}


def cells_of(record, end=YEAR, cells=None, **beside):
    return coefficients.add(cells or {}, record, date.fromisoformat(end), {'url': 'https://openinfo.uz/x'}, beside)


@pytest.mark.parametrize('ticker,template,forms', [('uztl', 'industry', ('F1', 'F2')), ('uzal', 'leasing', ('F1', 'F2')), ('kfsk', 'insurance', ('INSURANCE_BS', 'INSURANCE_PL'))])
def test_each_type_has_the_catalogues_figures_in_sum(ticker, template, forms):
    co, _ = struck(template, filed(ticker, *forms))
    shown = catalogue.laid(co, co.grid['keys'].index('2025'), MARKET, None, True)
    cells, has = cells_of(co.twelve, market=MARKET)
    own = [k for k, *_ in catalogue.KEYS[catalogue.family(template)] if k not in ('ps', 'eps', 'bvps')]
    assert has == {'family': catalogue.family(template), 'keys': [NAME[k] for k in own]}
    for key in own:
        cell, unit = cells[NAME[key]], catalogue.ALL[key][0]
        if key in shown['v']:
            assert cell['value'] == pytest.approx(shown['v'][key] * (1e6 if unit == 'sum' else 1)), key
            assert cell['unit'] == {'sum': 'UZS', 'share': 'UZS/share', '%': '%', '×': 'x'}[unit] and cell['formula']
        else:
            assert cell['value'] is None and cell['say'] == shown['say'][key], key
    assert not {'price_to_sales', 'eps', 'npl', 'bvps'} & cells.keys(), 'the page has rows of its own for them'


def test_uztelecom_2025_in_sum_and_its_current_liquidity():
    co, _ = struck('industry', filed('uztl', 'F1', 'F2'))
    cells, _ = cells_of(co.twelve, cells={'current_ratio': {'value': .9, 'status': 'derived', 'unit': 'x', 'mark': 'ok', 'marks': []}})
    assert cells['borrowings']['value'] == pytest.approx((5628836416 + 1936822167) * 1000)
    assert cells['current_ratio']['value'] == pytest.approx((28021846 + 248388016 + 1529232185 + 889252507) / 4454606112)
    assert cells['quick_ratio']['value'] < cells['current_ratio']['value'] and 'basis' not in cells['current_ratio']


@pytest.mark.parametrize('end', [YEAR, '2024-12-31', '2025-06-30'])
def test_the_pages_own_book_value_stays_in_every_period(end):
    co, _ = made_up()
    was = {'value': 475.4, 'unit': 'UZS/share'}
    cells, has = cells_of(co.twelve, end=end, cells={'bvps': was}, market=MARKET)
    assert cells['bvps'] == was and 'bvps' not in has['keys']


def test_a_refused_line_stands_as_filed_under_its_mark():
    cells = cells_of(made_up({'F2:240': blocked(80.0)})[0].twelve)[0]
    cell = cells['profit_before_fx']
    assert cell['value'] == pytest.approx(.1 * 1e6) and 'say' not in cell
    assert (cell['mark'], cell['marks'], cell['why']) == ('as_filed', ['as_filed'], [{'period': YEAR, 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}])


def test_a_share_count_off_the_charter_capital_doubts_what_stands_on_it():
    co, _ = made_up()
    par = co.twelve['coef']['rows']['2025']['base']['charter'] * 1e6
    sound, off = (cells_of(co.twelve, market={**MARKET, 'issuer_par': par * times})[0] for times in (1, 2))
    for key in ('ev_ebitda', 'payout'):
        assert 'mark' not in sound[key] and off[key]['value'] == sound[key]['value'] is not None
        assert off[key]['mark'] == 'shares_differ' and 'say' not in off[key]
    assert 'mark' not in off['net_debt']


def test_a_financial_company_that_files_an_enterprises_forms_has_the_common_ones_only():
    """The commodity exchange: the Catalogue counts no loans or liquidity on the money of those who trade there."""
    co, _ = made_up()
    was = {'value': 2.0, 'status': 'derived', 'unit': 'x'}
    cells, has = coefficients.add({'current_ratio': was}, co.twelve, date.fromisoformat(YEAR), None, {'market': MARKET}, sector='finance')
    assert has == {'family': 'finance', 'keys': [NAME[k] for k, *_ in catalogue.KEYS['finance'] if k not in coefficients.OWN_ROWS]}
    assert not {'net_debt', 'roic', 'ev_ebitda', 'quick_ratio'} & cells.keys() and cells['current_ratio'] == {**was, 'basis': 'current_assets'}


def test_a_gap_is_a_word_and_never_a_nought():
    def of(last=None, **beside):
        return cells_of(made_up(last)[0].twelve, **beside)[0]
    cells = of({'F1:570': 0.0, 'F1:730': 0.0}, market=MARKET)
    assert (cells['borrowings']['value'], cells['borrowings']['say']) == (0, 'no_debt') and cells['net_debt']['say'] == 'net_cash'
    assert of({'F2:270': -5.0})['profit_growth']['say'] == 'now_loss'
    assert of({'F1:370': None})['net_debt']['say'] == 'line:F1:370'
    stale = of(market={**MARKET, 'market_cap': None, 'market_cap_reason': 'STALE_PRICE'})['ev_ebitda']
    assert stale['value'] is None and stale['mark'] == 'no_price'
    for cell in cells.values():
        assert cell['value'] is not None or cell.get('say') or cell.get('mark'), cell


def test_a_period_the_catalogue_does_not_have_borrows_nothing():
    co, _ = made_up()
    was = {'value': 2.0, 'status': 'derived', 'unit': 'x'}
    cells, has = cells_of(co.twelve, end='2025-06-30', cells={'current_ratio': was}, market=MARKET)
    assert has and all(cells[k]['value'] is None and cells[k]['say'] == 'period' for k in has['keys'] if k != 'current_ratio')
    assert cells['current_ratio'] == {**was, 'basis': 'current_assets'}, 'the old formula stands, and says so'
    cells, _ = cells_of(co.twelve, end='2024-12-31', market=MARKET)
    assert cells['ev_ebitda']['say'] == cells['payout']['say'] == 'today', 'no price of today beside an earlier year'
    assert cells['borrowings']['value'] == pytest.approx(150_000)
    assert cells_of({}, cells={'current_ratio': was})[1] is None


def unfinished(ttm=True):
    keys, rows, quarters, fin = nine_months()
    return struck('industry', rows, keys, quarters, fin if ttm else {**fin, 'prior': None, 'prior_refused': True})[0]


def test_the_unfinished_year_names_its_twelve_months():
    co = unfinished()
    cells, _ = cells_of(co.twelve, end='2026-09-30', market=MARKET)
    shown = catalogue.laid(co, co.grid['ytd'], MARKET, None, True)
    assert cells['roic']['value'] == pytest.approx(shown['v']['roic'])
    assert cells['roic']['twelve'] == co.twelve['base'] and co.twelve['base']['kind'] == 'ttm'
    assert not cells['borrowings'].get('twelve') and not cells['profit_growth'].get('twelve')


def test_without_twelve_months_todays_figures_are_of_the_last_full_year_as_on_the_issuers_page():
    co = unfinished(ttm=False)
    cells, _ = cells_of(co.twelve, end='2026-09-30', market={**MARKET, 'issuer_shares': 1000.0})
    assert cells['roic']['say'] == 'twelve'
    assert cells['payout']['value'] == pytest.approx(3e6 / 60_000 * 100) and cells['payout']['twelve']['year'] == 2025
    assert issuer_model.peer_year(co, co.grid['ytd']) == co.grid['keys'].index('2025')


# --------------------------------------------------------- inside the comparison
def test_a_banks_share_is_of_the_day_after_its_report_and_doubted_where_the_two_differ(monkeypatch):
    from server.terminal import cbu
    co, _ = bank()
    asked, day = [], (date.fromisoformat(YEAR) + timedelta(days=1)).isoformat()
    main = {'source_url': 'https://cbu.uz/x', 'sector': {'assets_bn': 100.0, 'loans_bn': 50.0, 'deposits_bn': 40.0},
            'rows': [{'ticker': 'AAAA', 'assets_bn': 5.0, 'loans_bn': 3.0, 'deposits_bn': 1.0}, {'ticker': None, 'assets_bn': 60.0}]}
    monkeypatch.setattr(cbu, 'tables', lambda kinds, days: asked.append((list(kinds), list(days))) or {('main', day): main})
    beside = coefficients.beside({'AAAAP': {**co.twelve, 'issuer': 'AAAA'}}, {'AAAAP': ['AAAA', 'AAAAP']}, date.fromisoformat(YEAR), dict)
    assert asked == [(['main'], [day])]
    cells, has = cells_of(co.twelve, cells={'assets': {'value': 5e9}, 'npl': {'value': 1.0}}, **beside['AAAAP'])
    assert [cells[k]['value'] for k in ('assets_share', 'loans_share', 'deposits_share')] == pytest.approx([5, 6, 2.5])
    assert cells['assets_share']['as_of'] == day and cells['assets_share']['source']['url'] == 'https://cbu.uz/x' and 'say' not in cells['assets_share']
    assert cells['npl'] == {'value': 1.0} and not {'npl', 'bvps'} & set(has['keys']), 'the page has both rows already'
    cells, _ = cells_of(co.twelve, cells={'assets': {'value': 9e9}}, **beside['AAAAP'])
    assert cells['assets_share']['say'] == 'cbu_differs'


def compared(source, monkeypatch, tickers=('UZTL',), **asked):
    import dividends
    service, annual, _ = source
    co, _ = struck('industry', filed('uztl', 'F1', 'F2'), ticker='UZTL')
    annual['UZTL'] = {'2025': dict(total_assets=1.0, total_equity=1.0, total_liabilities=0.0, revenue=1.0, net_income=1.0)}
    calls = []
    market = lambda: calls.append(1) or {'UZTL': {**MARKET, 'share_classes': [{'ticker': 'UZTL', 'preferred': False, 'shares': 1e6}]}}
    monkeypatch.setattr(dividends, 'read_snapshot', lambda t: [])
    records = {'UZTL': {**co.twelve, 'issuer': 'UZTL'}}
    return service.compare(list(tickers), own=(records, {}), market_now=market, **{'period': '2025', **asked}), calls


def test_the_comparison_carries_them_for_the_statutory_report_alone(source, monkeypatch):  # noqa: F811
    data, calls = compared(source, monkeypatch, ('UZTL', 'HMKB'))
    uztl, hmkb = data['companies']
    assert uztl['coefficients']['family'] == 'enterprise' and calls == [1], 'the market is read once'
    assert uztl['metrics']['net_debt']['value'] > 0 and uztl['metrics']['payout']['say'] == 'no_dividend'
    assert hmkb['coefficients'] is None and 'net_debt' not in hmkb['metrics']
    for asked in ({'standard': 'IFRS'}, {'scope': 'consolidated'}):
        data, calls = compared(source, monkeypatch, **asked)
        assert data['companies'][0]['coefficients'] is None and not calls


def test_the_page_is_given_the_market_of_today(monkeypatch):
    from server.comparison import prepared
    from server.terminal import service as terminal
    asked = []
    monkeypatch.setattr(prepared, 'shown', lambda: None)
    monkeypatch.setattr(prepared.service, 'compare', lambda *a: asked.append(a))
    prepared.compared(['UZTL'], '2025', 'NSBU', 'separate')
    assert asked[0][-1] is terminal.market_context


def test_excel_has_the_rows_and_says_why_one_is_empty(source, monkeypatch):  # noqa: F811
    from openpyxl import load_workbook
    data, _ = compared(source, monkeypatch)
    book = load_workbook(BytesIO(routes.excel(data)))
    rows = {row[0]: row[1] for row in book['Comparison'].values}
    assert rows['net_debt'] == data['companies'][0]['metrics']['net_debt']['value'] and 'payout' in rows
    said = {row[1]: row[3] for row in book['Marks'].values}
    assert said['payout'] == 'no dividend decisions over the last 12 months'


def test_every_reason_has_words_for_the_file():
    import inspect
    import re
    text = inspect.getsource(catalogue)
    words = {w for w in re.findall(r"NoFigure\('(\w+)'\)", text)} | {w for w in re.findall(r"say\[\w+|'\w+'\] = '(\w+)'", text) if w}
    assert len(words) > 8
    for word in words | {'as_filed', 'shares_differ', 'period', 'today', 'cbu', 'no_debt', 'net_cash', 'over_50', 'cbu_differs', 'class_dividend', 'accumulated_loss', 'zero_due'}:
        assert coefficients.words(word) != word, word
    assert coefficients.words('line:F1:370') == 'the report has no line F1:370'
    assert coefficients.words('held:F1:370') == 'line F1:370 contradicts the rest of the report'


def test_a_new_row_raises_no_alert_on_a_saved_comparison():
    assert not set(NAME.values()) & set(updates.TRACKED)
