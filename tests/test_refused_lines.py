"""A line a check refused is in no ratio on any page, whatever the stored row
still holds (UZMK, UZIR 2025), and every page reads the lines the same way."""
from datetime import date

import pytest

from server.catalog import issuer_lines, issuer_model, issuer_service, issuer_twelve, peer_pack
from server.company import checked_history
from server.comparison import twelve
from server.metrics import checked, market, screener

TODAY = date(2026, 12, 27)
DAY = '2026-09-30'
YEAR = {'year': 2025, 'quarter': 0, 'net_income': 284e6, 'revenue': 6095e6}
FIN = {'year': 2026, 'quarter': 3, 'net_income': 592e6, 'revenue': 5000e6, 'annual': YEAR, 'prior': {'year': 2025, 'quarter': 3, 'net_income': 200e6, 'revenue': 4000e6}}
RAW = {'end': DAY, 'annual': False, 'flows': {}, 'refuted': ['F2270'], 'held': {}, 'points': {
    'E': {'2024-12-31': 5000e3, '2025-12-31': 6000e3, DAY: 6500e3}, 'A': {'2024-12-31': 9000e3, '2025-12-31': 9500e3, DAY: 9900e3}}}


def record(held):
    return issuer_twelve.record('industry', {**RAW, 'held': held}, FIN, {}, TODAY)


@pytest.mark.parametrize('period', ['2025', DAY])
def test_a_refused_profit_does_not_return_from_the_stored_row(period):
    got = record({period: ['F2270']})
    assert got['base']['kind'] == 'ttm' and got['refused_flows'] == ['np'], 'the twelve months stay; the profit in them does not'
    for k in ('roe', 'roa', 'nm'):
        assert (got['metrics'][k]['value'], got['metrics'][k]['status'], got['metrics'][k]['refuted']) == (None, 'report_error', 'line')


def test_an_unread_coverage_gap_and_a_line_refused_in_an_older_year_refuse_nothing():
    """The twelve months' own cell is blocked for a gap in coverage too (PLST, OTNGK): the market's row fills it."""
    for held in ({}, {'2023': ['F2270']}):
        got = record(held)
        assert got['refused_flows'] == [] and got['metrics']['roe']['status'] == 'ok' and got['metrics']['nm']['value'] == pytest.approx((592 + 284 - 200) / (5000 + 6095 - 4000) * 100)


def _multiple(name, value):
    return {name: {'value': value, 'status': 'ok', 'calculation_status': 'CALCULATED', 'financial_period': '2026Q3', 'inputs': {'issuer_market_cap': 5e12}}}


def test_no_multiple_stands_on_a_refused_line():
    row = {**_multiple('pe', 3694.0), **_multiple('ps', 0.82), **_multiple('pb', 1.1)}
    profit = market.overlay(row, record({'2025': ['F2270']}), FIN, TODAY)
    assert (profit['pe']['value'], profit['pe']['mark'], profit['pe']['refuted']) == (None, 'report_error', 'line') and profit['ps']['value'] is not None
    income = market.overlay(row, record({DAY: ['F2010']}), FIN, TODAY)
    assert (income['ps']['value'], income['ps']['mark']) == (None, 'report_error') and income['pe']['value'] is not None
    assert market.overlay(row, record({}), FIN, TODAY)['pe']['value'] is not None


RECORD = {'kind': 'industry', 'end': DAY, 'checked': {}, 'metrics': {}, 'refused_lines': {'2025-12-31': ['net_income']},
          'years': {'2025': {k: {'value': None, 'status': 'report_error', 'marks': ['report_error'], 'refuted': 'line'} for k in ('roe', 'roa', 'nm')}}}
CELLS = {'net_profit': {'value': 284e9, 'status': 'reported', 'period': '2025', 'source': 's'}, 'revenue': {'value': 6095e9, 'status': 'reported'},
         'roe': {'value': 4.7}, 'roa': {'value': 3.0}, 'pe': {'value': 9.0}, 'ps': {'value': 0.8}, 'pb': {'value': 1.1}}


