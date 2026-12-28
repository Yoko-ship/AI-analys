"""ТЗ «единый расчёт» §5, auditor §5: a balance the site refuses takes every
figure struck on it, on every page, and a figure of an old one is marked."""
from datetime import date

import pytest

from server.metrics import coefficients, market

TODAY = date(2026, 12, 27)
BASE = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}


def record(refused, end='2026-09-30', refused_ends=None):
    ok = {'value': 1.0, 'status': 'ok', 'marks': []}
    return {'kind': 'industry', 'end': end, 'base': BASE, 'old': False, 'old_balance': False, 'balance_refused': refused,
            'refused_ends': [end] if refused else refused_ends or [],
            'flows': {'op': 50.0, 'rev': 100.0, 'np': 5.0}, 'average': {'A': 100.0}, 'metrics': {'at': ok, 'roe': ok, 'roa': ok, 'nm': ok}}


def calc(value, period, formula='current_assets / current_liabilities', **kw):
    return {'value': value, 'period': period, 'formula': formula, 'operands': {'current_assets': 1.0}, 'annualized': False, **kw}


def row(period='2026Q3'):
    roce = calc(0.29, period, 'operating_income * 12 / months / (total_assets - current_liabilities)', annualized=True)
    roce['operands'] = {'operating_income': 1.0, 'total_assets': 300000.0, 'current_liabilities': 100000.0}
    return {'current_ratio': 1.23, 'debt_ratio': 48.7, 'return_to_capital_employed': 0.29,
            'calculations': {'current_ratio': calc(1.23, period), 'debt_ratio': calc(48.7, period), 'return_to_capital_employed': roce}}


def of(refused, period='2026Q3', **kw):
    return coefficients.ratios({'KVTS': row(period)}, {'KVTS': record(refused, **kw)}, TODAY)['KVTS']


def test_a_refused_balance_withholds_liquidity_debt_and_roce():
    got = of(True)
    for field in ('current_ratio', 'debt_ratio', 'return_to_capital_employed'):
        assert got[field] is None, field
        assert (got['calculations'][field]['mark'], got['calculations'][field]['refuted'], got['calculations'][field]['value']) == ('report_error', 'balance', None)


def test_a_sound_balance_and_an_earlier_one_stay():
    assert of(False)['current_ratio'] == 1.23 and 'mark' not in of(False)['calculations']['current_ratio']
    # Liquidity of the half-year is of another day's balance than the refused one.
    assert of(True, period='2026Q2')['current_ratio'] == 1.23


def test_an_old_balance_keeps_its_figure_under_a_mark_and_out_of_the_ranking():
    got = of(False, period='2025Q1', end='2025-03-31')
    assert got['current_ratio'] is None
    assert (got['calculations']['current_ratio']['value'], got['calculations']['current_ratio']['mark']) == (1.23, 'old_report')


def test_the_old_calculation_is_left_alone():
    assert coefficients.ratios({'KVTS': row()}, None, TODAY)['KVTS']['calculations']['current_ratio'] == calc(1.23, '2026Q3')


def test_price_to_book_goes_with_its_balance_and_names_the_cause():
    got = market.overlay({'pb': {'value': 1.17}, 'pe': {'value': 6.9}}, record(True), None, TODAY)
    assert (got['pb']['value'], got['pb']['mark'], got['pb']['refuted']) == (None, 'report_error', 'balance')
    assert got['pe']['value'] == 6.9 and got['balance_refused'] is True
    assert market.withheld({'value': None}, True)['refuted'] == 'balance' and 'refuted' not in market.withheld({'value': None})


def test_the_screener_names_the_same_cause_as_the_market():
    from server.metrics import screener
    item = {'pb': {'value': None, 'mark': 'report_error', 'marks': ['report_error'], 'refuted': 'balance'}}
    got = screener.row_of({'ticker': 'KVTS', 'pb': 1.17}, item, record(True))
    assert got['pb'] is None and got['marks']['pb'] == {'value': None, 'status': 'report_error', 'refuted': 'balance'}
    assert got['unified']['balance_refused'] is True


