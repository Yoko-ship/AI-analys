"""ТЗ «единый расчёт» §3, row 3: last year's period is missing or does not agree
with its year — the last full year stands for the twelve months."""
from datetime import date

import pytest

from server.catalog import issuer_twelve as twelve
from server.metrics import market
from unified import periods

TODAY = date(2026, 12, 27)
# PLST, nine months of 2026: the column of last year's period holds all of 2025.
YEAR, WHOLE = {'year': 2025, 'quarter': 0, 'revenue': 1686199.0, 'net_income': -3829433.0}, {'year': 2025, 'quarter': 3, 'revenue': 1686199.0, 'net_income': -3829433.0}
NINE = {'year': 2026, 'quarter': 3, 'revenue': 46172724.0, 'net_income': 14823489.0}


def test_a_column_holding_the_whole_year_is_no_earlier_period_even_with_nothing_filed_for_it():
    fin = periods.settle({**NINE, 'prior': WHOLE, 'annual': YEAR})
    assert fin['prior'] is None and fin['prior_refused'] == 'whole_year_in_column'


@pytest.mark.parametrize('prior', [
    {'revenue': 1686199.0, 'net_income': -2000000.0},   # all the income came by September, not all the costs
    {'revenue': 787000.0, 'net_income': -3829433.0},
    {'revenue': 0.0, 'net_income': 0.0}])
def test_one_equal_amount_is_not_the_whole_year(prior):
    assert periods.settle({**NINE, 'prior': {**WHOLE, **prior}, 'annual': YEAR})['prior']


def cell(year, earlier, value, role='COMPARATIVE'):
    part = lambda end, v, r='PRIMARY': {'period_end': end, 'value': str(v), 'role': r}
    return {'cells': {'ttm:2026-09-30': {'value': str(value), 'components': [part('2026-09-30', value), part('2025-12-31', year), part('2025-09-30', earlier, role)]}}}


def test_the_statement_columns_are_held_to_the_same_rule():
    rows = {'F2:010': cell(1686199, 1686199, 46172724), 'F2:270': cell(-3829433, -3829433, 14823489)}
    whole = lambda drawn: twelve._whole_year_as_earlier('industry', drawn, 'ttm:2026-09-30')
    assert whole(rows)
    assert not whole({**rows, 'F2:270': cell(-3829433, -833000, 10000000)})
    assert not whole({k: cell(*[c['value'] for c in (r['cells']['ttm:2026-09-30']['components'][i] for i in (1, 2, 0))], role='PRIMARY') for k, r in rows.items()})  # a report of its own


RAW = {'end': '2026-09-30', 'annual': False, 'flows': {}, 'refuted': [], 'points': {'E': {'2026-09-30': 23770.586}, 'A': {'2026-09-30': 46453.102}}}
YEARS = {2024: {'np': -1458.4, 'rev': 1281.0, 'roe': -60.0, 'eq': 2000.0}, 2025: {'np': -3829.433, 'rev': 1686.199, 'roe': -145.47, 'eq': 8641.828}, 2026: {'np': None}}


def test_the_last_full_year_held_stands_though_the_markets_row_knows_an_earlier_one():
    fin = {**NINE, 'annual': {**YEAR, 'year': 2024, 'net_income': 1458423.41}}
    rec = twelve.record('industry', RAW, fin, YEARS, TODAY)
    assert rec['base'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'} and rec['metrics']['roe']['value'] == -145.47 and not rec['old']
    pe = {'value': 179.09, 'status': 'ok', 'calculation_status': 'CALCULATED', 'base_period': '2024A', 'inputs': {'issuer_market_cap': 261183260000.0}}
    out = market.overlay({'pe': pe, 'ps': {**pe, 'value': 203.89}}, rec, periods.settle(fin), TODAY)
    assert out['pe']['mark'] == 'loss' and out['pe']['value'] is None and out['pe']['period'] == rec['base']
    assert round(out['ps']['value'], 2) == 154.89 and out['ps']['base_period'] == '2025A'


def test_no_full_year_is_still_no_period():
    assert twelve.record('industry', RAW, NINE, {2026: {'np': 1.0}, 2025: {'np': None}}, TODAY)['base'] is None