def test_the_comparison_withholds_the_line_and_all_that_reads_it():
    cells = twelve.settle(CELLS, RECORD, '2025-12-31')
    assert (cells['net_profit']['value'], cells['net_profit']['mark']) == (None, 'report_error') and cells['revenue'] is CELLS['revenue']
    got = twelve.yearly(cells, RECORD, {'net_income': None, 'total_equity': 9.0}, '2025-12-31')
    assert {got[k]['refuted'] for k in ('roe', 'roa', 'net_margin', 'pe')} == {'line'} and got['ps']['value'] is not None


def test_an_earlier_unfinished_period_takes_last_years_refusal():
    fin = {**FIN, 'quarter': 2, 'total_equity': 6300e6, 'total_assets': 9800e6, 'balance': {'equity_end': 6300e6, 'assets_end': 9800e6}}
    got = twelve.earlier(CELLS, fin, None, RECORD)
    assert {got[k]['mark'] for k in ('pe', 'roe', 'roa')} == {'report_error'}
    assert twelve.earlier(CELLS, fin, None, {**RECORD, 'refused_lines': {}})['pe']['mark'] != 'report_error'


def test_the_net_margin_is_compared_for_all_but_banks():
    held = {'2025': {'nm': {'value': 82.04, 'status': 'ok', 'marks': []}}}
    got = twelve.yearly({'net_profit': {'value': 1.0, 'period': '2025'}}, {**RECORD, 'years': held}, {}, '2025-12-31')
    assert got['net_margin']['value'] == 82.04
    assert 'net_margin' not in twelve.yearly({'net_profit': {'value': 1.0}}, {**RECORD, 'years': {'2025': {'cir': {'value': 1.0, 'status': 'ok', 'marks': []}}}}, {}, '2025-12-31')


def test_the_stored_row_loses_the_refused_line_everywhere():
    row = {'net_income': 284e6, 'revenue': 6095e6}
    assert checked.settle(row, RECORD, '2025-12-31') == {'net_income': None, 'revenue': 6095e6}
    assert checked.settle(row, RECORD, '2024-12-31') is row
    assert checked.market_row(FIN, RECORD)['annual']['net_income'] is None and checked.market_row(FIN, RECORD)['net_income'] == 592e6


def _table(cells, *keys):
    return {'template': 'industry', 'columns': [{'key': k} for k in keys], 'rows': [{'id': line, 'cells': row} for line, row in cells.items()]}


def test_the_page_and_the_pack_read_one_set_of_lines(monkeypatch):
    """BIOK: the pack kept the misfiled 2024 balance out, the page settled it, and 2025 had two returns on equity."""
    ok = lambda v: {'value': str(v), 'quality': 'ok'}
    no = lambda v: {'value': str(v), 'quality': 'blocked', 'reason': 'SOURCE_BALANCE_MISMATCH'}
    table = _table({'F1:400': {'2024': no(94799303), '2025': ok(128528451)}, 'F1:770': {'2024': no(26207266), '2025': ok(9947400)},
                    'F1:480': {'2024': no(111178602), '2025': ok(118581051)}, 'F2:270': {'2024': ok(31000000), '2025': no(13241000)}}, '2024', '2025')
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: {'2024': {'total_assets': 137385868.0, 'assets_confirmed_by': {'filed': 94799303.0, 'periods': ['2025Q1']}}})
    monkeypatch.setattr(peer_pack, 'load_columns', lambda ticker, **kw: table)
    monkeypatch.setattr(issuer_twelve, 'read', lambda *a: None)
    monkeypatch.setattr(issuer_service.switches, 'unified', lambda: False)
    packed = peer_pack._issuer({'ticker': 'BIOK'})
    pack = issuer_model.issuer('BIOK', packed['kind'], packed['columns'], packed['lines'], packed['refuted'], packed['reasons'])
    page, _ = issuer_service.own_issuer('BIOK')
    for code in ('F1400', 'F1770', 'F1480', 'F2270'):
        assert [pack.g(code, i) for i in range(6)] == [page.g(code, i) for i in range(6)], code
    assert pack.g('F1400', 4) == pytest.approx(137385.868) and issuer_model.held_lines(pack) == issuer_model.held_lines(page) == {'F2270': [5]}
    sent = peer_pack.for_reader({'issuers': {'BIOK': packed}, 'unlisted': {}})['issuers']['BIOK']
    assert not {'twelve', 'refuted', 'reasons'} & set(sent)


