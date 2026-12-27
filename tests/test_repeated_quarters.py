"""«Кварталы»: last year's column of a later report that repeats another period."""
from server.catalog import issuer_quarters as quarters


def table(revenue, profit):
    cell = lambda v: {'value': str(v[0]), 'role': v[1]}
    return {'template': 'industry', 'columns': [], 'rows': [{'id': i, 'cells': {k: cell(v) for k, v in line.items()}} for i, line in (('F2:010', revenue), ('F2:270', profit))]}


def withdrawn(interim, annual=None):
    empty = table({}, {})
    split = lambda points: table({k: (v[0], v[2]) for k, v in points.items()}, {k: (v[1], v[2]) for k, v in points.items()})
    return quarters.withdrawn_quarters('industry', empty, split(interim), split(annual or {}))


def test_a_whole_year_printed_as_its_six_and_nine_months_gives_no_quarter():
    # PLST: both reports of 2026 name all of 2025.
    year = (1686199, -3829433)
    assert withdrawn({'2025-06-30': (*year, 'COMPARATIVE'), '2025-09-30': (*year, 'COMPARATIVE')}, {'2025': (*year, 'PRIMARY')}) == ['2025-06-30', '2025-09-30', '2025-12-31']


def test_two_columns_that_repeat_one_another_give_none_without_the_annual():
    half = (16238868.33, 833000, 'COMPARATIVE')  # BNGP
    assert '2025-09-30' in withdrawn({'2025-06-30': half, '2025-09-30': half})


def test_reports_of_the_periods_themselves_may_stand_still():
    still = (500, 40, 'PRIMARY')
    assert withdrawn({'2025-06-30': still, '2025-09-30': still}, {'2025': still}) == []


def test_revenue_alone_or_an_empty_company_is_no_repeat():
    assert withdrawn({'2025-09-30': (500, 40, 'COMPARATIVE')}, {'2025': (500, 25, 'PRIMARY')}) == []
    assert withdrawn({'2025-06-30': (0, 0, 'COMPARATIVE'), '2025-09-30': (0, 0, 'COMPARATIVE')}) == []