def test_the_record_names_every_refused_day_and_not_a_year_without_figures():
    from server.catalog.issuer_twelve import _refused_ends
    years = {2023: {'eq': None, 'np': None}, 2024: {'eq': 5.0, 'np': 1.0}, 2025: {'eq': None, 'np': 1.0}}
    assert _refused_ends(years, '2026-09-30', False) == ['2025-12-31']
    assert _refused_ends(years, '2026-09-30', True) == ['2025-12-31', '2026-09-30']
    # The latest balance is judged by the record itself, with the market's own row at hand.
    assert _refused_ends(years, '2025-12-31', False) == []


def test_equity_share_and_book_value_go_without_an_auditor_block():
    row = {k: {'value': None, 'computed': 41.4, 'display_value': 41.4, 'status': 'unverified', 'calculation_status': 'DATA_CONFLICT'} for k in ('equity_assets', 'bvps')}
    got = market.overlay(row, record(True), None, TODAY)
    for name in row:
        assert (got[name]['display_value'], got[name]['mark'], got[name]['refuted'], got[name]['period']['end']) == (None, 'report_error', 'balance', '2026-09-30')
        assert 'computed' not in got[name]
    old = {**record(False), 'old': True, 'old_balance': True}
    got = market.overlay({'equity_assets': {'value': 24.2, 'status': 'ok', 'calculation_status': 'CALCULATED'}}, old, None, TODAY)['equity_assets']
    assert (got['value'], got['mark']) == (24.2, 'old_report')


def test_the_screeners_year_ratios_ask_about_their_own_year():
    from server.metrics import screener
    row = {'ticker': 'ORGS', 'period': '2025', 'de': 0.79, 'equity_to_assets': 55.9, 'loans_to_deposits': None}
    got = screener.row_of(row, None, record(False, refused_ends=['2025-12-31']), today=TODAY)
    assert got['de'] is None and got['marks']['de'] == {'value': None, 'status': 'report_error', 'refuted': 'balance'}
    assert 'loans_to_deposits' not in got['marks']
    # The latest balance is refused, the year's is sound: the year's figure stays.
    assert screener.row_of(row, None, record(True), today=TODAY)['de'] == 0.79


def test_a_comparison_withholds_the_whole_balance_and_keeps_the_flows():
    from server.comparison import twelve
    cells = {k: {'value': 1.23, 'status': 'derived', 'unit': 'x'} for k in ('assets', 'cash', 'current_ratio', 'debt_to_equity', 'revenue', 'net_margin', 'cbu_loans', 'price')}
    cells['loan_book'] = {'value': None, 'status': 'not_applicable'}
    got = twelve.refuse(cells, record(True), '2026-09-30')
    for key in ('assets', 'cash', 'current_ratio', 'debt_to_equity'):
        assert (got[key]['value'], got[key]['mark'], got[key]['refuted']) == (None, 'report_error', 'balance'), key
    for key in ('revenue', 'net_margin', 'cbu_loans', 'price', 'loan_book'):
        assert got[key] == cells[key], key
    assert twelve.refuse(cells, record(True), '2026-06-30') is cells and twelve.refuse(cells, None, '2026-09-30') is cells


def test_a_full_year_long_past_is_marked_too():
    row = {'calculations': {'total_asset_turnover': calc(0.03, '2023', 'revenue / total_assets')}, 'total_asset_turnover': 0.03}
    held = {**record(False), 'metrics': {}}
    got = coefficients.ratios({'UZNGP': row}, {'UZNGP': held}, TODAY)['UZNGP']
    assert got['total_asset_turnover'] is None and got['calculations']['total_asset_turnover']['mark'] == 'old_report'

def test_a_quarter_is_refused_whatever_its_year_and_a_drawn_year_is_judged_by_its_own_column():
    from server.catalog.issuer_twelve import _refused_ends
    years = {2024: {'eq': 5.0}, 2025: {'eq': None, 'np': 1.0}}
    # 2018 is not drawn by the catalogue, so the quarter columns answer for it; 2024 is, and stands.
    assert _refused_ends(years, '2026-09-30', False, ['2018-12-31', '2024-12-31', '2026-03-31', '2026-09-30']) == ['2018-12-31', '2025-12-31', '2026-03-31']