def _history(periods, gaps=(), **series):
    money = {k: {'unit': 'UZS', 'money': True, 'values': dict(zip(periods, v))} for k, v in series.items() if k != 'net_margin'}
    margin = {'net_margin': {'unit': '%', 'money': False, 'derived': True, 'values': dict(zip(periods, series['net_margin']))}} if 'net_margin' in series else {}
    return {'periods': list(periods), 'series': {**money, **margin}, 'data_gaps': list(gaps), 'availability': 'AVAILABLE'}


def test_the_report_history_has_no_refused_line_and_nothing_counted_from_it():
    data = _history(['2024', '2025'], net_profit=[348e9, 284e9], net_revenue=[7441e9, 6095e9], net_margin=[4.7, 4.66], profit_before_tax=[400e9, 300e9])
    data['series']['roe'] = {'unit': '%', 'filed': True, 'values': {'2024': 6.0, '2025': 4.7}}
    record = {**RECORD, 'refused_lines': {'2025-12-31': ['net_income', 'profit_before_tax']}}
    got = checked_history.withhold(checked_history.lay(data, record), record)
    shown = {k: sorted(s['values']) for k, s in got['series'].items()}
    assert shown == {'net_profit': ['2024'], 'net_revenue': ['2024', '2025'], 'net_margin': ['2024'], 'profit_before_tax': ['2024'], 'roe': ['2024']}
    assert got['data_gaps'] == [{'period': '2025', 'code': 'LINE_CHECK_FAILED', 'fields': ['net_margin', 'net_profit', 'profit_before_tax', 'roe']}]
    assert checked_history.withhold(_history(['2025'], net_profit=[1.0]), None)['data_gaps'] == []


def test_the_report_history_takes_the_checked_amounts():
    """DORI 2023: ten times too small, without a balance; the checked lines come from a balance that adds up."""
    record = {'kind': 'industry', 'checked': {'2023-12-31': {'net_income': 8211158.0, 'revenue': 282082443.0, 'gross_profit': 25140000.0, 'total_assets': 474336579.0, 'total_equity': 155469012.0, 'operating_income': 5.0}}}
    data = _history(['2023', '2024'], [{'period': '2023', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['total_assets', 'total_equity']}],
                    net_profit=[77456250.0, 5e9], net_revenue=[28080786620.0, 9e9], gross_profit=[5060999500.0, 1e9], total_assets=[None, 1e9], net_margin=[0.2758, 55.0], operating_expenses=[4.04e9, 1e9])
    del data['series']['total_assets']['values']['2023']
    got = checked_history.lay(data, record)
    at = {k: s['values'].get('2023') for k, s in got['series'].items()}
    assert (at['net_profit'], at['net_revenue'], at['total_assets'], at['operating_expenses']) == (8211158e3, 282082443e3, 474336579e3, None)
    assert at['net_margin'] == pytest.approx(2.9109, abs=1e-3) and 'operating_income' not in got['series'], 'a form without the line is not given one'
    assert got['data_gaps'] == [] and got['series']['net_profit']['values']['2024'] == 5e9
    assert got['series']['total_equity']['values'] == {'2023': 155469012e3}, 'a total the store holds for no period (UZAL 2025)'
    refused = {**record, 'checked': {'2023-12-31': {'total_equity': None}}}
    assert 'total_equity' not in checked_history.lay(_history(['2023'], net_profit=[1.0]), refused)['series'], 'one the catalogue leaves out is not laid'


