"""The indicators over twelve months and how each may be shown (ТЗ §4, §5)."""
import pytest

from unified import metrics, status

ENDS = ['2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30']


def points(*values):
    return dict(zip(ENDS, values))


def test_average_of_five_then_two_then_the_year_end_then_the_last():
    assert metrics.average(points(10, 20, 30, 40, 50), ENDS[-1]) == (30, 'five')
    assert metrics.average(points(10, None, 30, 40, 50), ENDS[-1]) == (30, 'two')
    assert metrics.average(points(None, 20, 30, 40, 50), ENDS[-1]) == (35, 'year_end')
    assert metrics.average(points(None, None, 30, 40, 50), ENDS[-1]) == (50, 'closing')
    assert metrics.average(points(10, 20, 30, 40, None), ENDS[-1]) == (None, None)


def test_a_companys_indicators():
    got = metrics.company({'rev': 1000, 'gp': 400, 'op': 200, 'int': -50, 'np': 100}, {'E': 500, 'A': 2000})
    assert got == {'gm': 40, 'om': 20, 'nm': 10, 'roe': 20, 'roa': 5, 'ic': 4, 'at': .5}


def test_a_banks_indicators():
    got = metrics.bank({'II': 1000, 'IL': 800, 'IE': 400, 'PR': 50, 'NI': 300, 'NE': 100, 'OPX': 400, 'NP': 250},
                       {'E': 1000, 'A': 8000, 'L': 7000, 'NL': 5000, 'GL': 5200, 'IEA': 6000})
    assert got['nim'] == pytest.approx(10) and got['yiea'] == pytest.approx(1000 / 60)
    assert got['yl'] == pytest.approx(16) and got['cof'] == pytest.approx(400 / 70)
    assert got['spr'] == pytest.approx(16 - 400 / 70) and got['cor'] == pytest.approx(5000 / 5200)
    assert got['cir'] == pytest.approx(50) and got['nis'] == pytest.approx(25) and got['roe'] == 25


def test_reserves_and_other_income_both_large_are_a_mark_not_a_correction():
    flow = {'PR': 600, 'NI': 900, 'OTH': 700}
    assert metrics.one_off(flow, {'GL': 10000})
    assert not metrics.one_off({'PR': 600, 'NI': 900, 'OTH': 300}, {'GL': 10000})
    assert not metrics.one_off({'PR': 300, 'NI': 900, 'OTH': 700}, {'GL': 10000})
    # Only what the owner entered is taken off, from both.
    assert metrics.deducted(flow, 550) == {'PR': 50, 'NI': 350, 'OTH': 150}
    assert metrics.deducted(flow, None) == flow


@pytest.mark.parametrize('metric, value, facts, code, shown', [
    ('pe', 12.0, {}, 'ok', 12.0),
    ('pe', -4.0, {'loss': True}, 'loss', None),
    ('pe', 140.0, {}, 'over_100', 140.0),
    ('pb', None, {'negative_equity': True}, 'negative_equity', None),
    ('roe', -40.0, {'negative_equity': True}, 'negative_equity', None),
    ('roe', 340.0, {}, 'incomparable', None),
    ('nm', -301.0, {}, 'incomparable', None),
    ('at', 340.0, {}, 'ok', 340.0),
    ('roa', None, {'refuted': 'balance'}, 'report_error', None),
    ('pe', None, {'price': False}, 'no_price', None),
    ('roe', 20.0, {'old': True}, 'old_report', 20.0),
    ('cor', 20.8, {'one_off': True}, 'one_off', 20.8),
    ('roe', None, {}, 'no_data', None),
])
def test_what_is_shown(metric, value, facts, code, shown):
    got = status.judge(metric, value, **facts)
    assert (got['status'], got['value']) == (code, shown)
    assert status.counted(got) is (code == 'ok')


def test_an_old_report_keeps_its_mark_beside_another():
    got = status.judge('pe', 140.0, old=True)
    assert got['status'] == 'over_100' and got['marks'] == ['over_100', 'old_report']


def test_what_is_below_zero_and_whether_there_is_a_year_to_count_from():
    from unified import status
    assert [status.equity_below(n, a) for n, a in ((-1, 5), (5, -1), (5, 5), (None, -1), (None, None))] == [True, 'average', False, 'average', False]
    assert status.judge('roe', None, negative_equity='average')['marks'] == ['negative_average']
    assert status.judge('pe', None, period=False)['status'] == 'no_period' and status.judge('er', None, period=False)['status'] == 'no_data'