def test_the_quarter_columns_name_a_balance_that_does_not_add_up():
    from server.catalog import issuer_model as m
    from server.catalog.issuer_twelve import _refused_quarters

    def issuer(kind, keys, lines):
        grid = {'keys': keys, 'ytd': -1, 'months': 12, 'ytdDate': None, 'n': len(keys), 'index': {f'asof:{k}': i for i, k in enumerate(keys)}}
        co = m.Issuer('X', kind, grid, {})
        co.d = lines
        return co
    keys = ['2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30']
    # Sound, off by 20%, no balance filed at all, off by the rounding of a filing.
    got = _refused_quarters(issuer('industry', keys, {'F1130': [40, 40, None, 40], 'F1400': [100, 100, None, 1000], 'F1480': [60, 60, None, 600], 'F1770': [40, 20, None, 399]}))
    assert got == ['2025-12-31']
    # A blank total beside sides that were filed is a gap, not a contradiction.
    assert _refused_quarters(issuer('industry', keys, {'F1130': [None] * 4, 'F1400': [None] * 4, 'F1480': [60] * 4, 'F1770': [40] * 4})) == []
    # The statement layer blanks a total it refuted: a refused day, unlike one with no balance filed.
    blank = {line: [None] * 4 for line in ('F1130', 'F1400', 'F1480', 'F1770')}
    assert _refused_quarters(issuer('industry', keys, blank)) == []
    assert _refused_quarters(issuer('industry', keys, blank), {'2026-03-31'}) == ['2026-03-31']
    # A bank below zero has filed so; that is no error of the form.
    assert _refused_quarters(issuer('bank', keys, {'A': [100, 100, None, 100], 'L': [120, 90, None, 80], 'E': [-20, 20, None, 20]})) == ['2025-12-31']


def test_stored_totals_refute_a_period_against_each_other_or_the_filings_own_total():
    from server.metrics.refused import of_series
    ok = {'total_assets': 100.0, 'total_equity': 60.0, 'total_liabilities': 40.0}
    rows = {'2025': ok, '2025Q3': {**ok, 'total_liabilities': 20.0}, '2021': {'total_assets': 13860.0, 'total_equity': None, 'stated_funding': 138.0},
            '2024Q1': {**ok, 'total_assets': 100.05}, '2024Q2': {**ok, 'stated_funding': 102.0}, '2024Q3': {**ok, 'total_liabilities': 40.7}, '2023': {**ok, 'stated_funding': 0}, '2022': {'total_assets': None, 'total_equity': 5.0, 'total_liabilities': 1.0}}
    assert of_series(rows) == ['2021-12-31', '2024-06-30', '2025-09-30']


@pytest.mark.parametrize('assets,equity,liabilities,refused', [
    (518.0, 266.0, 252.0, False), (9589.0, 1112.0, 8477.0, False),  # KVTS, UZAL: nine months of 2026
    (6.09, 4.45, 1.65, False), (72.7, 30.1, 42.1, False),           # ORGS 0.2%, NGQS 0.7%
    (14621.0, 266.0, 13323.0, True),                                # OCBK 7.1%
])
def test_stored_totals_are_held_to_the_one_percent_of_every_page(assets, equity, liabilities, refused):
    from server.metrics.refused import of_series
    rows = {'2026Q3': {'total_assets': assets, 'total_equity': equity, 'total_liabilities': liabilities, 'stated_funding': 0}}
    assert of_series(rows) == (['2026-09-30'] if refused else [])