def test_a_quarter_goes_with_either_of_the_totals_it_is_the_difference_of():
    record = {**RECORD, 'checked': {'2026-06-30': {'net_income': 9.0, 'total_assets': 7e6}}, 'refused_lines': {'2026-06-30': ['net_income']}}
    data = _history(['2026Q1', '2026Q2', '2026Q3'], net_profit=[1e9, 2e9, 3e9], total_assets=[5e9, 6e9, 8e9])
    got = checked_history.withhold(checked_history.lay(data, record), record)
    assert got['series']['net_profit']['values'] == {'2026Q1': 1e9} and got['series']['total_assets']['values'] == {'2026Q1': 5e9, '2026Q2': 7e9, '2026Q3': 8e9}


def test_a_banks_total_income_is_not_replaced_by_its_interest_income():
    record = {'kind': 'bank', 'checked': {'2025-12-31': {'net_income': 5e6, 'revenue': 7e6}}, 'refused_ends': ['2024-12-31']}
    data = _history(['2024', '2025'], net_profit=[1e9, 5e9], net_revenue=[8e9, 9e9], interest_income=[6e9, 6e9], total_assets=[3e9, 4e9])
    got = checked_history.withhold(checked_history.lay(data, record), record)
    assert got['series']['net_revenue']['values']['2025'] == 9e9 and got['series']['interest_income']['values']['2025'] == 7e9
    assert got['series']['total_assets']['values'] == {'2025': 4e9}, 'a balance the site refuses is not shown here either'


def test_a_chosen_years_table_strikes_nothing_on_a_refused_line():
    row = {'ticker': 'UZIR', 'period': '2025', 'pe': 3694.0, 'roe': 0.06, 'net_profit': 5.6e8, 'ps': 1.4, 'revenue': 1.4e12}
    got = screener.of_year({'rows': [row, {**row, 'period': '2024'}]}, {'UZIR': RECORD})['rows']
    assert (got[0]['pe'], got[0]['roe'], got[0]['net_profit'], got[0]['ps']) == (None, None, None, 1.4)
    assert got[0]['marks']['pe']['status'] == 'report_error' and got[0]['marks']['pe']['refuted'] == 'line' and got[1]['pe'] == 3694.0


def test_an_earlier_periods_margin_is_of_twelve_months():
    fin = {'year': 2025, 'quarter': 3, 'net_income': 30.0, 'revenue': 100.0, 'annual': {'year': 2024, 'quarter': 0, 'net_income': 20.0, 'revenue': 200.0}, 'prior': {'year': 2024, 'quarter': 3, 'net_income': 10.0, 'revenue': 150.0}}
    cells = {'net_margin': {'value': 30.0, 'unit': '%'}, 'net_profit': {'value': 1.0}}
    got = twelve.earlier(cells, fin, None, {'metrics': {'nm': {}}})['net_margin']
    assert got['value'] == pytest.approx(40 / 150 * 100) and got['twelve']['kind'] == 'ttm'
    last = twelve.earlier(cells, {**fin, 'prior': None}, None, {'metrics': {'nm': {}}})['net_margin']
    assert last['value'] == pytest.approx(10.0) and last['twelve'] == {'kind': 'last_year', 'year': 2024, 'end': '2024-12-31'}


def test_a_chosen_years_table_has_the_catalogues_figures_of_that_year():
    """BIOK 2023: the table struck its own 48.0% where the catalogue shows 57.0%."""
    record = {'years': {'2023': {'roe': {'value': 57.03, 'status': 'ok', 'marks': []}, 'roa': {'value': None, 'status': 'incomparable', 'marks': ['incomparable'], 'computed': 412.0},
                                 'gm': {'value': None, 'status': 'no_data', 'marks': ['no_data']}}}}
    row = {'ticker': 'BIOK', 'period': '2023', 'roe': 48.05, 'roa': 412.0, 'gross_margin': None, 'pe': 3637.0, 'ep': 0.03, 'pb': 1.2}
    got, earlier = screener.of_year({'rows': [row, {**row, 'period': '2019'}]}, {'BIOK': record})['rows']
    assert (got['roe'], got['roa'], got['pe'], got['ep'], got['pb']) == (57.03, None, None, None, 1.2)
    assert got['marks']['roa']['status'] == 'incomparable' and got['marks']['pe']['value'] == 3637.0 and got['marks']['pe']['status'] == 'over_100' and 'gross_margin' not in got['marks']
    assert earlier['roe'] == 48.05, 'a year the catalogue has no column for keeps its own'


