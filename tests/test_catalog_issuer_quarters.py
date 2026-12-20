"""«Кварталы» of the catalogue issuer page's statement tables.

A column is three months: income as the quarter alone (Q1 as filed,
Qn = YTD(n) − YTD(n−1), Q4 = annual − nine months, done by
financial_columns' period arithmetic), balance lines at the quarter end.

A running total of revenue cannot fall within a year. Where the filings say
it does, one of them misstates its period, and differencing it prints an
impossible quarter as a fact. The figures below are real local filings
(2026-11-07 copy) whose quarters came out negative before the rule.
"""
from datetime import date
from unittest import mock

import pytest

from financial_columns.periods import rising_chain
from server.catalog import issuer_service as svc, peer_pack, usd_rates


def _table(kind, columns, lines):
    return {'template': kind, 'columns': [{'key': k} for k in columns],
            'rows': [{'id': line, 'cells': {k: {'value': v} for k, v in zip(columns, values)}} for line, values in lines.items()]}


def _year(y):
    return [f'{y}-03-31', f'{y}-06-30', f'{y}-09-30', f'{y}-12-31']


def _serve(quarter, interim, annual, full=None):
    """load_columns as the service reads it, by frequency and view."""
    def load(ticker, *, freq='annual', view='full', **kw):
        if freq == 'quarter':
            return full if view == 'full' and full is not None else quarter
        return interim if freq == 'interim' else annual
    return load


def _quarters(ticker, quarter, interim, annual, full=None, ccy='UZS'):
    with mock.patch.object(peer_pack, 'load_columns', _serve(quarter, interim, annual, full)), \
            mock.patch.object(peer_pack, 'fingerprint', lambda: 'test'):
        svc.clear()
        try:
            return svc.quarters(ticker, ccy)
        finally:
            svc.clear()


BALANCED = {'F1:400': [100_000_000] * 4, 'F1:480': [60_000_000] * 4, 'F1:770': [40_000_000] * 4}


def test_the_longest_rising_run_says_which_filing_is_odd():
    # A tie keeps the later filings: the annual anchors the tail.
    assert rising_chain([(1, 36.5), (2, 27.3), (3, 91.5)]) == {2, 3}
    assert rising_chain([(1, 11.4), (2, 21.8), (3, 10.3), (4, 69.6)]) == {1, 2, 4}
    assert rising_chain([(1, 1.0), (2, 2.0), (4, 3.0)]) == {1, 2, 4}


def test_quarters_are_three_months_and_balances_the_quarter_end():
    cols = _year(2025)
    view = _quarters('CBSK', _table('industry', cols, {'F2:010': [24248355, 24310587, 23186736, 23386658],
                                                       'F2:270': [10537154, 10918936, 8105483, 12157912], **BALANCED}),
                     _table('industry', ['2025-06-30', '2025-09-30'], {'F2:010': [48558942, 71745678]}),
                     _table('industry', ['2025'], {'F2:010': [95132336]}))
    assert view['ok'] and view['supported'] and view['kind'] == 'industry'
    assert view['keys'] == cols
    assert view['lines']['F2010'] == pytest.approx([24248.355, 24310.587, 23186.736, 23386.658])
    assert view['lines']['F1400'] == pytest.approx([100000.0] * 4)
    assert view['badBal'] == [False] * 4
    assert view['withdrawn'] == []


def test_a_nine_month_report_smaller_than_the_half_year_loses_its_income():
    """YGSY 2023: 9M revenue 10.3 bn after a 21.8 bn half-year. Q3 came out −11.5 bn
    and Q4 (annual − 9M) 59.2 bn; both rest on the odd filing."""
    cols = _year(2023)
    view = _quarters('YGSY', _table('industry', cols, {'F2:010': [11375098, 10431322, -11486507, 59247327],
                                                       'F2:270': [1000, 2000, 3000, 4000], **BALANCED}),
                     _table('industry', ['2023-06-30', '2023-09-30'], {'F2:010': [21806420, 10319913]}),
                     _table('industry', ['2023'], {'F2:010': [69567240]}))
    assert view['lines']['F2010'] == pytest.approx([11375.098, 10431.322, None, None])
    assert view['lines']['F2270'] == pytest.approx([1.0, 2.0, None, None]), 'every income line of the quarter goes'
    assert view['lines']['F1400'] == pytest.approx([100000.0] * 4), 'the balance snapshot stays'
    assert view['withdrawn'] == ['2023-09-30', '2023-12-31']


def test_an_annual_smaller_than_nine_months_withdraws_only_the_fourth_quarter():
    """OHDN 2025: annual revenue 111.6 bn after 209.3 bn for nine months → Q4 −97.7 bn."""
    cols = _year(2025)
    view = _quarters('OHDN', _table('industry', cols, {'F2:010': [53002264, 103629508, 52667171, -97700214], **BALANCED}),
                     _table('industry', ['2025-06-30', '2025-09-30'], {'F2:010': [156631772, 209298943]}),
                     _table('industry', ['2025'], {'F2:010': [111598729]}))
    assert view['lines']['F2010'][:3] == pytest.approx([53002.264, 103629.508, 52667.171])
    assert view['lines']['F2010'][3] is None
    assert view['withdrawn'] == ['2025-12-31']


