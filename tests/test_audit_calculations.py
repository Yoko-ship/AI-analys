"""The auditor's checks of the unified calculation (ТЗ §6: CALC-01…06, MUL-06, FIN-15, FIN-17, FIN-21)."""
import copy

import pytest

from audit import calculations as C
from audit.checks import AuditContext, registry
from audit.independent import twelve_month_profit

# IPTB on 25.12.2026, sums as the statement row holds them.
FIN = {'year': 2026, 'quarter': 3, 'period_months': 9, 'net_income': 2072293767e3, 'prior': {'year': 2025, 'quarter': 3, 'net_income': 102523946e3},
       'annual': {'year': 2025, 'net_income': 399925532e3}}
CAP, TWELVE = 33810622711528.0, 2369695353e3
RECORD = {'issuer': 'IPTB', 'end': '2026-09-30', 'base': {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}, 'old': False, 'old_balance': False,
          'average': {'E': 8508731.8}, 'equity': 9265131.323, 'flows': {'NP': 2369695.353}, 'metrics': {}, 'one_off': False}


def shown():
    row = {'pe': {'value': CAP / TWELVE, 'end': '2026-09-30'}, 'pb': {'value': CAP / 9265131323e3, 'end': '2026-09-30'},
           'roe': {'value': 2369695.353 / 8508731.8 * 100, 'end': '2026-09-30'}}
    return {page: {'IPTB': copy.deepcopy(row)} for page in C.PAGES}


def fired(surfaces, record=RECORD, fin=FIN, cap=CAP):
    return {rule for rule, found in C.every(surfaces, 'IPTB', record, fin, cap).items() if found}


def test_one_calculation_on_every_page_says_nothing():
    assert fired(shown()) == set()


def test_last_years_pe_in_the_catalogue_fires_both_rules():
    """Acceptance check 8: 85.8 in «Каталог» beside 14.3 on «Рынок», whatever period its label names."""
    pages = shown()
    pages['catalog']['IPTB']['pe'] = {'value': CAP / 399925532e3, 'end': '2026-09-30'}
    assert fired(pages) == {'CALC-01', 'CALC-02'}


def test_an_unfinished_period_multiplied_up_fires_calc_03():
    pages = shown()
    for page in C.PAGES:
        pages[page]['IPTB']['pe']['value'] = CAP / (2072293767e3 * 12 / 9)
    assert fired(pages) >= {'CALC-03'} and 'CALC-01' not in fired(pages)


def test_a_figure_one_page_lacks_is_a_difference_and_a_page_without_the_metric_is_not():
    pages = shown()
    pages['screener']['IPTB']['roe']['value'] = None
    assert fired(pages) == {'CALC-01'}
    del pages['screener']['IPTB']['roe']
    assert fired(pages) == set()


def test_the_last_full_year_is_no_error_where_the_twelve_months_cannot_be_built():
    """MCBA: the comparative does not reconcile, the record itself stands on the year."""
    record = {**RECORD, 'base': {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}}
    pages = shown()
    for page in C.PAGES:
        pages[page]['IPTB'] = {'pe': {'value': CAP / 399925532e3, 'end': '2025-12-31'}}
    assert fired(pages, record) == set()


def test_the_identity_of_pb_pe_and_roe():
    pages = shown()
    row = {k: v['value'] for k, v in pages['market']['IPTB'].items()}
    assert C.identity(row['pe'], row['pb'], row['roe'], 8508731.8, 9265131.323) is None
    off = C.identity(row['pe'], row['pb'], row['roe'] * 1.02, 8508731.8, 9265131.323)     # ROE by nine months × 4/3 was off by more
    assert off and off['gap_pct'] == pytest.approx(1.96, abs=.01)
    assert C.identity(row['pe'], row['pb'], row['roe'] * 1.009, 8508731.8, 9265131.323) is None
    for loss in ((None, 1, 5, 1, 1), (5, None, 5, 1, 1), (5, 1, -5, 1, 1), (5, 1, 5, None, 1)):
        assert C.identity(*loss) is None


def test_marks_reach_the_registry():
    record = {**RECORD, 'old': True, 'one_off': True, 'flows': {'PR': 10e6, 'OTH': 9.7e6}, 'average': {'GL': 62e6},
              'metrics': {'nm': {'value': None, 'status': 'incomparable', 'computed': -846.0}}}
    ctx = AuditContext(calculations={'records': {'X': record}, 'surfaces': {}, 'financials': {}, 'caps': {}})
    for rule in ('CALC-04', 'CALC-05', 'CALC-06'):
        assert [f.ticker for f in registry()[rule](ctx)] == ['X'], rule
    for rule in ('CALC-01', 'CALC-02', 'CALC-03', 'MUL-06'):
        assert list(registry()[rule](ctx)) == [], rule