def test_price_to_sales_is_named_by_the_months_of_its_revenue():
    fin = {'year': 2026, 'quarter': 1, 'net_income': 116.0, 'revenue': 1300.0, 'annual': {'year': 2025, 'quarter': 0, 'net_income': None, 'revenue': 6095.0}, 'prior': {'year': 2025, 'quarter': 1, 'net_income': 10.0, 'revenue': 1500.0}}
    got = twelve.earlier({'ps': {'value': 0.94, 'base_period': '2025 + 3M'}, 'pe': {'value': None}}, fin, None, RECORD)
    assert got['ps']['value'] == 0.94 and got['ps']['twelve'] == {'kind': 'ttm', 'year': 2026, 'end': '2026-03-31'} and got['pe']['mark'] == 'report_error'


def test_a_line_the_filings_disagree_on_is_not_picked_from_one_of_them():  # UTYK 2024: 107 bn and 121 bn of liabilities, one equity
    differ = issuer_model.FILINGS_DIFFER
    slots, lines = ['2023', '2024', '2025'], {'F1:400': [None, None, 321.0], 'F1:770': [None, None, 98.0], 'F1:480': [170.0, 175.0, 223.0]}
    co = issuer_model.issuer('UTYK', 'industry', slots, lines, {}, {'F1:400': [None, differ, None], 'F1:770': [None, differ, None], 'F2:240': ['SOURCE_NET_PROFIT_MISMATCH', None, None]})
    disputed = checked.disputed_of(co)
    assert disputed == {'2024-12-31': ['total_assets', 'total_liabilities']}
    record = {'kind': 'industry', 'checked': {}, 'refused_lines': disputed, 'disputed': disputed}
    assert checked.settle({'total_liabilities': 107185.0, 'total_equity': 174761.0}, record, '2024-12-31') == {'total_liabilities': None, 'total_equity': 174761.0}
    cells = twelve.settle({'total_liabilities': {'value': 107185e3}, 'equity': {'value': 174761e3}}, record, '2024-12-31')
    assert (cells['total_liabilities']['value'], cells['total_liabilities']['refuted'], cells['equity']['value']) == (None, 'filings', 174761e3)
    assert checked.why_refused({'refused_lines': {'2025-12-31': ['net_income']}}, 'net_income', '2025-12-31') == 'line'
    history = {'periods': ['2024'], 'series': {'total_liabilities': {'values': {'2024': 1.0}}, 'total_equity': {'values': {'2024': 2.0}}}}
    got = checked_history.withhold(history, record)
    assert got['data_gaps'] == [{'period': '2024', 'code': 'FILINGS_DIFFER', 'fields': ['total_assets', 'total_liabilities']}] and got['series']['total_equity']['values'] == {'2024': 2.0}


def test_a_disputed_balance_says_so_on_its_ratios_and_leaves_the_equity_all_filings_give():  # UTYK 2024
    differ = issuer_model.FILINGS_DIFFER
    slots, lines = ['2023', '2024', '2025'], {'F1:400': [200.0, None, 321.0], 'F1:770': [30.0, None, 98.0], 'F1:480': [170.0, 175.0, 223.0], 'F2:270': [5.0, 7.0, 9.0], 'F2:010': [50.0, 60.0, 70.0]}
    co = issuer_model.issuer('UTYK', 'industry', slots, lines, {}, {'F1:400': [None, differ, None], 'F1:770': [None, differ, None]})
    years, held = checked.years_of(co), checked.lines_of(co, None)
    assert (years['2024']['roe']['status'], years['2024']['roe']['refuted']) == ('report_error', 'filings') and years['2024']['nm']['status'] == 'ok'
    assert years['2023']['roe']['status'] == 'ok' and 'refuted' not in years['2023']['roe']
    assert held['2024-12-31']['total_equity'] == pytest.approx(175.0) and 'total_assets' not in held['2024-12-31']
    record = {'kind': 'industry', 'checked': held, 'disputed': checked.disputed_of(co), 'refused_lines': checked.disputed_of(co)}
    got = checked_history.withhold({'periods': ['2024'], 'series': {'total_assets': {'values': {}}}}, record)
    assert got['data_gaps'] == [{'period': '2024', 'code': 'FILINGS_DIFFER', 'fields': ['total_assets', 'total_liabilities']}]


