"""Which filing's figure is shown where several state one date (financial_columns.matrix.choose)."""
import pytest

from financial_columns.matrix import choose


def reading(value, quality='valid', reason=None, raw=None, role='COMPARATIVE', **more):
    return {'value': value, 'raw_value': value if raw is None else raw, 'quality': quality, 'reason': reason, 'role': role, 'unit': 'UZS_thousand', 'unit_scale': '1000',
            'raw_label': 'Всего по активу', 'issuer_id': '1', 'standard': 'NSBU', 'scope': 'separate', 'accounting_model': None, 'source_form': 'F1', **more}


BROKEN = {'quality': 'blocked', 'reason': 'SOURCE_BALANCE_MISMATCH'}


def shown(*readings):
    cell = choose(list(readings))
    return cell['value'], cell['quality'], cell['reason']


def test_filings_that_round_one_amount_differently_agree():  # UZMK 2023, ALSM 2024, PLST 2023
    assert shown(reading('12235535800.2'), reading('12235535800'), reading('12235535800')) == ('12235535800', 'valid', None)
    assert shown(reading('163419758.9'), reading('163419758.85'), reading('163419758.85'))[0] == '163419758.85'
    assert shown(reading('-876853'), reading('-876853'), reading('-876854'))[0] == '-876853'


@pytest.mark.parametrize('other', ['2098.2', '2102', '0', '281897408'])
def test_filings_that_differ_by_more_than_rounding_stay_a_conflict(other):  # KSCM 380: 2 100 and 2 098.2
    assert shown(reading('2100'), reading('2100'), reading(other)) == (None, 'blocked', 'CONFLICTING_SOURCE_VALUES')


def test_the_tolerance_is_of_thousands_of_sum_alone():
    assert shown(reading('15.2', unit='percent'), reading('15.9', unit='percent'))[2] == 'CONFLICTING_SOURCE_VALUES'
    assert shown(reading('100'), reading('100', scope='consolidated'))[2] == 'CONFLICTING_SOURCE_VALUES'


def test_a_filing_its_own_sums_refute_does_not_cancel_those_that_agree():  # FRAZP 2024
    assert shown(reading('2079479281'), reading('0', **BROKEN), reading('2079479281')) == ('2079479281', 'valid', None)
    # An empty bank form says nothing (IPTB 2023, MCBA 2024).
    assert shown(reading('1156035526'), reading(None, 'missing')) == ('1156035526', 'valid', None)
    assert shown(reading('42647927', 'warn', 'SOURCE_BALANCE_MISMATCH'), reading('42647927'))[1] == 'valid'  # METQ 2023


def test_one_sound_filing_against_as_many_broken_ones_that_differ_is_no_agreement():  # ORGS 2024
    broken = reading('2606062', **BROKEN)
    assert shown(reading('2334054'), broken, broken, broken)[2] == 'CONFLICTING_SOURCE_VALUES'
    assert shown(reading('2334054'), broken)[2] == 'CONFLICTING_SOURCE_VALUES'
    assert shown(reading('2334054'), reading('2334054', **BROKEN))[0] == '2334054', 'the broken one repeats it'


def test_a_figure_withdrawn_for_review_is_not_put_back_by_another_filing():
    held = reading(None, 'blocked', 'UNDER_REVIEW', raw='100')
    assert shown(reading('100'), reading('100'), held)[0] is None


def test_readings_none_of_which_is_usable_keep_their_own_reason():  # ORFI 2024, line 4
    assert shown(reading(None, 'blocked', 'UNFILLED_BANK_LINE', raw='0'), reading(None, 'missing'))[1:] == ('blocked', 'UNFILLED_BANK_LINE')


def test_the_filing_of_the_period_itself_still_goes_before_later_columns():
    assert shown(reading('5', role='PRIMARY'), reading('9'), reading('9'))[0] == '5'
