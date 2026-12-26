"""The quarterly columns behind the terminal's analytics and the company page.

On 26.12.2026 they failed for 45 of 73 issuers: a yes/no flag was united as if
it were a set of fields, and a quarter's non-interest income, which carries the
two running totals it is the difference of, was read as the netted one of four.
"""
from decimal import Decimal

import pytest

from financial_columns import bank_history, bank_income, form_lines


@pytest.mark.parametrize('earlier, later, holds', [(True, True, True), (None, True, None), (True, None, None)])
def test_a_quarter_adds_up_only_when_both_filings_do(monkeypatch, earlier, later, holds):
    filed = {'2026-03-31': ({'x': Decimal(4), '_failed': frozenset({'a'})}, earlier), '2026-06-30': ({'x': Decimal(10), '_failed': frozenset({'b'})}, later)}
    monkeypatch.setattr(form_lines.source_store, 'read', lambda *a, **k: [{'period_end': end} for end in filed])
    got = form_lines.history('1', ['2026Q2'], lambda doc: {**filed[doc['period_end']][0], **({'_adds_up': True} if filed[doc['period_end']][1] else {})})
    assert got['2026Q2']['x'] == 6 and got['2026Q2']['_failed'] == {'a', 'b'}
    assert got['2026Q2'].get('_adds_up') is holds


def cell(value, **more):
    return {'value': str(value), 'quality': 'valid', 'period_end': '2026-09-30', **more}


def test_a_quarters_filed_income_is_not_taken_for_the_netted_one():
    quarter = cell(30, components=[cell(90), cell(60)], formula='YTD − YTD')
    total = bank_history._total([cell(100), quarter])
    assert Decimal(total['value']) == 130 and total['formula'] == bank_income.GROSS_FORMULA


def test_the_netted_income_still_nets_the_currency():
    netted = bank_history._noninterest_net({'noninterest_income': cell(50), 'noninterest_expense': cell(20), 'fx_income': cell(15), 'fx_expense': cell(5)})
    assert netted is not None
    assert bank_history._total([cell(100), netted])['formula'] == bank_income.FORMULA


def test_a_quarter_after_a_held_filing_is_held_too():
    """UQEQ: the half-year of 2026 is a thousand times too large and under review; nine months less it is no quarter."""
    from server.company import financials
    raw = {'net_revenue': {'2026Q3': 1., '2026Q1': 2., '2025Q4': 3.}, 'net_profit': {'2026Q3': 1.}, 'total_assets': {'2026Q3': 9.}}
    gaps = []
    financials._hold_differences(raw, ['2026Q3', '2026Q1', '2025Q4'], {'2026Q2', '2025Q4'}, gaps)
    assert raw == {'net_revenue': {'2026Q1': 2., '2025Q4': 3.}, 'net_profit': {}, 'total_assets': {'2026Q3': 9.}}
    assert gaps == [{'period': '2026Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'fields': list(financials.QUARTER_FLOW_FIELDS.values())}]
    assert financials._statement_periods({'periods': ['2026Q3', '2026Q1'], 'data_gaps': gaps}) == ['2026Q1']