def test_a_ratio_of_a_refused_balance_line_gives_that_reason_and_not_no_data():  # UTYK, YRFS 2024: D/E said «Нет данных»
    from server.comparison import twelve
    day, gap = '2024-12-31', {'value': None, 'status': 'unavailable'}
    record = {'refused_lines': {day: ['total_liabilities']}, 'disputed': {day: ['total_liabilities']}}
    cells = {'total_liabilities': dict(gap), 'debt_to_equity': dict(gap), 'pb': {'value': 7.9, 'status': 'derived'}, 'bvps': dict(gap)}
    got = twelve.explain(cells, record, day)
    assert (got['debt_to_equity']['mark'], got['debt_to_equity']['refuted']) == ('report_error', 'filings')
    assert got['pb']['value'] == 7.9 and got['bvps'] == gap, 'the equity stands, so what is struck on it alone does too'
    failed = twelve.explain(cells, {'refused_lines': {day: ['total_liabilities']}}, day)
    assert failed['debt_to_equity']['refuted'] == 'line'
    assert twelve.explain({**cells, 'debt_to_equity': {**gap, 'status': 'not_applicable'}}, record, day)['debt_to_equity']['status'] == 'not_applicable'
    assert twelve.explain(cells, record, '2025-12-31') == cells


def test_a_year_missing_from_the_table_says_the_filings_differ():  # CBSK 2024: a hole with no reason
    record = {'kind': 'industry', 'disputed': {'2024-12-31': ['total_assets'], '2019-12-31': ['total_assets'], '2024-09-30': ['total_assets'], '2025-12-31': ['total_equity']}}
    note = lambda periods: checked_history.withhold({'periods': periods, 'series': {}}, record).get('data_gaps')
    assert note(['2025', '2023', '2021']) == [{'period': '2024', 'code': 'FILINGS_DIFFER', 'fields': ['total_assets']},
                                              {'period': '2025', 'code': 'FILINGS_DIFFER', 'fields': ['total_equity']}], 'neither a year outside the table nor a quarter end'
    assert [n['period'] for n in note(['2025', '2024', '2023'])] == ['2025', '2024'], 'a year with a column is named once'
    assert note(['2026Q3', '2024Q1']) is None, 'quarters have no missing years'


def test_a_year_that_opens_on_a_disputed_balance_stands_on_its_closing_one():
    """UTYK 2025: 53.35%. ТЗ §11 (10): past years stay as they were, though its
    §3 names the average; the owner chose the figures as they were."""
    differ = issuer_model.FILINGS_DIFFER
    lines = {'F1:400': [None, 321.0], 'F1:770': [None, 98.0], 'F1:480': [175.0, 223.0], 'F2:270': [7.0, 119.0]}
    co = issuer_model.issuer('UTYK', 'industry', ['2024', '2025'], lines, {}, {'F1:400': [differ, None], 'F1:770': [differ, None]})
    assert issuer_model.industry_history(co)[co.grid['keys'].index('2025')]['roe'] == pytest.approx(119 / 223 * 100)


def unsound_year():  # UZAL 2025: equity and liabilities stand, one filing's total assets do not
    lines = {'F1:400': [None, 7600.0], 'F1:770': [6401.0, 6400.0], 'F1:480': [1099.0, 1200.0], 'F2:010': [None, 900.0], 'F2:270': [None, 50.0]}
    return issuer_model.issuer('UZAL', 'industry', ['2024', '2025'], lines, {}, {'F1:400': [issuer_model.UNSOUND, None]})


