"""ТЗ «единый расчёт» §5, auditor §5: a balance the site refuses takes every
figure struck on it, on every page, and a figure of an old one is marked."""
from datetime import date

from server.metrics import coefficients, market

TODAY = date(2026, 12, 27)
BASE = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}


def record(refused, end='2026-09-30'):
    ok = {'value': 1.0, 'status': 'ok', 'marks': []}
    return {'kind': 'industry', 'end': end, 'base': BASE, 'old': False, 'old_balance': False, 'balance_refused': refused,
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
