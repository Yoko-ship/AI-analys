"""The record of an issuer's twelve months (ТЗ §2-§5): which period, which balance, what is said."""
from datetime import date

import pytest

from server.catalog import issuer_twelve

TODAY = date(2026, 12, 26)


def raw(**kw):
    return {'end': '2026-09-30', 'annual': False, 'flows': {}, 'points': {}, 'refuted': [], **kw}


def row(equity_end, funding_end=159_716_360.0):
    """TGMQ's own row, thousands: last year's nine months were never filed."""
    return {'year': 2026, 'quarter': 3, 'net_income': -12_508_126.0,
            'balance': {'equity_end': equity_end, 'assets_end': 159_716_360.0, 'funding_end': funding_end},
            'annual': {'year': 2025, 'net_income': -5_886_619.0}}


@pytest.mark.parametrize('equity,funding,said', [
    (-27_053_601.0, 159_716_360.0, 'negative_equity'),
    (27_053_601.0, 159_716_360.0, 'no_data'),
    # The row's own balance is 25% apart: its equity proves nothing.
    (-27_053_601.0, 120_000_000.0, 'no_data'),
])
def test_negative_equity_is_said_when_the_last_full_year_stands(equity, funding, said):
    got = issuer_twelve.record('industry', raw(), row(equity, funding), {}, TODAY)
    assert got['base']['kind'] == 'last_year' and got['metrics']['roe']['status'] == said


def test_a_balance_the_columns_refuse_stays_a_report_error():
    """KVTS: the market's row has an equity, the statement columns do not close."""
    fin = {**row(27_053_601.0), 'prior': {'year': 2025, 'quarter': 3, 'net_income': 4.0}}
    got = issuer_twelve.record('industry', raw(flows={'F2270': 5.0, 'F2010': 183_947.49}), fin, {}, TODAY)
    assert got['base']['kind'] == 'ttm'
    assert got['metrics']['roe']['status'] == 'report_error' and got['metrics']['roe']['refuted'] == 'balance'
    assert got['metrics']['nm']['value'] == pytest.approx(-10, abs=0.01)


@pytest.mark.parametrize('before,said', [(-900.0, 'negative_equity'), (900.0, 'ok')])
def test_a_negative_average_of_the_last_full_year_is_negative_equity(before, said):
    """UTGA 2023: equity is above zero at the year end, the average it is measured on is not."""
    years = {2024: {'eq': before}, 2025: {'eq': 100.0, 'roe': None if before < 0 else 3.0, 'roa': 1.0}}
    got = issuer_twelve.record('industry', raw(), row(27_053_601.0), years, TODAY)
    assert got['base'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    assert got['metrics']['roe']['status'] == said and got['metrics']['roa']['status'] == 'ok'
