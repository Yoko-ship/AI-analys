"""ТЗ «единый расчёт» §3-4: the market's turnover and ROCE multiply no part of a year."""
from copy import deepcopy

import pytest

from server.metrics import coefficients

BASE = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}
T, R = 'total_asset_turnover', 'return_to_capital_employed'


def calc(value, period, annualized, operands, formula, **kw):
    return {'value': value, 'period': period, 'annualized': annualized, 'operands': operands, 'formula': formula + (' * 12 / 9' if annualized else ''), 'balance_basis': 'closing', **kw}


def table():
    year = calc(.5, '2025', False, {'revenue': 500, 'total_assets': 1000}, 'revenue / total_assets')
    roce = 'operating_income / (total_assets - current_liabilities)'
    return {'AAA': {T: .8, R: .3, 'roe': 9, 'calculations': {
        T: calc(.8, '2026Q3', True, {'revenue': 600, 'total_assets': 1000}, 'revenue / total_assets', last_year=year),
        R: calc(.3, '2026Q3', True, {'operating_income': 180, 'total_assets': 1000, 'current_liabilities': 200}, roce,
                last_year=calc(.1, '2025', False, {'operating_income': 80, 'total_assets': 900, 'current_liabilities': 100}, roce))}}}


def record(**kw):
    return {'AAA': {'end': '2026-09-30', 'base': BASE, 'old': False, 'flows': {'rev': 700_000, 'op': 200_000}, 'average': {'A': 1_000_000},
                    'metrics': {'at': {'value': .7, 'status': 'ok', 'marks': []}}, **kw}}


def test_the_twelve_months_stand_instead_of_a_scaled_part_of_the_year():
    row = coefficients.ratios(table(), record())['AAA']
    assert (row[T], row[R]) == (.7, pytest.approx(200 / 800))
    assert row['calculations'][T]['operands'] == {'revenue': 700, 'average_assets': 1000}
    assert row['calculations'][R]['twelve'] == BASE and '12' not in row['calculations'][R]['formula']
    assert not any(c['annualized'] or 'last_year' in c for c in row['calculations'].values())


@pytest.mark.parametrize('records', [{}, record(base={'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}, flows={}, metrics={})])
def test_without_the_twelve_months_the_last_full_year_stands(records):
    row = coefficients.ratios(table(), records)['AAA']
    assert (row[T], row[R]) == (.5, .1)
    assert row['calculations'][T]['twelve'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}


def test_with_no_full_year_either_there_is_no_figure():
    bare = table()
    del bare['AAA']['calculations'][T]['last_year']
    row = coefficients.ratios(bare, {})['AAA']
    assert row[T] is None and row['calculations'][T]['mark'] == 'no_data'


def test_an_old_report_is_marked_and_leaves_the_sorting():
    old = record(old=True, metrics={'at': {'value': .7, 'status': 'old_report', 'marks': ['old_report']}})
    row = coefficients.ratios(table(), old)['AAA']
    assert row[T] is None and row[R] is None and row['calculations'][T]['value'] == .7 and row['calculations'][R]['marks'] == ['old_report']


def test_the_old_calculation_is_untouched():
    before = table()
    row = coefficients.ratios(before, None)['AAA']
    assert (row[T], row[R]) == (.8, .3) and 'last_year' not in row['calculations'][T]
    expected = deepcopy(before['AAA']['calculations'][T]); del expected['last_year']
    assert row['calculations'][T] == expected
