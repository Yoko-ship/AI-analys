"""Which filing's figure is shown where several state one date (financial_columns.matrix.choose).

The specification of the single calculation (11, points 10-11) lets no figure of
2020-2025 change outside its own list of corrections. Reading filings that round
differently as one, or outvoting a broken one, brought back 500 blanks and moved
83 ratios of 17 issuers (MCBA 2025 ROE 2.80 -> 3.46), so a difference of any size
stays a gap until the owner decides otherwise.
"""
import pytest

from financial_columns.matrix import choose


def reading(value, quality='valid', reason=None, raw=None, role='COMPARATIVE', **more):
    return {'value': value, 'raw_value': value if raw is None else raw, 'quality': quality, 'reason': reason, 'role': role, 'unit': 'UZS_thousand', 'unit_scale': '1000',
            'raw_label': 'Всего по активу', 'issuer_id': '1', 'standard': 'NSBU', 'scope': 'separate', 'accounting_model': None, 'source_form': 'F1', **more}


BROKEN = {'quality': 'blocked', 'reason': 'SOURCE_BALANCE_MISMATCH'}


def shown(*readings):
    cell = choose(list(readings))
    return cell['value'], cell['quality'], cell['reason']


def test_a_difference_of_rounding_alone_is_still_a_gap():  # UZMK 2023, MCBA 2024: past years stay as they were
    assert shown(reading('12235535800.2'), reading('12235535800'), reading('12235535800')) == (None, 'blocked', 'CONFLICTING_SOURCE_VALUES')
    assert shown(reading('12235535800'), reading('12235535800')) == ('12235535800', 'valid', None)


@pytest.mark.parametrize('other', ['2098.2', '2102', '0', '281897408'])
def test_filings_that_differ_are_a_conflict(other):  # KSCM 380: 2 100 and 2 098.2
    assert shown(reading('2100'), reading('2100'), reading(other)) == (None, 'blocked', 'CONFLICTING_SOURCE_VALUES')


def test_figures_of_another_unit_or_scope_do_not_agree_either():
    assert shown(reading('15.2', unit='percent'), reading('15.9', unit='percent'))[2] == 'CONFLICTING_SOURCE_VALUES'
    assert shown(reading('100'), reading('100', scope='consolidated'))[2] == 'CONFLICTING_SOURCE_VALUES'


def test_a_broken_or_empty_filing_is_not_outvoted_and_is_no_other_amount():
    """UZAL 2025: two filings give one total, and one fails its own sections; the
    page said they give different amounts. The gap stays, its reason is true."""
    unsound = (None, 'blocked', 'FILING_UNSOUND')
    assert shown(reading('7500582824'), reading('7500582824', **BROKEN)) == unsound
    assert shown(reading('7500582824'), reading(None, 'blocked', 'SOURCE_BALANCE_MISMATCH', raw='7500582824')) == unsound
    assert shown(reading('1156035526'), reading(None, 'missing', raw='')) == unsound  # IPTB 2023: an empty column
    assert shown(reading('2079479281'), reading('0', **BROKEN), reading('2079479281'))[2] == 'CONFLICTING_SOURCE_VALUES', 'a nought is an amount'
    assert shown(reading('18060871'), reading('18056333', **BROKEN))[2] == 'CONFLICTING_SOURCE_VALUES'  # YRFS 2025
    assert shown(reading('100'), reading(None, 'blocked', 'UNDER_REVIEW', raw='100'))[2] == 'CONFLICTING_SOURCE_VALUES'


def test_a_figure_withdrawn_for_review_is_not_put_back_by_another_filing():
    held = reading(None, 'blocked', 'UNDER_REVIEW', raw='100')
    assert shown(reading('100'), reading('100'), held)[0] is None


def test_the_filing_of_the_period_itself_still_goes_before_later_columns():
    assert shown(reading('5', role='PRIMARY'), reading('9'), reading('9'))[0] == '5'
