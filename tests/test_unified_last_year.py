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
    whole = lambda drawn: twelve._not_last_years_months('industry', drawn, 'ttm:2026-09-30')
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


def test_a_multiple_is_struck_on_the_records_profit_even_for_the_same_year():
    """IPTB 2025: the market's row held the bank's income before expenses
    (2 358 bn) as its profit, the record 400 bn; MCBA read «Убыток» beside a ROE above zero."""
    base = {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    rec = {'end': '2026-09-30', 'base': base, 'old': False, 'old_balance': False, 'flows': {}, 'year_flows': {'NP': 399925.532}, 'metrics': {}}
    fin = {'year': 2026, 'quarter': 3, 'net_income': 2072293767.0, 'prior': None}
    row = lambda used, value, status='ok': {'pe': {'value': value, 'status': status, 'calculation_status': 'CALCULATED' if value else 'NOT_MEANINGFUL', 'base_period': '2025A',
                                                   'inputs': {'issuer_market_cap': 36388513000000.0, 'ttm_net_income': used}}}
    fin['annual'] = {'year': 2025, 'quarter': 0, 'net_income': 2358224935.0}
    pe = market.overlay(row(2358224935000.0, 15.43), rec, fin, TODAY)['pe']
    assert round(pe['value'], 2) == 90.99 and pe['mark'] == 'ok' and pe['period'] == base and pe['inputs']['ttm_net_income'] == pytest.approx(399925532000)
    assert market.overlay(row(-690064751000.0, None, 'loss_making'), rec, fin, TODAY)['pe']['mark'] == 'ok'
    same = row(399925532000.0, 90.99)
    assert market.overlay(same, rec, fin, TODAY)['pe']['value'] == 90.99  # the same profit: the row's own figure stays


def test_a_full_year_whose_profit_a_check_took_off_is_an_error_not_a_missing_line():
    # UZMK 2025: line 270 was filed and refused; the company page said the report has no such line.
    years = {2025: {'np': None, 'rev': 6095.2, 'nm': None, 'gm': 17.7, 'roe': None, 'eq': 6059.8}}
    fin = {**NINE, 'annual': {**YEAR, 'year': 2025}}
    got = twelve.record('industry', {**RAW, 'held': {'2025': ['F2270']}}, fin, years, TODAY)['metrics']
    assert (got['roe']['status'], got['nm']['status'], got['nm']['refuted']) == ('report_error', 'report_error', 'line')
    assert got['gm']['status'] == 'ok' and got['ic']['status'] == 'no_data', 'a figure that does not read the line keeps its own verdict'
    assert twelve.record('industry', RAW, fin, years, TODAY)['metrics']['nm']['status'] == 'no_data'


def test_the_statement_columns_name_the_lines_a_check_took_off_in_each_year():
    col = lambda *keys: [{'key': k} for k in keys]
    cells = {'2024': {'value': '5', 'quality': 'ok'}, '2025': {'value': '284061318', 'quality': 'blocked', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}}
    table = {'columns': col('2024', '2025', 'asof:2026-09-30'), 'rows': [{'id': 'F2:270', 'cells': cells}]}
    assert twelve.held_lines('industry', table) == {'2025': ['F2270']}


def test_price_to_book_stands_on_the_records_newer_balance():
    """UTGA: the market's row is of 2023 and has no equity, the balance of March 2025 has."""
    pb = {'value': None, 'status': 'no_financials', 'calculation_status': 'NO_DATA', 'limitation_reason': 'no_financials', 'financial_period': '2023A',
          'inputs': {'issuer_market_cap': 386085215713663.0, 'ending_equity': None}}
    fin = {'year': 2023, 'quarter': 0, 'period_months': 12, 'net_income': 7790443680.0}
    rec = {'end': '2025-03-31', 'base': None, 'old': True, 'old_balance': True, 'flows': {}, 'year_flows': {}, 'metrics': {}, 'equity': 8834000.0, 'balance_refused': False}
    got = market.overlay({'pb': pb}, rec, fin, TODAY)['pb']
    assert round(got['value'], 2) == 43.7 and got['mark'] == 'old_report' and got['period'] == {'kind': 'date', 'end': '2025-03-31'}
    assert got['balance_source'] == 'record' and got['status'] == 'out_of_range' and 'limitation_reason' not in got
    assert market.overlay({'pb': pb}, {**rec, 'equity': 386085215.0}, fin, TODAY)['pb']['status'] == 'ok'
    assert market.overlay({'pb': pb}, {**rec, 'equity': -5.0}, fin, TODAY)['pb']['mark'] == 'negative_equity'
    assert market.overlay({'pb': pb}, {**rec, 'equity': None}, fin, TODAY)['pb']['mark'] == 'no_data'
    unpriced = {**pb, 'calculation_status': 'STALE_PRICE', 'inputs': {'issuer_market_cap': None}}
    assert market.overlay({'pb': unpriced}, rec, fin, TODAY)['pb']['mark'] == 'no_price'
    # A figure the row has is never replaced, though the record knows another balance.
    assert market.overlay({'pb': {**pb, 'value': 40.0, 'status': 'ok', 'calculation_status': 'CALCULATED'}}, rec, fin, TODAY)['pb']['value'] == 40.0


def test_a_record_of_a_full_year_carries_its_latest_equity():
    assert twelve.record('industry', RAW, None, YEARS, TODAY)['equity'] == 23770.586


def test_every_figure_of_the_balance_stands_on_the_records_newer_one():
    """FRAZP: the market's row is of 2024 with no balance, the balance of 2025 is in the catalogue."""
    blank = lambda status='no_financials', **inputs: {'value': None, 'status': status, 'calculation_status': 'NO_DATA', 'limitation_reason': status, 'financial_period': '2024A', 'inputs': inputs}
    row = {'pb': blank(issuer_market_cap=4e12, ending_equity=None), 'equity_assets': blank('stale_period', ending_equity=None, ending_assets=None),
           'bvps': blank(ending_equity=None, total_issuer_shares_outstanding=32993247)}
    rec = {'end': '2025-12-31', 'base': None, 'old': False, 'old_balance': False, 'flows': {}, 'year_flows': {}, 'metrics': {}, 'equity': 2128140.298, 'assets': 2424525.996, 'balance_refused': False}
    fin = {'year': 2024, 'quarter': 0, 'period_months': 12, 'net_income': 1.0}
    got = market.overlay(row, rec, fin, TODAY)
    assert (round(got['pb']['value'], 2), round(got['equity_assets']['value'], 1), round(got['bvps']['value'])) == (1.88, 87.8, 64502)
    assert {got[k]['period']['end'] for k in row} == {'2025-12-31'} and {got[k]['mark'] for k in row} == {'ok'}
    none = market.overlay(row, {**rec, 'assets': None, 'equity': None, 'balance_refused': True}, fin, TODAY)
    assert {none[k]['value'] for k in row} == {None}
    below = market.overlay(row, {**rec, 'equity': -5.0}, fin, TODAY)
    assert below['equity_assets']['value'] < 0 and below['bvps']['value'] is None and below['pb']['mark'] == 'negative_equity'


def test_a_missing_share_count_is_not_a_missing_line():
    bvps = {'value': None, 'status': 'no_share_count', 'calculation_status': 'NO_DATA', 'inputs': {'ending_equity': 94790492000.0, 'total_issuer_shares_outstanding': None}}
    rec = {'end': '2026-09-30', 'base': None, 'old': False, 'old_balance': False, 'flows': {}, 'year_flows': {}, 'metrics': {}, 'equity': 94790.492, 'assets': 136766.523, 'balance_refused': False}
    assert market.overlay({'bvps': bvps}, rec, NINE, TODAY)['bvps']['mark'] == 'no_shares'


def test_the_record_carries_its_latest_assets():
    assert twelve.record('industry', RAW, None, YEARS, TODAY)['assets'] == 46453.102
    year = twelve.record('industry', {**RAW, 'annual': True, 'end': '2025-12-31'}, None, {2025: {'np': 1.0, 'eq': 5.0, 'as': 9.0}}, TODAY)
    assert (year['equity'], year['assets']) == (5.0, 9.0)


def test_the_records_checked_balance_decides_on_the_same_day():
    """TNBN 30.09.2026: the balance is split into sum and foreign currency, the market's row held the sum column alone (266 bn of 2 727)."""
    done = lambda value, **inputs: {'value': value, 'status': 'ok', 'calculation_status': 'CALCULATED', 'balance_source': 'filing', 'inputs': inputs}
    row = {'pb': done(9.489, issuer_market_cap=2523439213860, ending_equity=265928285000), 'equity_assets': done(2.9, ending_equity=265928285000, ending_assets=9165004164000),
           'bvps': done(1.0, ending_equity=265928285000, total_issuer_shares_outstanding=265928285000)}
    rec = {'end': '2026-09-30', 'base': None, 'old': False, 'old_balance': False, 'flows': {}, 'year_flows': {}, 'metrics': {}, 'equity': 2727012.173, 'assets': 22525366.462, 'balance_refused': False}
    got = market.overlay(row, rec, NINE, TODAY)
    assert (round(got['pb']['value'], 3), round(got['equity_assets']['value'], 1), round(got['bvps']['value'], 2)) == (0.925, 12.1, 10.25)
    # The same amounts, to the rounding of thousands: the row's own figure stays, with all it carries.
    same = market.overlay(row, {**rec, 'equity': 265928.2851, 'assets': 9165004.164}, NINE, TODAY)
    assert same['pb']['value'] == 9.489 and same['pb']['balance_source'] == 'filing'
    # Another day's balance is the report the row names, for the minutes until it catches up.
    assert market.overlay(row, {**rec, 'end': '2026-12-31'}, NINE, TODAY)['pb']['value'] == 9.489
    # What the auditor or a check of the row took off stays off.
    held = {'pb': {**row['pb'], 'value': None, 'status': 'audit_blocked', 'calculation_status': 'DATA_CONFLICT'}}
    assert market.overlay(held, rec, NINE, TODAY)['pb']['value'] is None


def test_a_full_year_older_than_the_history_stands_for_nothing():
    """UZMT: beside nine months of 2025 the row's only full year is 2019, which no page holds."""
    fin = {**NINE, 'prior': None, 'annual': {'year': 2019, 'quarter': 0, 'net_income': 5.0}}
    assert twelve.record('industry', {**RAW, 'flows': {}}, fin, {2026: {'np': 1.0}, 2024: {'np': None}}, TODAY)['base'] is None


def test_a_figure_without_a_share_count_names_the_balance_the_others_stand_on():
    """YGSY: equity to assets is of June 2025, book value beside it said December."""
    rec = {'end': '2025-06-30', 'base': None, 'old': True, 'old_balance': True, 'flows': {}, 'year_flows': {}, 'metrics': {}, 'equity': 5.0, 'assets': 9.0, 'balance_refused': False}
    row = {'bvps': {'value': None, 'status': 'no_share_count', 'calculation_status': 'NO_DATA', 'inputs': {}}}
    got = market.overlay(row, rec, {'year': 2025, 'quarter': 0, 'period_months': 12, 'net_income': 1.0}, TODAY)['bvps']
    assert (got['mark'], got['period']['end']) == ('no_shares', '2025-06-30')


@pytest.mark.parametrize('months, refused', [(209299.0, True), (111600.0, False), (90000.0, False)])
@pytest.mark.parametrize('role', ['COMPARATIVE', 'PRIMARY'])
def test_the_columns_take_off_no_more_income_than_the_year_had(months, refused, role):
    """OHDN: 209 bn in nine months of 2025 against 112 in the year, with no earlier period in the stored row."""
    from server.catalog import issuer_twelve as twelve
    cell = {'components': [{'period_end': '2025-12-31', 'value': '111598.729', 'role': 'PRIMARY'}, {'period_end': '2026-09-30', 'value': '178351.465', 'role': 'PRIMARY'},
                           {'period_end': '2025-09-30', 'value': str(months), 'role': role}]}
    assert twelve._not_last_years_months('industry', {'F2:010': {'cells': {'ttm:2026-09-30': cell}}}, 'ttm:2026-09-30') is refused