def test_a_chosen_year_loses_only_the_figures_of_a_refused_balance():
    from server.metrics import screener
    own = {'roe': 10.5, 'roa': 4.0, 'pb': 0.9, 'de': 1.2, 'pe': 7.0, 'net_profit': 5, 'nim': None}
    table = {'rows': [{'ticker': 'ORGS', 'period': '2025', **own}, {'ticker': 'AP', 'tickers': ['A', 'AP'], 'period': '2025', **own}, {'ticker': 'ORGS', 'period': '2024', **own}, {'ticker': 'NEW', 'period': '2025', **own}]}
    records = {'ORGS': record(False, refused_ends=['2025-12-31']), 'A': record(False)}
    bad, *rest = screener.of_year(table, records)['rows']
    assert [bad[k] for k in ('roe', 'roa', 'pb', 'de')] == [None] * 4 and (bad['pe'], bad['net_profit']) == (7.0, 5)
    assert set(bad['marks']) == {'roe', 'roa', 'pb', 'de'} and bad['marks']['roe']['refuted'] == 'balance'
    assert rest == table['rows'][1:]


def test_only_a_refuted_total_marks_a_quarter_and_not_an_unfilled_one():
    from server.catalog.issuer_twelve import _quarters
    keys = ['2025-09-30', '2025-12-31', '2026-03-31']
    cell = lambda reason: {'value': 1, 'quality': 'blocked', 'reason': reason}
    table = {'columns': [{'key': k, 'basis': 'asof'} for k in keys], 'rows': [
        {'id': 'F1:400', 'cells': dict(zip(keys, (cell('SOURCE_BALANCE_MISMATCH'), cell('PERIOD_COVERAGE_MISSING'), {'value': 5, 'quality': 'valid'})))},
        {'id': 'F1:780', 'cells': {keys[2]: cell('SOURCE_PASSIVE_TOTAL_MISMATCH')}}]}
    _, blocked = _quarters('X', 'industry', 'industry', lambda *a, **k: table)
    assert blocked == {'2025-09-30'}


def test_an_insurers_own_total_line_is_judged_too():
    from server.catalog import issuer_twelve as it
    row = {'id': 'INSURANCE_BS:490', 'cells': {'2025-09-30': {'quality': 'blocked', 'reason': 'SOURCE_INSURANCE_BALANCE_MISMATCH'}}}
    assert it._blocked_ends('insurance', {'rows': [row]}, it.REFUTED_BALANCE) == {'2025-09-30'}


def test_filings_that_disagree_are_not_called_a_balance_that_does_not_add_up():
    from server.catalog import issuer_twelve as it
    years = {2022: {'eq': None, 'np': 1.0}, 2023: {'eq': None, 'np': 1.0}}
    table = {'rows': [{'id': 'F1:400', 'cells': {'2022': {'quality': 'blocked', 'reason': 'CONFLICTING_SOURCE_VALUES'},
                                                 '2023': {'quality': 'blocked', 'reason': 'SOURCE_ASSET_SUBTOTAL_MISMATCH'}}}]}
    unsettled = it._blocked_ends('industry', table, it.UNSETTLED_BALANCE)
    assert unsettled == {'2022-12-31'}
    assert it._refused_ends(years, '2026-09-30', False, (), unsettled) == ['2023-12-31']


def test_the_annual_balance_answers_for_the_year_end_before_a_fourth_quarter():
    from server.metrics.refused import of_series
    ok, mixed = {'total_assets': 100.0, 'total_equity': 60.0, 'total_liabilities': 40.0}, {'total_assets': 100.0, 'total_equity': 60.0, 'total_liabilities': 30.0}
    assert of_series({'2016': ok, '2016Q4': mixed}) == []
    assert of_series({'2016': {'total_assets': None}, '2016Q4': mixed}) == ['2016-12-31'] == of_series({'2016Q4': mixed})
    assert of_series({'2016': mixed, '2016Q4': ok}) == ['2016-12-31']


def test_the_comparison_keeps_a_return_of_other_months_than_the_refused_balance():
    from server.comparison import twelve
    of = lambda end: {'value': 30.0, 'mark': 'ok', 'twelve': {'kind': 'last_year', 'year': int(end[:4]), 'end': end}}
    cells = {'roe': of('2025-12-31'), 'roa': of('2026-09-30'), 'assets': {'value': 5}}
    got = twelve.refuse(cells, record(True), '2026-09-30')
    assert got['roe']['value'] == 30.0 and got['roa']['value'] is None and got['assets']['value'] is None
