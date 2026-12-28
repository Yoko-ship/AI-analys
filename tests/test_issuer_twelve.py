"""The record of an issuer's twelve months (ТЗ §2-§5): which period, which balance, what is said."""
from datetime import date

import pytest

from server.catalog import issuer_twelve

TODAY = date(2026, 12, 26)


def raw(**kw):
    return {'end': '2026-09-30', 'annual': False, 'flows': {}, 'points': {}, 'refuted': [], **kw}


def row(equity_end, funding_end=159_716_360.0):
    """TGMQ's own row, thousands: last year's nine months were never filed."""
    return {'year': 2026, 'quarter': 3, 'net_income': -12_508_126.0,
            'balance': {'equity_end': equity_end, 'assets_end': 159_716_360.0, 'funding_end': funding_end},
            'annual': {'year': 2025, 'net_income': -5_886_619.0}}


def test_a_year_with_nothing_but_an_operating_profit_is_not_one_the_catalogue_draws():
    # Its amount beside the margin must not make a balance nobody read look refused.
    grid = {'keys': ['2024', '2025'], 'ytd': -1, 'n': 2, 'index': {'2024': 0, '2025': 1}}
    co = issuer_twelve.m.Issuer('AAA', 'industry', grid, {'F2010': [None, 150], 'F2030': [40, 60], 'F2100': [12, 18], 'F1480': [None, 110], 'F1400': [None, 220], 'F1770': [None, 110]})
    years = issuer_twelve.years_of(co)
    assert issuer_twelve._refused_ends(years, '2025-12-31', False) == []


@pytest.mark.parametrize('equity,funding,said', [
    (-27_053_601.0, 159_716_360.0, 'negative_equity'),
    (27_053_601.0, 159_716_360.0, 'no_data'),
    # The row's own balance is 25% apart: its equity proves nothing.
    (-27_053_601.0, 120_000_000.0, 'no_data'),
])
def test_negative_equity_is_said_when_the_last_full_year_stands(equity, funding, said):
    got = issuer_twelve.record('industry', raw(), row(equity, funding), {}, TODAY)
    assert got['base']['kind'] == 'last_year' and got['metrics']['roe']['status'] == said


def test_a_balance_the_columns_refuse_stays_a_report_error():
    """KVTS: the market's row has an equity, the statement columns do not close."""
    fin = {**row(27_053_601.0), 'prior': {'year': 2025, 'quarter': 3, 'net_income': 4.0}}
    got = issuer_twelve.record('industry', raw(flows={'F2270': 5.0, 'F2010': 183_947.49}), fin, {}, TODAY)
    assert got['base']['kind'] == 'ttm'
    assert got['metrics']['roe']['status'] == 'report_error' and got['metrics']['roe']['refuted'] == 'balance'
    assert got['metrics']['nm']['value'] == pytest.approx(-10, abs=0.01)


@pytest.mark.parametrize('before,said', [(-900.0, 'negative_average'), (900.0, 'ok')])
def test_a_negative_average_of_the_last_full_year_is_said_as_such(before, said):
    """UTGA 2023: equity is above zero at the year end, the average it is measured on is not."""
    years = {2024: {'eq': before}, 2025: {'eq': 100.0, 'roe': None if before < 0 else 3.0, 'roa': 1.0}}
    got = issuer_twelve.record('industry', raw(), row(27_053_601.0), years, TODAY)
    assert got['base'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    assert got['metrics']['roe']['status'] == said and got['metrics']['roa']['status'] == 'ok'


# EBITDA of the twelve months: operating profit of these months and the growth of accumulated depreciation over them.
WEAR = {'2025-09-30': 5.0, '2025-12-31': 6.0, '2026-09-30': 9.0}
PRIOR = {'year': 2026, 'quarter': 3, 'net_income': 9_000.0, 'prior': {'year': 2025, 'quarter': 3, 'net_income': 4_000.0},
         'annual': {'year': 2025, 'net_income': 8_000.0}}


def ebitda(kind='industry', fin=PRIOR, **kw):
    return issuer_twelve.record(kind, raw(**{'flows': {'F2100': 18.0, 'F2010': 130.0, 'F2270': 13.0}, 'wear': WEAR, **kw}), fin, {}, TODAY).get('ebitda')


def test_ebitda_covers_the_same_twelve_months_as_revenue():
    """UZTL: revenue ran to September 2026 and EBITDA beside it was of 2025."""
    got = ebitda()
    assert got['value'] == pytest.approx(22.0), '18 + (9 − 5): since last September, not since the new year'
    assert got['margin'] == pytest.approx(22 / 130 * 100)
    assert ebitda(flows={'F2100': 18.0, 'F2010': 0.0, 'F2270': 13.0}) == {'value': pytest.approx(22.0), 'margin': None}


@pytest.mark.parametrize('case', [
    {'wear': {k: v for k, v in WEAR.items() if k != '2025-09-30'}},
    {'wear': {k: v for k, v in WEAR.items() if k != '2026-09-30'}},
    {'wear': {**WEAR, '2026-09-30': 4.0}},  # assets written off
    {'held': {'2025': ['F2100']}},  # a check took the operating profit off
    {'flows': {'F2010': 130.0, 'F2270': 13.0}},
    {'fin': {**PRIOR, 'prior': None}, 'flows': {}},  # the last full year stands for the twelve months
    {'kind': 'bank', 'flows': {'NP': 13.0}},
])
def test_no_ebitda_without_every_part_of_it(case):
    assert ebitda(**case) is None


def test_a_record_of_inputs_read_before_depreciation_was_kept_has_no_ebitda():
    got = issuer_twelve.record('industry', raw(flows={'F2100': 18.0, 'F2010': 130.0, 'F2270': 13.0}), PRIOR, {}, TODAY)
    assert got['base']['kind'] == 'ttm' and got.get('ebitda') is None


def test_depreciation_is_read_at_the_quarter_ends_whose_balance_adds_up():
    keys = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30']
    cells = lambda values: {k: v if isinstance(v, dict) else {'value': v, 'quality': 'valid'} for k, v in zip(keys, values) if v is not None}
    line = lambda code, *values: {'id': code, 'cells': cells(values)}
    quarters = {'columns': [{'key': k, 'basis': 'asof'} for k in keys], 'rows': [
        line('F1:400', *[100_000] * 7), line('F1:480', *[60_000] * 7), line('F1:770', 40_000, 20_000, *[40_000] * 5),  # June 2025: 20% apart
        line('F1:011', 4_000, 4_500, 5_000, 6_000, None, 8_000, 9_000),
        line('F1:021', None, None, None, 500, 500, {'value': 700, 'quality': 'blocked', 'reason': 'SOURCE_ASSET_SUBTOTAL_MISMATCH'}, 1_000)]}
    full = {'columns': [{'key': 'asof:2026-09-30'}, {'key': '2025'}], 'rows': []}
    got = issuer_twelve.read('X', 'industry', full, lambda *a, **k: quarters)
    # No amortisation line counts as none; one a check refused is not «none» (June 2026), and no line 011 is no figure (March 2026).
    assert got['wear'] == {'2025-03-31': 4.0, '2025-09-30': 5.0, '2025-12-31': 6.5, '2026-09-30': 10.0}
    assert set(got['points']) == {'A', 'E'}, 'the averages read their own lines only'
