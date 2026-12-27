"""A line a check refused is in no ratio on any page, whatever the stored row
still holds (UZMK, UZIR 2025), and every page reads the lines the same way."""
from datetime import date

import pytest

from server.catalog import issuer_lines, issuer_model, issuer_service, issuer_twelve, peer_pack
from server.comparison import twelve
from server.metrics import checked, market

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
    sent = peer_pack.with_audit({'issuers': {'BIOK': packed}, 'unlisted': {}})['issuers']['BIOK']
    assert not {'twelve', 'refuted', 'reasons'} & set(sent)
