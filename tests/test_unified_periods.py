"""Which twelve months an indicator covers (ТЗ «единый расчёт» §3)."""
from datetime import date

import fundamentals
from unified import periods

ANNUAL = {'year': 2025, 'quarter': 0, 'revenue': 1000.0, 'net_income': 200.0}


def interim(**kw):
    return {'year': 2026, 'quarter': 3, 'period_months': 9, 'revenue': 900.0, 'net_income': 150.0, 'annual': dict(ANNUAL),
            'prior': {'year': 2025, 'quarter': 3, 'revenue': 700.0, 'net_income': 120.0}, **kw}


def twelve(fin):
    fin = periods.settle(fin)
    flows = fundamentals.twelve_month_flows(fin, ('net_income',))
    return flows['values']['net_income'], periods.base_of(fin, flows['methods']['net_income'])


def test_year_plus_this_part_less_last_years():
    value, base = twelve(interim())
    assert value == 200 + 150 - 120
    assert base == {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}


def test_an_annual_report_is_its_year():
    value, base = twelve({**ANNUAL})
    assert value == 200 and base == {'kind': 'year', 'year': 2025, 'end': '2025-12-31'}


def test_without_the_earlier_period_the_last_full_year_stands():
    value, base = twelve(interim(prior=None))
    assert value == 200 and base == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}


def test_part_of_a_year_is_never_multiplied():
    value, base = twelve(interim(prior=None, annual=None))
    assert value is None and base is None
    # The last full year is used even when it is not the year before.
    value, base = twelve(interim(annual={**ANNUAL, 'year': 2023}))
    assert value == 200 and base['year'] == 2023


def test_the_old_rule_still_multiplies_while_the_switch_is_back():
    flows = fundamentals.twelve_month_flows(interim(prior=None, annual=None), ('net_income',))
    assert flows['values']['net_income'] == 200 and flows['estimate']


def test_a_part_larger_than_its_year_contradicts_it():
    # MCBA: 3 876 bn of interest in nine months of 2025 against 3 565 in the year.
    fin = periods.settle(interim(prior={'year': 2025, 'quarter': 3, 'revenue': 1087.0, 'net_income': 190.0}))
    assert fin['prior'] is None and fin['prior_refused'] == 'exceeds_its_year'
    # Equal within rounding is a year with nothing in its last quarter.
    assert periods.settle(interim(prior={'year': 2025, 'quarter': 3, 'revenue': 1000.5, 'net_income': 190.0}))['prior']


def test_the_whole_year_printed_as_the_earlier_period_gives_way_to_its_own_report():
    filed = {'year': 2025, 'quarter': 3, 'revenue': 787.0, 'net_income': -833.0}
    annual = {'year': 2025, 'quarter': 0, 'revenue': 1686.0, 'net_income': -3829.0}
    fin = periods.settle(interim(annual=annual, prior={'year': 2025, 'quarter': 3, 'revenue': 1686.0, 'net_income': -3829.0}, prior_filed=filed))
    assert fin['prior'] == filed and fin['prior_replaced'] == 'whole_year_in_column'


def test_a_nought_gives_way_to_a_filed_figure_and_a_restatement_does_not():
    filed = {'year': 2025, 'quarter': 3, 'revenue': 163.0, 'net_income': -5.0}
    assert periods.settle(interim(prior={'year': 2025, 'quarter': 3, 'revenue': 0.0, 'net_income': -5.0}, prior_filed=filed))['prior'] == filed
    restated = {'year': 2025, 'quarter': 3, 'revenue': 640.0, 'net_income': 110.0}
    assert periods.settle(interim(prior=restated, prior_filed={**filed, 'revenue': 700.0}))['prior'] == restated


def test_when_a_report_is_old():
    today = date(2026, 12, 26)
    assert periods.is_old(date(2025, 9, 30), today)       # UZMT, MXUS
    assert periods.is_old(date(2025, 6, 30), today)       # YGSY
    assert periods.is_old(date(2025, 3, 31), today)       # UTGA
    assert not periods.is_old(date(2025, 12, 31), date(2027, 1, 1))  # UZMK, UZNF
    assert not periods.is_old(date(2025, 12, 31), date(2027, 6, 30))
    assert periods.is_old(date(2025, 12, 31), date(2027, 7, 1))
    assert not periods.is_old(date(2025, 12, 31) .replace(year=2026, month=9, day=30), date(2027, 9, 30))


def test_five_quarter_ends():
    assert periods.quarter_ends(date(2026, 9, 30), 5) == [date(2025, 9, 30), date(2025, 12, 31), date(2026, 3, 31), date(2026, 6, 30), date(2026, 9, 30)]


def test_a_figure_of_an_old_year_beside_a_newer_report_is_not_an_old_report():
    from unified import status
    today, base = date(2026, 12, 28), {'kind': 'last_year', 'year': 2020, 'end': '2020-12-31'}
    assert periods.old(base, date(2026, 9, 30), today) == 'year' and periods.old(base, date(2020, 12, 31), today) is True
    assert periods.old({'kind': 'ttm', 'end': '2026-09-30'}, date(2026, 9, 30), today) is False
    marked = status.judge('roe', 12.0, old='year')
    assert (marked['value'], marked['status'], status.counted(marked)) == (12.0, 'old_year', False)