def test_a_first_quarter_larger_than_the_half_year_withdraws_the_first_two_quarters():
    """KSCM 2024: Q1 36.5 bn, half-year 27.3 bn → Q2 −9.2 bn. No annual filed yet."""
    cols = _year(2024)[:3]
    view = _quarters('KSCM', _table('industry', cols, {'F2:010': [36462474, -9188747, 64220193], 'F1:400': [1, 1, 1]}),
                     _table('industry', ['2024-06-30', '2024-09-30'], {'F2:010': [27273727, 91493920]}),
                     _table('industry', ['2024'], {'F2:010': [None]}))
    assert view['lines']['F2010'] == pytest.approx([None, None, 64220.193])
    assert view['withdrawn'] == ['2024-03-31', '2024-06-30']


def test_a_bank_is_checked_on_its_interest_income():
    """SQBN 2024: the annual files zero income after 8 018 bn for nine months → Q4 −8 018 bn."""
    cols = _year(2024)
    view = _quarters('SQBN', _table('bank', cols, {'BANK_PL:1л': [2600000000, 2700000000, 2718068524, -8018068524],
                                                   'BANK_PL:11': [1, 2, 3, -801621076], 'BANK_BS:14': [9, 9, 9, 9]}),
                     _table('bank', ['2024-06-30', '2024-09-30'], {'BANK_PL:1л': [5300000000, 8018068524]}),
                     _table('bank', ['2024'], {'BANK_PL:1л': [0]}))
    assert view['kind'] == 'bank'
    assert view['lines']['II'][3] is None and view['lines']['NP'][3] is None
    assert view['lines']['A'] == pytest.approx([0.009] * 4)
    assert view['withdrawn'] == ['2024-12-31']


def test_a_quarter_whose_balance_does_not_balance_is_marked():
    cols = _year(2025)[:2]
    view = _quarters('CBSK', _table('industry', cols, {'F1:400': [100, 100], 'F1:480': [60, 60], 'F1:770': [40, 10]}),
                     _table('industry', [], {}), _table('industry', [], {}))
    assert view['badBal'] == [False, True]


def test_the_full_view_adds_the_lines_the_template_leaves_out():
    cols = _year(2025)[:1]
    view = _quarters('CBSK', _table('industry', cols, {'F2:010': [5000]}), _table('industry', [], {}), _table('industry', [], {}),
                     full=_table('industry', cols, {'F2:010': [7000], 'F1:012': [3000]}))
    assert view['lines']['F2010'] == pytest.approx([5.0]), 'a filled template cell wins'
    assert view['lines']['F1012'] == pytest.approx([3.0])


def test_quarters_in_dollars_use_the_quarter_rates():
    cols = ['2025-06-30']

    def rate(day):
        return {'2025-04-30': 12000.0, '2025-05-31': 12300.0, '2025-06-30': 12600.0}[day]

    with mock.patch.object(usd_rates, 'usd_rate', rate), mock.patch.object(usd_rates, 'today', lambda: date(2026, 1, 1)):
        view = _quarters('CBSK', _table('industry', cols, {'F2:010': [12_300_000], 'F1:400': [12_600_000]}),
                         _table('industry', [], {}), _table('industry', [], {}), ccy='USD')
    assert view['ccy'] == 'USD'
    assert view['lines']['F2010'] == pytest.approx([1.0]), 'income at the average of the quarter month-ends'
    assert view['lines']['F1400'] == pytest.approx([1.0]), 'balance at the quarter-end rate'
    assert view['rates'][0]['date'] == '2025-06-30'


def test_statements_without_a_template_are_not_supported():
    view = _quarters('XXXX', _table(None, [], {}), _table(None, [], {}), _table(None, [], {}))
    assert view == {'ok': True, 'kind': None, 'supported': False}


def test_an_insurer_has_quarters_checked_on_its_net_insurance_revenue():
    """An insurer's forms are read as forms 1 and 2; its revenue line is the witness."""
    cols = _year(2025)
    view = _quarters('UZAS', _table('insurance', cols, {'INSURANCE_PL:060': [50_000_000, 40_000_000, -60_000_000, 90_000_000],
                                                        'INSURANCE_BS:490': [9] * 4}),
                     _table('insurance', ['2025-06-30', '2025-09-30'], {'INSURANCE_PL:060': [90_000_000, 30_000_000]}),
                     _table('insurance', ['2025'], {'INSURANCE_PL:060': [120_000_000]}))
    assert view['supported'] and view['kind'] == 'industry'
    assert view['withdrawn'] == ['2025-09-30', '2025-12-31'], 'nine months below the half-year'
    assert view['lines']['F2010'][:2] == pytest.approx([50_000.0, 40_000.0])
    assert view['lines']['F1400'] == pytest.approx([0.009] * 4)