def test_the_auditors_own_twelve_months_never_multiplies():
    """UTGA, UZMT and BNGP: the last full year is not the year before; ×12/months withheld and
    republished their P/E on every other run."""
    fin = {'year': 2025, 'quarter': 1, 'net_income': 2639., 'annual': {'year': 2023, 'net_income': 7790.}, 'prior': {'year': 2024, 'quarter': 1, 'net_income': 2020.}}
    assert twelve_month_profit(fin) == 7790.
    assert twelve_month_profit(fin, multiplied=True) == 2639. * 4
    assert twelve_month_profit({'year': 2026, 'quarter': 3, 'net_income': 5.}) is None
    assert twelve_month_profit(FIN) == pytest.approx(TWELVE)


def statement(**checks):
    return {'kind': 'industry', 'periods': [], 'line_checks': checks}


def test_a_shifted_statement_carries_the_amounts_to_put_right():
    from audit.filed_lines import year_closes
    from tests.test_filed_lines import cbsk
    ctx = AuditContext(statements={'CBSK': statement(closes=year_closes(cbsk()))})
    found, = registry()['FIN-21'](ctx)
    assets = next(p for p in found.input['proposal'] if p['line'] == 'F1:400')
    assert (found.metric, found.input['factor'], len(found.input['proposal'])) == ('close:2021A', 100, 7)
    assert (assets['filed'], assets['value'], assets['says']) == (13860612300.0, 138606123.0, 138606123.0)
    assert list(registry()['FIN-23'](ctx)) == []


def test_a_restated_year_is_recorded_without_a_proposal():
    closes = [{'year': '2017', 'compared': 60, 'factor': None, 'culprit': 'unclear', 'lines': [
        {'line': 'F1:400', 'label': 'Всего', 'filed': 55766367., 'agreed': 54678912., 'reports': ['2018-03-31', '2018-06-30'], 'of': 3, 'factor': None},
        {'line': 'F1:210', 'label': 'Дебиторы', 'filed': 5., 'agreed': 9., 'reports': ['2018-03-31', '2018-06-30'], 'of': 2, 'factor': None}]}]
    ctx = AuditContext(statements={'X': statement(closes=closes)})
    assert list(registry()['FIN-21'](ctx)) == []
    found, = registry()['FIN-23'](ctx)
    assert found.input['proposal'] == [] and [x['line'] for x in found.input['lines']] == ['F1:400'] and found.severity == 'info'


def test_a_ratio_shown_clean_over_a_balance_that_does_not_close():
    periods = [{'period': '2021A', 'label': '2021', 'assets': 100., 'liabilities': 50., 'equity': 40.}]
    page = {'bad': [], 'shown': ['2021A']}
    ctx = AuditContext(statements={'X': {'kind': 'industry', 'periods': periods}}, calculations={'pages': {'X': page}})
    assert [f.metric for f in registry()['FIN-17'](ctx)] == ['unmarked:2021A']
    page['bad'] = ['2021A']
    assert list(registry()['FIN-17'](ctx)) == []


def test_a_pe_shown_as_above_a_hundred_is_not_a_figure_without_a_mark():
    # GRBK, KFSK: the pages say «>100×», the word the range rule asks for.
    from audit import checks
    row = lambda t, value, *marks: {'ticker': t, 'pe': {'value': value, 'status': 'ok', 'marks': list(marks)}}
    ctx = AuditContext(published_multiples=[row('SAID', 3636.9, 'over_100'), row('BARE', 3636.9), row('OLD', 3636.9, 'old_report'), row('LOW', 0.01, 'over_100')])
    assert {f.ticker for f in checks.registry()['MUL-07'](ctx)} == {'BARE', 'OLD', 'LOW'}


def test_a_price_to_book_on_the_records_balance_is_not_held_to_an_older_one():
    from audit import checks
    cap = {'value': 386085215713663.0}
    row = lambda t, **kw: {'ticker': t, 'market_cap_issuer': cap, 'pb': {'value': 43.7, 'status': 'ok', **kw}}
    ctx = AuditContext(published_multiples=[row('OWN', balance_source='record'), row('ROW')], ratios={t: {'total_equity': 3e12} for t in ('OWN', 'ROW')})
    assert [f.ticker for f in checks.registry()['MUL-02'](ctx)] == ['ROW']