def test_a_total_one_filing_does_not_bear_out_is_not_called_a_difference():
    co = unsound_year()
    i, codes = co.grid['keys'].index('2024'), [c['code'] for c in issuer_model.dq_checks(co) if c['row'] == 'bal' and c['y'] == co.grid['keys'].index('2024')]
    assert not issuer_model.balance_differs(co, i) and issuer_model.balance_differs(co, i, issuer_model.UNSETTLED)
    assert 'balance_filings_differ' not in codes
    assert checked.disputed_of(co) == {} and checked.disputed_of(co, {issuer_model.UNSOUND}) == {'2024-12-31': ['total_assets']}
    assert checked.lines_of(co, None)['2024-12-31']['total_equity'] == 1099, 'the equity both give stands'
    record = {'kind': 'industry', 'refused_lines': {'2024-12-31': ['total_assets']}, 'unsound': {'2024-12-31': ['total_assets']}}
    assert checked.why_refused(record, 'total_assets', '2024-12-31') == 'unsound'
    note = lambda periods: checked_history.withhold({'periods': periods, 'series': {}}, record).get('data_gaps')
    assert note(['2025', '2024']) == note(['2025', '2023']) == [{'period': '2024', 'code': 'FILING_UNSOUND', 'fields': ['total_assets']}]


def test_a_missing_total_of_filings_that_differ_is_told_as_that():  # YRFS 2025: «В балансе нет итога» beside «отчёты называют разные суммы»
    differ = issuer_model.FILINGS_DIFFER
    lines = {'F1:400': [48.8, 60.7], 'F1:770': [None, 36.4], 'F1:480': [None, 24.2], 'F2:010': [30.0, 40.0], 'F2:270': [1.0, 2.0]}

    def codes(why):
        co = issuer_model.issuer('YRFS', 'industry', ['2024', '2025'], lines, {}, why)
        return [c['code'] for c in issuer_model.dq_checks(co) if c['row'] == 'bal' and c['y'] == co.grid['keys'].index('2024')]
    assert codes({'F1:770': [differ, None], 'F1:480': [differ, None]}) == ['balance_filings_differ']
    assert codes({'F1:770': [issuer_model.UNSOUND, None], 'F1:480': [issuer_model.UNSOUND, None]}) == ['balance_filing_unsound']
    assert codes({}) == ['balance_total_missing'], 'a total no filing states is still missing'


def test_a_year_the_catalogue_strikes_no_return_of_has_none_in_the_comparison():  # UZAL 2025: ROE 2.55% beside a dash
    from server.comparison import twelve
    day, cells = '2025-12-31', {'roe': {'value': 2.55, 'status': 'derived'}, 'roa': {'value': None, 'status': 'unavailable'}, 'net_profit': {'value': 28.0, 'status': 'reported'}}
    record = {'years': {}, 'refused_lines': {day: ['total_assets']}, 'unsound': {day: ['total_assets']}}
    got = twelve.yearly(cells, record, {}, day)
    assert [(got[k]['value'], got[k]['mark'], got[k]['refuted']) for k in ('roe', 'roa')] == [(None, 'report_error', 'unsound')] * 2
    assert got['net_profit'] == cells['net_profit']
    assert twelve.yearly(cells, {'years': {}}, {}, day)['roe']['value'] == 2.55, 'a year the catalogue merely lacks keeps its figure'
    table = lambda rec: screener.of_year({'rows': [{'ticker': 'UZAL', 'period': '2025', 'roe': 2.55, 'roa': None, 'net_profit': 28.0}]}, {'UZAL': rec})['rows'][0]
    row = table(record)
    assert (row['roe'], row['marks']['roe']['refuted'], row['marks']['roa']['refuted'], row['net_profit']) == (None, 'unsound', 'unsound', 28.0)
    assert table({'years': {}})['roe'] == 2.55
    assert table({**record, 'years': {'2025': {'roe': {'value': 3.6, 'status': 'ok', 'marks': []}}}})['roe'] == 3.6, 'the catalogue\'s own figure stands'


def test_debt_to_equity_below_zero_equity_says_so_in_the_comparison():  # PLST 2024: «Нет данных» beside both inputs
    from server.comparison import twelve
    cells = {'equity': {'value': -3377.0, 'status': 'reported'}, 'debt_to_equity': {'value': None, 'status': 'unavailable'}}
    assert twelve.explain(cells, None, '2024-12-31')['debt_to_equity']['mark'] == 'negative_equity'
    assert twelve.explain({**cells, 'equity': {'value': None}}, None, '2024-12-31')['debt_to_equity'] == cells['debt_to_equity']


