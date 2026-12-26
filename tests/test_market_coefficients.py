"""ТЗ «единый расчёт» §3-4: the market's turnover and ROCE multiply no part of a year."""
from copy import deepcopy
from datetime import date

import pytest

from server.metrics import coefficients

TODAY = date(2026, 12, 26)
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
    return {'AAA': {'end': '2026-09-30', 'base': BASE, 'old': False, 'flows': {'rev': .7, 'op': .2}, 'average': {'A': 1.},
                    'metrics': {'at': {'value': .7, 'status': 'ok', 'marks': []}}, **kw}}


def test_the_twelve_months_stand_instead_of_a_scaled_part_of_the_year():
    row = coefficients.ratios(table(), record(), TODAY)['AAA']
    assert (row[T], row[R]) == (.7, pytest.approx(200 / 800))
    assert row['calculations'][T]['operands'] == {'revenue': 700, 'average_assets': 1000}
    assert row['calculations'][R]['twelve'] == BASE and '12' not in row['calculations'][R]['formula']
    assert not any(c.get('annualized') or 'last_year' in c for c in row['calculations'].values())


@pytest.mark.parametrize('records', [{}, record(base={'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}, flows={}, metrics={})])
def test_without_the_twelve_months_the_last_full_year_stands(records):
    row = coefficients.ratios(table(), records, TODAY)['AAA']
    assert (row[T], row[R]) == (.5, .1)
    assert row['calculations'][T]['twelve'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}


def test_with_no_full_year_either_there_is_no_figure():
    bare = table()
    del bare['AAA']['calculations'][T]['last_year']
    row = coefficients.ratios(bare, {}, TODAY)['AAA']
    assert row[T] is None and row['calculations'][T]['mark'] == 'no_data'


def test_an_old_report_is_marked_and_leaves_the_sorting():
    old = record(old=True, metrics={'at': {'value': .7, 'status': 'old_report', 'marks': ['old_report']}})
    row = coefficients.ratios(table(), old, TODAY)['AAA']
    assert row[T] is None and row[R] is None and row['calculations'][T]['value'] == .7 and row['calculations'][R]['marks'] == ['old_report']


def test_the_old_calculation_is_untouched():
    before = table()
    row = coefficients.ratios(before, None)['AAA']
    assert (row[T], row[R]) == (.8, .3) and 'last_year' not in row['calculations'][T]
    expected = deepcopy(before['AAA']['calculations'][T]); del expected['last_year']
    assert row['calculations'][T] == expected


def test_the_record_and_the_filing_calculations_meet_in_one_unit():
    """ROCE was a million times too small while both sides of this were believed to be sums."""
    from server.catalog import issuer_twelve
    assert coefficients.THOUSANDS * issuer_twelve.THOUSAND == 1


@pytest.mark.parametrize('today, marked', [(date(2027, 6, 30), False), (date(2027, 7, 1), True)])
def test_a_full_year_past_its_term_is_an_old_report_even_without_a_record(today, marked):
    """KSCM has no annual report since 2020 and no record: its 2020 turnover is not today's."""
    row = coefficients.ratios(table(), {}, today)['AAA']
    assert ('old_report' in row['calculations'][T]['marks'], row[T] is None) == (marked, marked)
    assert row['calculations'][T]['value'] == .5


def test_no_cell_is_left_without_a_reason():
    """A bank has no current part of a balance and no turnover (ТЗ §4); an enterprise's absent line is said."""
    bank, plain = coefficients.ratios({}, record(kind='bank'), TODAY)['AAA'], coefficients.ratios({}, record(kind='industry'), TODAY)['AAA']
    assert T not in bank and all(bank['calculations'][f]['reason_code'] == 'BANK' for f in coefficients.NOT_FOR_BANKS)
    assert set(plain['calculations']) == set(coefficients.FIELDS) and all(c['mark'] == 'no_data' for c in plain['calculations'].values())


def test_a_lender_on_the_company_form_loses_only_its_turnover():
    # IQMK is a bank by its trade and files current assets like a company: 848.88 is counted, not withheld.
    filed = table()
    filed['AAA']['current_ratio'] = 848.88
    filed['AAA']['calculations']['current_ratio'] = calc(848.88, '2026Q3', False, {'current_assets': 84888, 'current_liabilities': 100}, 'current_assets / current_liabilities')
    got = coefficients.ratios(filed, record(kind='bank'), TODAY)['AAA']
    assert got['current_ratio'] == 848.88 and got[R] is not None
    assert T not in got and got['calculations'][T]['reason_code'] == 'BANK'
