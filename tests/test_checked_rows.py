"""One reading of a filing behind every table: the stored row takes the lines
the catalogue has checked before anything is divided by it."""
import pytest

from server.catalog import issuer_model
from server.comparison import twelve
from server.metrics import checked, coefficients

DAY = '2026-09-30'
# TNBN: the balance of September is split by currency; the profit of 2025 was read off the income line.
TNBN = {'kind': 'bank', 'end': DAY, 'checked': {
    DAY: {'total_assets': 22525366462.0, 'total_liabilities': 19798354289.0, 'total_equity': 2727012173.0, 'net_income': 34043865.0, 'cash': 700.0},
    '2025-12-31': {'total_assets': 21767899109.0, 'total_liabilities': 19675758850.0, 'total_equity': 2092140259.0, 'net_income': 24936908.0}},
    'years': {'2025': {'roe': {'value': 1.24, 'status': 'ok', 'marks': []}, 'roa': {'value': 0.13, 'status': 'ok', 'marks': []}, 'cir': {'value': None, 'status': 'no_data', 'marks': ['no_data']}}}}
HALF = {'total_assets': 9165004164.0, 'total_liabilities': 8899075879.0, 'total_equity': 265928285.0, 'net_income': 34043865.0, 'cash': 205.0, 'customer_funds': 9.0, 'loan_portfolio': None}


def test_a_column_of_a_split_balance_gives_way_to_the_checked_one():
    got = checked.settle(HALF, TNBN, DAY)
    assert (got['total_assets'], got['total_equity'], got['net_income']) == (22525366462.0, 2727012173.0, 34043865.0)
    assert (got['cash'], got['customer_funds'], got['loan_portfolio']) == (700.0, None, None), 'the lines beside it are of the same wrong column'


def test_a_year_takes_its_checked_profit_and_the_missing_balance():
    got = checked.series({'2025': {'net_income': 523054504.0, 'total_assets': None, 'total_liabilities': 19675758850.0, 'cash': 5.0}, '2019': {'net_income': 1.0}}, TNBN)
    assert (got['2025']['net_income'], got['2025']['total_assets'], got['2025']['cash']) == (24936908.0, 21767899109.0, 5.0)
    assert got['2019'] == {'net_income': 1.0}, 'a period the catalogue does not hold stays as stored'


def test_rounding_and_no_record_change_nothing():
    row = {**HALF, **TNBN['checked'][DAY], 'total_assets': 22525366462.4}
    assert checked.settle(row, TNBN, DAY) is row and checked.settle(HALF, None, DAY) is HALF and checked.settle(HALF, TNBN, '2024-12-31') is HALF


def test_the_market_row_and_its_debt_share():
    row = {'year': 2026, 'quarter': 3, 'net_income': 34043865.0, 'total_liabilities': 8899075879.0, 'cash': 205.0, 'balance': {'assets_end': 9165004164.0, 'equity_end': 265928285.0, 'assets_start': None},
           'annual': {'year': 2025, 'quarter': 0, 'net_income': 523054504.0, 'total_liabilities': 19675758850.0, 'balance': None}, 'prior': None}
    got = checked.market_row(row, TNBN)
    assert got['balance'] == {'assets_end': 22525366462.0, 'equity_end': 2727012173.0, 'assets_start': None}
    assert (got['total_liabilities'], got['annual']['net_income'], got['prior']) == (19798354289.0, 24936908.0, None) and 'total_assets' not in got
    calc = {'value': 97.098, 'period': '2026Q3', 'operands': {'total_liabilities': 8899075879.0, 'total_assets': 9165004164.0}}
    record = {**TNBN, 'metrics': {}, 'refused_ends': []}
    from datetime import date
    table = coefficients.ratios({'TNBN': {'debt_ratio': 97.098, 'calculations': {'debt_ratio': calc}}}, {'TNBN': record}, date(2026, 12, 27))
    assert table['TNBN']['debt_ratio'] == pytest.approx(87.89, abs=0.01) and table['TNBN']['calculations']['debt_ratio']['operands']['total_assets'] == 22525366462.0


def test_only_a_balance_that_adds_up_is_laid():
    lines = {'F1:400': [100.0, 100.0], 'F1:770': [60.0, 10.0], 'F1:480': [40.0, 40.0], 'F2:270': [7.0, 8.0], 'F2:010': [50.0, 60.0]}
    co = issuer_model.issuer('X', 'industry', ['2024', '2025'], {k: [v * 1e6 for v in row] for k, row in lines.items()})
    got = checked.lines_of(co, {'points': {'A': {'2025-06-30': 3.0}, 'E': {'2025-06-30': 2.0}}})
    assert got['2024-12-31']['total_equity'] == pytest.approx(40e6) and got['2024-12-31']['revenue'] == pytest.approx(50e6)
    assert 'total_assets' not in got['2025-12-31'] and got['2025-12-31']['net_income'] == pytest.approx(8e6)
    assert got['2025-06-30'] == {'total_assets': 3000.0, 'total_equity': 2000.0}


CELLS = {'roe': {'value': 77.0, 'unit': '%'}, 'roa': {'value': 3.0, 'unit': '%'}, 'cost_income': {'value': 14.0}, 'pe': {'value': 1136.9, 'base_period': '2025A'}, 'pb': {'value': 1.5}, 'ps': {'value': None}}


def test_a_full_year_has_the_catalogues_returns_and_the_rules_of_the_price():
    got = twelve.yearly(CELLS, TNBN, {'net_income': 5.0, 'total_equity': 9.0}, '2025-12-31')
    assert (got['roe']['value'], got['roa']['value'], got['cost_income']['mark']) == (1.24, 0.13, 'no_data')
    assert (got['pe']['mark'], got['pe']['twelve'], 'base_period' in got['pe']) == ('over_100', {'kind': 'year', 'year': 2025, 'end': '2025-12-31'}, False)
    assert 'base_period' not in twelve.yearly({'pe': {'value': None, 'status': 'stale_period', 'base_period': '2023A'}}, TNBN, {}, '2025-12-31')['pe']
    loss = twelve.yearly(CELLS, TNBN, {'net_income': -5.0, 'total_equity': -9.0}, '2025-12-31')
    assert (loss['pe']['mark'], loss['pb']['mark']) == ('loss', 'negative_equity')


def test_a_line_read_past_the_stored_row_is_settled_too():
    cells = {'total_liabilities': {'value': 8899075879e3, 'source': 'x'}, 'assets': {'value': None}, 'net_profit': {'value': 34043865e3}}
    got = twelve.settle(cells, TNBN, DAY)
    assert got['total_liabilities'] == {'value': 19798354289e3, 'source': 'x'} and got['net_profit'] is cells['net_profit'] and got['assets'] is cells['assets']


def test_the_latest_year_is_not_named_by_a_code_either():
    year = {'kind': 'year', 'year': 2025, 'end': '2025-12-31'}
    item = {'pe': {'value': 9.0, 'mark': 'ok', 'marks': [], 'period': year}}
    got = twelve.lay({'pe': {'value': 9.0, 'base_period': '2025A'}}, {'end': '2025-12-31', 'base': year, 'metrics': {}}, item, '2025-12-31')['pe']
    assert 'base_period' not in got and got['twelve'] == year
