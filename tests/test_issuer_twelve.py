"""The record of an issuer's twelve months (ТЗ §2-§5): which period, which balance, what is said."""
import json
from datetime import date
from pathlib import Path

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


def test_a_year_with_nothing_but_an_operating_profit_is_not_one_the_catalogue_draws():
    # Its amount beside the margin must not make a balance nobody read look refused.
    grid = {'keys': ['2024', '2025'], 'ytd': -1, 'n': 2, 'index': {'2024': 0, '2025': 1}}
    co = issuer_twelve.m.Issuer('AAA', 'industry', grid, {'F2010': [None, 150], 'F2030': [40, 60], 'F2100': [12, 18], 'F1480': [None, 110], 'F1400': [None, 220], 'F1770': [None, 110]})
    years = issuer_twelve.years_of(co)
    assert issuer_twelve._refused_ends(years, '2025-12-31', False) == []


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


@pytest.mark.parametrize('before,said', [(-900.0, 'negative_average'), (900.0, 'ok')])
def test_a_negative_average_of_the_last_full_year_is_said_as_such(before, said):
    """UTGA 2023: equity is above zero at the year end, the average it is measured on is not."""
    years = {2024: {'eq': before}, 2025: {'eq': 100.0, 'roe': None if before < 0 else 3.0, 'roa': 1.0}}
    got = issuer_twelve.record('industry', raw(), row(27_053_601.0), years, TODAY)
    assert got['base'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    assert got['metrics']['roe']['status'] == said and got['metrics']['roa']['status'] == 'ok'


# EBITDA of the twelve months: operating profit of these months and the growth of accumulated depreciation over them.
WEAR = {'2025-09-30': 5.0, '2025-12-31': 6.0, '2026-09-30': 9.0}
PRIOR = {'year': 2026, 'quarter': 3, 'net_income': 9_000.0, 'prior': {'year': 2025, 'quarter': 3, 'net_income': 4_000.0},
         'annual': {'year': 2025, 'net_income': 8_000.0}}


def ebitda(kind='industry', fin=PRIOR, **kw):
    return issuer_twelve.record(kind, raw(**{'flows': {'F2100': 18.0, 'F2010': 130.0, 'F2270': 13.0}, 'wear': WEAR, **kw}), fin, {}, TODAY).get('ebitda')


def test_ebitda_covers_the_same_twelve_months_as_revenue():
    """UZTL: revenue ran to September 2026 and EBITDA beside it was of 2025."""
    got = ebitda()
    assert got['value'] == pytest.approx(22.0), '18 + (9 − 5): since last September, not since the new year'
    assert got['margin'] == pytest.approx(22 / 130 * 100)
    assert ebitda(flows={'F2100': 18.0, 'F2010': 0.0, 'F2270': 13.0}) == {'value': pytest.approx(22.0), 'margin': None}


@pytest.mark.parametrize('case', [
    {'wear': {k: v for k, v in WEAR.items() if k != '2025-09-30'}},
    {'wear': {k: v for k, v in WEAR.items() if k != '2026-09-30'}},
    {'wear': {**WEAR, '2026-09-30': 4.0}},  # assets written off
    {'held': {'2025': ['F2100']}},  # a check took the operating profit off
    {'flows': {'F2010': 130.0, 'F2270': 13.0}},
    {'fin': {**PRIOR, 'prior': None}, 'flows': {}},  # the last full year stands for the twelve months
    {'kind': 'bank', 'flows': {'NP': 13.0}},
])
def test_no_ebitda_without_every_part_of_it(case):
    assert ebitda(**case) is None


def test_a_record_of_inputs_read_before_depreciation_was_kept_has_no_ebitda():
    got = issuer_twelve.record('industry', raw(flows={'F2100': 18.0, 'F2010': 130.0, 'F2270': 13.0}), PRIOR, {}, TODAY)
    assert got['base']['kind'] == 'ttm' and got.get('ebitda') is None


def test_depreciation_is_read_at_the_quarter_ends_whose_balance_adds_up():
    keys = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30']
    cells = lambda values: {k: v if isinstance(v, dict) else {'value': v, 'quality': 'valid'} for k, v in zip(keys, values) if v is not None}
    line = lambda code, *values: {'id': code, 'cells': cells(values)}
    quarters = {'columns': [{'key': k, 'basis': 'asof'} for k in keys], 'rows': [
        line('F1:400', *[100_000] * 7), line('F1:480', *[60_000] * 7), line('F1:770', 40_000, 20_000, *[40_000] * 5),  # June 2025: 20% apart
        line('F1:011', 4_000, 4_500, 5_000, 6_000, None, 8_000, 9_000),
        line('F1:021', None, None, None, 500, 500, {'value': 700, 'quality': 'blocked', 'reason': 'SOURCE_ASSET_SUBTOTAL_MISMATCH'}, 1_000)]}
    full = {'columns': [{'key': 'asof:2026-09-30'}, {'key': '2025'}], 'rows': []}
    got = issuer_twelve.read('X', 'industry', full, lambda *a, **k: quarters)
    # No amortisation line counts as none; one a check refused is not «none» (June 2026), and no line 011 is no figure (March 2026).
    assert got['wear'] == {'2025-03-31': 4.0, '2025-09-30': 5.0, '2025-12-31': 6.5, '2026-09-30': 10.0}
    assert set(got['points']) == {'A', 'E'}, 'the averages read their own lines only'


# --------------------------------------------- revenue growth of an unfinished year
# December 2026: «Рост выручки» was blank in the latest column of every enterprise, for growth was struck on whole years alone.
REAL = json.loads((Path(__file__).parent / 'fixtures' / 'catalog_issuer_twelve.json').read_text(encoding='utf-8'))


@pytest.mark.parametrize('ticker,said', [('ABKZ', 16.1163), ('CBSK', 3.6411), ('AGMKP', 35.1965), ('UZAS', 24.6627)])
def test_revenue_of_an_unfinished_year_grows_from_the_same_months_of_last_year(ticker, said):
    got = issuer_twelve.record('industry', REAL[ticker]['read'], REAL[ticker]['row'], {}, TODAY)['growth']
    assert got == {'value': pytest.approx(said, abs=1e-3), 'end': '2026-09-30', 'base_end': '2025-09-30', 'reason': None}


def _sales(now=120.0, before=100.0, quarter=3, **kw):
    return {'year': 2026, 'quarter': quarter, 'revenue': now, 'net_income': 1.0, 'annual': {'year': 2025, 'revenue': 150.0, 'net_income': 9.0},
            'prior': {'year': 2025, 'quarter': quarter, 'revenue': before, 'net_income': 2.0}, **kw}


def _grown(fin, **kw):
    return issuer_twelve.record('industry', raw(**kw), fin, {}, TODAY)['growth']


@pytest.mark.parametrize('quarter,end,base', [(1, '2026-03-31', '2025-03-31'), (2, '2026-06-30', '2025-06-30'), (3, '2026-09-30', '2025-09-30')])
def test_any_part_of_a_year_is_set_against_the_same_part(quarter, end, base):
    assert _grown(_sales(quarter=quarter), end=end) == {'value': pytest.approx(20), 'end': end, 'base_end': base, 'reason': None}


def test_growth_needs_the_two_periods_alone():
    """AGMKP, UZMK: the last year's own revenue is refused or missing, the nine months of both years are not."""
    assert _grown(_sales(annual=None))['value'] == pytest.approx(20)
    assert _grown(_sales(annual={'year': 2025, 'revenue': None, 'net_income': 9.0}), held={'2025': ['F2010']})['value'] == pytest.approx(20)


@pytest.mark.parametrize('fin,kw,why', [
    (None, {}, 'no_prior'),
    (_sales(prior=None), {}, 'no_prior'),
    (_sales(before=None), {}, 'no_prior'),
    (_sales(prior={'year': 2025, 'quarter': 2, 'revenue': 100.0}), {}, 'no_prior'),
    (_sales(), {'end': '2026-06-30'}, 'no_prior'),
    (_sales(before=0.0), {}, 'zero'),
    (_sales(before=-5.0), {}, 'negative'),
    (_sales(now=100.0, before=1.0), {}, 'tiny'),
    (_sales(prior={'year': 2025, 'quarter': 3, 'revenue': 150.0, 'net_income': 9.0}), {}, 'prior_refused'),
    (_sales(before=151.0), {}, 'prior_refused'),
    (_sales(now=None), {}, 'line'),
    (_sales(), {'held': {'2026-09-30': ['F2010']}}, 'line'),
])
def test_a_growth_that_cannot_be_struck_says_which_side_is_lacking(fin, kw, why):
    got = _grown(fin, **kw)
    assert (got['value'], got['reason']) == (None, why)


def test_a_bank_and_a_whole_year_have_no_growth_of_their_own():
    assert issuer_twelve.record('bank', REAL['HMKB']['read'], REAL['HMKB']['row'], {}, TODAY)['growth'] is None
    assert _grown(_sales(), end='2025-12-31', annual=True) is None


# --------------------------------------------- figures on the amount a refused line files
# December 2026: UZMK's P/E, ROE, ROA and net margin were blank because its profit of 2025 does not follow from its own lines.
def _uzmk(**kw):
    """The market's row of UZMK, thousands (Openinfo annual 6187, quarter 19077)."""
    return {'year': 2026, 'quarter': 3, 'revenue': 5_430_335_106.0, 'net_income': 591_932_505.0,
            'annual': {'year': 2025, 'quarter': 0, 'period_months': 12, 'revenue': 6_095_213_275.0, 'net_income': 284_061_318.0},
            'prior': {'year': 2025, 'quarter': 3, 'revenue': 4_653_016_516.0, 'net_income': 188_850_389.0}, **kw}


HALVES = {'E': {'2025-09-30': 6_000_000.0, '2026-09-30': 6_630_896.0}, 'A': {'2025-09-30': 13_000_000.0, '2026-09-30': 13_940_896.0}}


def _recorded(ticker='UZMK', fin=None, reason=None, **kw):
    """The record of an issuer whose recorded statement table has a refused line."""
    import copy

    from server.metrics import base
    from tests import test_catalog_issuer_view as pages
    table = copy.deepcopy(getattr(pages, ticker))
    for line in table['rows'] if reason else ():
        for cell in line['cells'].values():
            if cell.get('quality') == 'blocked':
                cell['reason'] = reason
    return base.record_of(pages.recorded(ticker, table), raw(points=HALVES, **kw), fin or _uzmk())


@pytest.fixture
def on_the_day(monkeypatch):
    from server.metrics import base
    monkeypatch.setattr(base, 'today', lambda: TODAY)


def test_a_refused_profit_is_counted_as_filed_apart_from_the_figures(on_the_day):
    got = _recorded()
    filed = got['as_filed']
    assert filed['flows']['np']['value'] == pytest.approx(284_061.318 + 591_932.505 - 188_850.389)
    assert filed['flows']['np']['why'] == [{'line': 'F2270', 'period': '2025-12-31', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]
    assert filed['metrics']['nm']['value'] == pytest.approx(9.9984, abs=1e-3)
    assert filed['metrics']['roe']['value'] == pytest.approx(687_143.434 / 6_315_448 * 100)
    assert filed['metrics']['roa']['value'] == pytest.approx(687_143.434 / 13_470_448 * 100)
    # What it was struck on, for the calculation shown beside it.
    assert filed['flows']['np']['parts'] == pytest.approx([284_061.318, 591_932.505, 188_850.389])
    assert filed['used'] == pytest.approx({'np': 687_143.434, 'rev': 6_872_531.865, 'E': 6_315_448, 'A': 13_470_448})
    # What every table, median and export reads is as it was.
    assert got['refused_flows'] and got['flows']['np'] is None
    for k in ('nm', 'roe', 'roa'):
        assert (got['metrics'][k]['value'], got['metrics'][k]['status']) == (None, 'report_error')


def test_a_refused_line_of_the_latest_report_is_replaced_in_the_same_way(on_the_day):
    """QZSM, nine months of 2026: 6 403 562 before tax, no tax, 4 691 715 net."""
    fin = _uzmk(revenue=682_158_199.0, net_income=4_691_715.0, annual={'year': 2025, 'revenue': 1_120_000_000.0, 'net_income': 1_019_000.0},
                prior={'year': 2025, 'quarter': 3, 'revenue': 800_000_000.0, 'net_income': 900_000.0})
    flow = _recorded('QZSM', fin)['as_filed']['flows']['np']
    assert flow['value'] == pytest.approx(1_019 + 4_691.715 - 900) and flow['why'][0]['period'] == '2026-09-30'


@pytest.mark.parametrize('case', [
    {'reason': 'CONFLICTING_SOURCE_VALUES'},  # two filings differ: no amount is the filed one
    {'mixed_months': True},  # what is taken off is not last year's period
])
def test_no_profit_as_filed_without_a_sure_amount_or_period(on_the_day, case):
    got = _recorded(**case)
    assert got['base']['kind'] == 'ttm' and 'np' not in ((got['as_filed'] or {}).get('flows') or {})


@pytest.mark.parametrize('prior', [
    None,
    {'year': 2025, 'quarter': 2, 'net_income': 1.0, 'revenue': 1.0},
    {'year': 2025, 'quarter': 3, 'revenue': 6_095_213_275.0, 'net_income': 284_061_318.0},  # the whole year in the column
])
def test_the_refused_year_itself_is_shown_as_filed_where_it_stands_for_the_months(on_the_day, prior):
    got = _recorded(fin=_uzmk(prior=prior))
    assert got['base'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    assert got['as_filed']['flows']['np']['value'] == pytest.approx(284_061.318), 'never the year and part of the next one'
    assert got['as_filed']['metrics']['nm']['value'] == pytest.approx(284_061.318 / 6_095_213.275 * 100)


def test_a_balance_that_does_not_add_up_gives_no_return_as_filed(on_the_day):
    from server.metrics import base
    from tests import test_catalog_issuer_view as pages
    got = base.record_of(pages.recorded('UZMK', pages.UZMK), raw(), _uzmk())['as_filed']
    assert set(got['metrics']) == {'nm'}


def test_a_sound_report_and_a_bank_have_nothing_as_filed():
    assert issuer_twelve.record('industry', REAL['CBSK']['read'], REAL['CBSK']['row'], {}, TODAY).get('as_filed') is None
    held = {**REAL['HMKB']['read'], 'held': {'2025': ['NP']}}
    cell = {'NP': {'2025': {'v': 5.0, 'reason': 'LINE_CHECK_FAILED'}}}
    assert issuer_twelve.record('bank', held, REAL['HMKB']['row'], {}, TODAY, filed=cell).get('as_filed') is None


@pytest.mark.parametrize('annual,end', [(True, '2025-12-31'), (False, '2026-09-30')])
def test_a_full_year_as_filed_stands_on_its_own_average(annual, end):
    """The year itself is the latest report, or stands for twelve months that cannot be put together."""
    years = {2024: {'eq': 5_900.0, 'as': 12_000.0, 'np': 348.0}, 2025: {'np': None, 'rev': 6_095.0, 'eq': 6_100.0, 'as': 14_000.0}}
    fin = {'year': 2025, 'quarter': 0, 'net_income': 284_000.0} if annual else {'year': 2026, 'quarter': 3, 'net_income': 5.0, 'annual': {'year': 2025, 'net_income': 284_000.0}}
    cell = {'F2270': {'2025': {'v': 284.0, 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}}}
    got = issuer_twelve.record('industry', raw(end=end, annual=annual, held={'2025': ['F2270']}), fin, years, TODAY, filed=cell)
    assert got['base']['year'] == 2025 and got['metrics']['roe']['value'] is None
    said = {k: x['value'] for k, x in got['as_filed']['metrics'].items()}
    assert said == {'nm': pytest.approx(284 / 6_095 * 100), 'roe': pytest.approx(284 / 6_000 * 100), 'roa': pytest.approx(284 / 13_000 * 100)}
    assert got['as_filed']['used'] == {'np': 284.0, 'rev': 6_095.0, 'E': 6_000.0, 'A': 13_000.0} and got['year_average'] == {'E': 6_000.0, 'A': 13_000.0}


def test_the_rules_for_a_shown_figure_hold_for_one_as_filed():
    cell = {'F2270': {'2025': {'v': 90.0, 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}}}
    fin = _uzmk(revenue=20.0, net_income=30.0, annual={'year': 2025, 'revenue': 25.0, 'net_income': 90.0}, prior={'year': 2025, 'quarter': 3, 'revenue': 18.0, 'net_income': 10.0})
    kw = dict(held={'2025': ['F2270']}, points={'E': {'2026-09-30': 9.0}, 'A': {'2026-09-30': 900.0}})
    now = lambda today: issuer_twelve.record('industry', raw(**kw), fin, {}, today, filed=cell)['as_filed']['metrics']
    assert 'nm' not in now(TODAY), 'a percentage beyond 300 compares nothing'
    assert now(TODAY)['roa']['marks'] == [] and now(date(2028, 6, 1))['roa']['marks'] == ['old_report']


def test_months_that_are_not_last_years_are_named_for_the_figure_as_filed():
    part = lambda end, v: {'period_end': end, 'value': str(v), 'role': 'COMPARATIVE'}
    ttm = {'value': '1', 'components': [part('2026-09-30', 9), part('2025-12-31', 100), part('2025-09-30', 200)]}
    full = {'columns': [{'key': 'asof:2026-09-30'}, {'key': '2025'}], 'rows': [{'id': 'F2:010', 'cells': {'ttm:2026-09-30': ttm}}]}
    got = issuer_twelve.read('X', 'industry', full, lambda *a, **k: {'columns': [], 'rows': []})
    assert got['flows'] == {} and got['mixed_months'] is True