def test_a_return_left_out_with_its_balance_names_that_balance():  # YRFS 2025: ROA said «Нет данных» beside a ROE that said why
    from server.comparison import twelve
    day = '2025-12-31'
    record = {'refused_lines': {day: ['total_equity']}, 'disputed': {day: ['total_equity']}}
    cells = {'roe': {'value': None, 'status': 'unavailable'}, 'roa': {'value': None, 'status': 'unavailable'}}
    assert [twelve.explain(cells, record, day)[k]['refuted'] for k in cells] == ['filings', 'filings']
    standing = {**cells, 'roa': {'value': 4.2, 'status': 'derived'}}
    assert twelve.explain(standing, record, day)['roa'] == standing['roa'], 'one that was struck stands'


def test_the_year_that_stands_for_the_twelve_months_gives_its_own_reason():  # UZAL: «Нет данных» until 2025 was chosen
    from server.metrics import base
    gap = lambda code: {'value': None, 'status': 'no_data', 'marks': ['no_data'], 'average': 'year'}
    rec = lambda **more: {'base': {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}, 'years': {}, 'refused_lines': {'2025-12-31': ['total_assets']}, 'unsound': {'2025-12-31': ['total_assets']},
                          'metrics': {'roe': gap('roe'), 'roa': gap('roa'), 'gm': gap('gm'), 'nm': {'value': 4.0, 'status': 'ok', 'marks': []}}, **more}
    got = base._reasoned(rec())['metrics']
    assert [(got[k]['status'], got[k].get('refuted'), got[k]['average']) for k in ('roe', 'roa')] == [('report_error', 'unsound', 'year')] * 2
    assert got['gm']['status'] == 'no_data' and got['nm']['value'] == 4.0, 'a margin does not stand on the balance'
    for same in (rec(refused_lines={}), rec(base={'kind': 'ttm', 'end': '2025-12-31'}), rec(base=None), rec(years={'2025': {'roe': {'value': None}}})):
        assert base._reasoned(same)['metrics']['roe']['status'] == 'no_data'


def test_the_comparison_reads_a_share_class_as_the_terminal_does(monkeypatch):  # UZAL, QATT, GRBK: an untraded preferred class left no market value
    from server.comparison import service as comparison
    from server.market import share_classes
    monkeypatch.setattr(comparison.market_store, 'get_all_listings', lambda: {'AAA': {'isin': 'UZ7000000001', 'last_price': 5.0}})
    monkeypatch.setattr(comparison.market_store, 'get_all_quotes', lambda: {})
    from catalogue import switches
    monkeypatch.setattr(switches, 'unified', lambda: True)
    monkeypatch.setattr(share_classes, 'class_row', lambda ticker, security, listing, quotes: {**security, **listing, 'ticker': ticker, 'last_trade_date': '07.12.2026', 'inactive': True})
    assert comparison.market_rows({'AAA': {'name': 'A'}})['AAA'] == {'name': 'A', 'isin': 'UZ7000000001', 'last_price': 5.0, 'ticker': 'AAA', 'last_trade_date': '2026-12-07', 'inactive': True}
    monkeypatch.setattr(share_classes, 'class_row', lambda ticker, security, listing, quotes: {'last_price': 314.0, 'last_trade_date': None})
    assert comparison.market_rows({'AAA': {}})['AAA']['last_price'] is None, 'a price of no known day is not compared'
    monkeypatch.setattr(switches, 'unified', lambda: False)
    monkeypatch.setattr(comparison.market_store, 'get_all_quotes', lambda: {'UZ7000000001': {'trade_date': '2026-12-08', 'close_price': 6.0, 'market_cap': 9.0}})
    old = comparison.market_rows({'AAA': {}})['AAA']
    assert (old['last_price'], old['last_trade_date'], old['market_cap'], 'inactive' in old) == (6.0, '2026-12-08', None, False), 'the switch brings the old row back'
