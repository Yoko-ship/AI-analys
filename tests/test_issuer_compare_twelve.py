"""ТЗ «единый расчёт» §7: «Аналоги» и медианы compare one and the same twelve months."""
import re
from pathlib import Path

import pytest

from server.catalog import issuer_compare as c, issuer_model as m, usd_rates
from unified.metrics import BANK

GRID = {'keys': ['2024', '2025', 'asof:2026-09-30'], 'ytd': 2, 'months': 9, 'ytdDate': '2026-09-30', 'n': 3,
        'index': {'2024': 0, '2025': 1, 'asof:2026-09-30': 2}}


def issuer(ticker, roe, *, kind='ttm', end='2026-09-30', marks=(), record=True, ebitda=(22.0, 22 / 130 * 100)):
    lines = {'F2010': [100, 150, 90], 'F2270': [10, 15, 9], 'F2030': [40, 60, 33], 'F2100': [12, 18, 10], 'F1400': [200, 220, 230], 'F1480': [100, 110, 120],
             'F1770': [100, 110, 110], 'F1011': [5, 7, None], 'F1021': [0, 0, None]}
    co = m.Issuer(ticker, 'industry', GRID, lines)
    if record:
        year = int(end[:4])
        co.twelve = {'end': '2026-09-30', 'base': {'kind': kind, 'year': year, 'end': end}, 'flows': {'rev': 130.0, 'gp': 52.0, 'op': 16.0, 'np': 13.0} if kind == 'ttm' else {},
                     'metrics': {'roe': {'value': roe, 'status': marks[0] if marks else 'ok', 'marks': list(marks)}, 'nm': {'value': 10.0, 'status': 'ok', 'marks': []}}}
        if kind == 'ttm' and ebitda:
            co.twelve['ebitda'] = dict(zip(('value', 'margin'), ebitda))
    return co


def view(me, *others):
    group = {x.ticker: x for x in (me, *others)}
    return c.compare_view(me, 's', group, dict.fromkeys(group, 's'), {'AAA': {'pe': 9.0}, 'BBB': {'pe': 5.0}, 'CCC': {'pe': 7.0}})


def test_an_unfinished_year_is_compared_over_the_twelve_months():
    v = view(issuer('AAA', 12.0), issuer('BBB', 8.0), issuer('CCC', 10.0))
    assert v['sel'][2]['year'] == 2 and v['live'] == 2
    row = v['sel'][2]['pools']['all']['rows']
    assert (row['roe']['mv'], row['roe']['pmed'], row['pe']['mv']) == (12.0, 10.0, 9.0)
    me = v['years'][2]['at']['AAA']
    assert (me['rev'], me['np']) == (130.0, 13.0), 'the sums of the same twelve months, not of nine'
    assert (me['ebitda'], round(me['em'], 2)) == (22.0, 16.92), 'EBITDA of the months of the revenue beside it (UZTL)'
    assert me['rg'] == 50.0, 'growth exists for whole years only'
    full = v['years'][1]['at']['AAA']
    assert (full['ebitda'], full.get('marks') or {}) == (20, {}), 'a full year keeps its own'
    assert v['sel'][1]['year'] == 1, 'a full year still compares with that year'


def test_gross_and_operating_profit_stand_as_amounts_beside_their_margins():
    # UZTL, December 2026: «Валовая маржа, %» and «Опер. маржа, %» had no sums behind them.
    bare, loss = issuer('CCC', 10.0), issuer('DDD', 9.0)
    bare.twelve['flows'].update(gp=None)  # a line refused, or a form without a cost of sales
    bare.d['F2030'] = [40, None, 33]
    loss.twelve['flows'].update(op=-4.0)
    loss.d['F2100'] = [12, -6, 10]
    v = view(issuer('AAA', 12.0), issuer('BBB', 8.0, kind='last_year', end='2025-12-31'), bare, loss)
    at, year = v['years'][2]['at'], v['years'][1]['at']
    assert (at['AAA']['gp'], at['AAA']['op']) == (52.0, 16.0), 'of the twelve months, not of nine'
    assert (year['AAA']['gp'], year['AAA']['op']) == (60, 18), "a full year's own"
    for k, margin in (('gp', 'gm'), ('op', 'om')):
        assert year['AAA'][k] / year['AAA']['rev'] * 100 == year['AAA'][margin]
        assert at['BBB'][k] is None and at['BBB']['marks'][k] == {'value': None, 'status': 'other_period'}
        assert k not in (at['AAA'].get('marks') or {})
    assert at['CCC']['gp'] is None and year['CCC']['gp'] is None, 'a line that is not there is never a zero'
    assert (at['DDD']['op'], year['DDD']['op']) == (-4.0, -6), 'a loss keeps its sign'
    med = v['sel'][2]['peers']['all']['med']
    assert med['rev'] == 130.0 and not {'gp', 'op'} & set(med), 'the two amounts are read on «Прибыль и убыток», not among peers'


def test_an_amount_alone_opens_no_column_of_the_ratio_heat_map():
    co = issuer('AAA', 12.0)
    for line in ('F2010', 'F2270', 'F1400', 'F1480', 'F1770'):
        co.d[line] = [None, *co.d[line][1:]]
    assert view(co, issuer('BBB', 8.0))['sel'][2]['ys'] == [1, 2], 'gross and operating profit of 2024 are no ratios'


def test_a_peer_over_another_period_or_without_a_record_is_not_compared():
    v = view(issuer('AAA', 12.0), issuer('BBB', 8.0, kind='last_year', end='2025-12-31'), issuer('CCC', 10.0), issuer('DDD', 1.0, record=False))
    at = v['years'][2]['at']
    assert at['BBB']['roe'] is None and at['BBB']['marks']['roe'] == {'value': 8.0, 'status': 'other_period'}
    assert at['BBB']['rev'] is None and at['BBB']['marks']['rev']['status'] == 'other_period' and 'DDD' not in at


def test_a_peer_without_twelve_months_of_ebitda_shows_its_last_year_named_and_uncounted():
    v = view(issuer('AAA', 12.0), issuer('BBB', 8.0, ebitda=None), issuer('CCC', 10.0, ebitda=(40.0, 30.0)), issuer('DDD', 9.0, end='2026-06-30'), issuer('EEE', 9.0, ebitda=(31.0, 24.0)))
    at, year = v['years'][2]['at'], {'status': 'other_period', 'year': 2025}
    for t in ('BBB', 'DDD'):  # DDD: its twelve months end in June
        assert at[t]['ebitda'] is None and at[t]['em'] is None
        assert at[t]['marks']['ebitda'] == {**year, 'value': 20}
        assert at[t]['marks']['em'] == {**year, 'value': 20 / 150 * 100}
    assert at['DDD']['marks']['rev'] == {'value': None, 'status': 'other_period'} and at['DDD']['marks']['roe']['value'] == 9.0
    assert v['sel'][2]['peers']['all']['med']['ebitda'] == 31.0, 'the median is of the three over these months'
    assert 'ebitda' not in (at['AAA'].get('marks') or {})


def test_no_ebitda_of_either_period_is_a_plain_gap():
    co = issuer('BBB', 8.0, ebitda=None)
    co.d['F1011'] = [5, 4, None]  # written off within 2025
    row = view(issuer('AAA', 12.0), co)['years'][2]['at']['BBB']
    assert row['ebitda'] is None and row['em'] is None and not {'ebitda', 'em'} & set(row.get('marks') or {})


def test_an_issuer_whose_last_full_year_stands_is_compared_on_that_year():
    v = view(issuer('AAA', 12.0, kind='last_year', end='2025-12-31'), issuer('BBB', 8.0))
    assert v['sel'][2]['year'] == 1 and v['live'] == 1


def test_the_old_calculation_keeps_the_last_annual_period():
    v = view(issuer('AAA', 0, record=False), issuer('BBB', 0, record=False))
    assert v['sel'][2]['year'] == 1


def test_twelve_month_sums_take_the_average_rate_of_their_twelve_months(monkeypatch):
    monkeypatch.setattr(usd_rates, 'today', lambda: __import__('datetime').date(2026, 12, 25))
    _, months = usd_rates._dates('ttm:2026-09-30')
    assert (len(months), months[0], months[-1]) == (12, '2025-10-31', '2026-09-30')
    v = view(issuer('AAA', 12.0), issuer('BBB', 8.0, ebitda=None))
    rates = [{'flow': 1, 'stock': 1}, {'flow': 4, 'stock': 2}, {'flow': 5, 'stock': 10, 'flow12': 13}]
    at = c.convert_compare(v, rates)['years'][2]['at']
    me, last = at['AAA'], at['BBB']['marks']
    assert (me['rev'], me['ebitda'], me['eq']) == (10.0, 22 / 13, 12.0)
    assert (me['gp'], me['op']) == (4.0, 16 / 13)
    full = c.convert_compare(v, rates)['years'][1]['at']['AAA']
    assert (full['gp'], full['op']) == (15, 4.5), 'a full year at its own average rate'
    assert last['ebitda']['value'] == 5.0, 'an amount of 2025 at the average rate of 2025'
    assert last['em']['value'] == 20 / 150 * 100 and v['years'][2]['at']['BBB']['marks']['ebitda']['value'] == 20


def test_a_price_multiple_is_compared_over_the_same_twelve_months_too():
    group = {x.ticker: x for x in (issuer('AAA', 12.0), issuer('BBB', 8.0, kind='last_year', end='2025-12-31'), issuer('CCC', 10.0), issuer('DDD', 9.0))}
    row = lambda pe, end: {'pe': pe, 'pb': 1.0, 'unified': {'pe_end': end}}
    market = {'AAA': row(9.0, '2026-09-30'), 'BBB': row(5.0, '2025-12-31'), 'CCC': row(7.0, '2026-09-30'), 'DDD': row(20.0, '2026-09-30')}
    v = c.compare_view(group['AAA'], 's', group, dict.fromkeys(group, 's'), market)
    at = v['years'][2]['at']
    assert at['BBB']['pe'] is None and 'ep' not in at['BBB'] and at['BBB']['pb'] == 1.0
    assert at['BBB']['marks']['pe'] == {'value': 5.0, 'status': 'other_period'}
    pe = v['sel'][2]['pools']['all']['rows']['pe']
    assert (pe['mv'], pe['pmed']) == (9.0, 9.0), 'the median is of the three over the same months'
    # An issuer on its full year is compared with the others of that year.
    own = c.compare_view(group['BBB'], 's', group, dict.fromkeys(group, 's'), market)
    y = own['years'][own['live']]['at']
    assert y['BBB']['pe'] == 5.0 and y['AAA']['marks']['pe']['status'] == 'other_period'


def test_a_multiple_missing_for_want_of_a_line_does_not_blame_the_price():
    group = {x.ticker: x for x in (issuer('AAA', 12.0), issuer('BBB', 8.0), issuer('CCC', 10.0))}
    blank = lambda code: {'pe': 9.0, 'pb': None, 'metric_reasons': {'pb': {'code': code}}}
    at = c.compare_view(group['AAA'], 's', group, dict.fromkeys(group, 's'), {'AAA': blank('MISSING_FINANCIALS'), 'BBB': blank('PRICE_UNAVAILABLE'), 'CCC': {'pb': 1.0}})['years'][2]['at']
    assert at['AAA']['marks']['pb'] == {'value': None, 'status': 'no_data'} and 'pb' not in (at['BBB'].get('marks') or {}) and at['CCC']['pb'] == 1.0


def test_growth_of_the_unfinished_year_is_drawn_and_judged_against_nothing():
    """December 2026: the latest «Рост выручки» was blank for every enterprise. Nine months against
    nine months stand in the cell; the comparison stays with the same whole year for everyone."""
    plain = view(issuer('AAA', 12.0), issuer('BBB', 8.0), issuer('CCC', 10.0))
    group = [issuer(t, roe) for t, roe in (('AAA', 12.0), ('BBB', 8.0), ('CCC', 10.0))]
    for co in group:
        co.twelve['growth'] = {'value': 16.1, 'end': '2026-09-30', 'base_end': '2025-09-30', 'reason': None}
    grown = view(*group)
    rg, was = grown['sel'][2]['self']['rg'], plain['sel'][2]['self']['rg']
    assert was['hv'] == [None, 50.0, None] and rg['hv'] == [None, 50.0, 16.1]
    assert rg['heat'][2] is None
    assert {k: rg[k] for k in ('med', 'heat', 'trend')} == {k: was[k] for k in ('med', 'heat', 'trend')}
    grown['sel'][2]['self'].pop('rg'), plain['sel'][2]['self'].pop('rg')
    assert grown['sel'][2] == plain['sel'][2] and grown['years'] == plain['years'], 'peers, ranks and matches are those of the whole years'
    assert grown['years'][2]['at']['AAA']['rg'] == 50.0


def test_the_sign_beside_growth_of_part_of_a_year_does_not_speak_of_the_year_before():
    """UZAS, December 2026: 24.7 for nine months stood beside a red ▼ worked out for 2025 (−5.7 after −17.5 and 15.6)."""
    keys = [str(y) for y in range(2021, 2026)] + ['asof:2026-09-30']
    grid = {'keys': keys, 'ytd': 5, 'months': 9, 'ytdDate': '2026-09-30', 'n': 6, 'index': {k: i for i, k in enumerate(keys)}}

    def signs(value):
        co = m.Issuer('AAA', 'industry', grid, {'F2010': [100, 131.5, 108.5, 125.4, 118.3, 90], 'F2270': [10, 12, 11, 12, 11, 9]})
        co.twelve = {'end': '2026-09-30', 'base': {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}, 'flows': {}, 'metrics': {},
                     'growth': {'value': value, 'end': '2026-09-30', 'base_end': '2025-09-30', 'reason': None if value else 'no_prior'}}
        return {sel: c._self_rows(co, sel, c.MX)[1]['rg']['trend'] for sel in (4, 5)}
    assert signs(24.7) == {4: 'dn', 5: None}, 'the chosen full year keeps its own sign'
    assert signs(None) == {4: 'dn', 5: 'dn'}, 'with a dash for the nine months 2025 is the last value of the row'


def test_one_median_stands_everywhere_and_from_three_companies_only():
    """Kvarts, December 2026: P/E 43.4 on the card and 7.03 in the table under it."""
    v = view(issuer('AAA', 12.0), issuer('BBB', 8.0), issuer('CCC', 10.0))
    entry = v['sel'][2]
    for k, usual in (('roe', 10.0), ('pe', 7.0)):
        assert entry['pools']['all']['rows'][k]['pmed'] == entry['peers']['all']['med'][k] == entry['peers']['all']['cards'][k]['med'] == usual, 'with the company itself in it'
        assert entry['pools']['same']['rows'][k]['pmed'] == entry['peers']['same']['med'][k] == entry['peers']['same']['cards'][k]['med'] == usual
    assert entry['peers']['all']['cards']['roe']['p'] == 100.0, 'the place is against the others'
    entry = view(issuer('AAA', 12.0), issuer('BBB', 8.0), issuer('CCC', 10.0, marks=('old_report',)))['sel'][2]
    row, card = entry['pools']['all']['rows']['roe'], entry['peers']['all']['cards']['roe']
    assert row['mv'] == card['v'] == 12.0 and (row['pmed'], row['pp'], card['med'], card['p'], entry['peers']['all']['med']['roe']) == (None,) * 5, 'two figures are no usual level'


WHY = [{'line': 'F2270', 'period': '2026-09-30', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]


def refused(ticker, filed, marks=(), now=None):
    """An issuer whose profit a check refused: blank in the record, the figure on the filed amount beside it."""
    co = issuer(ticker, None)
    co.twelve['metrics'] = {'roe': now or {'value': None, 'status': 'report_error', 'marks': ['report_error'], 'refuted': 'line'}, 'nm': {'value': None, 'status': 'report_error', 'marks': ['report_error'], 'refuted': 'line'}}
    co.twelve['as_filed'] = {'flows': {'np': {'value': -4.0, 'why': WHY}}, 'metrics': {'roe': {'value': filed, 'marks': list(marks), 'why': WHY}}, 'used': {}}
    return co


def test_a_figure_on_a_refused_profit_is_the_markets_own_marked_and_counted_nowhere():
    """UzMED-lizing, December 2026: «Рынок» had a ROE of −37.63 with a sign, the catalogue a dash."""
    others = [issuer('BBB', 8.0), issuer('CCC', 10.0), issuer('DDD', 9.0)]
    for sound in (None, {'value': 5.0, 'status': 'sound_year', 'marks': ['sound_year'], 'refuted': 'line'}):  # the filed amount stands before an earlier year's, as on «Рынок»
        v = view(refused('AAA', -37.63, now=sound), *others)
        at, entry = v['years'][2]['at'], v['sel'][2]
        assert at['AAA']['roe'] is None and at['AAA']['marks']['roe'] == {'value': -37.63, 'status': 'as_filed', 'marks': ['as_filed'], 'why': [{'period': '2026-09-30', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]}
        assert at['AAA']['marks']['nm']['status'] == 'report_error', 'nothing filed to strike it on'
        assert entry['pools']['all']['rows']['roe'] == {'mv': None, 'pmed': 9.0, 'pp': None} and entry['peers']['all']['cards']['roe'] is None
    v = view(issuer('AAA', 12.0), refused('BBB', -37.63), *others[1:])
    assert v['years'][2]['at']['BBB']['marks']['roe']['value'] == -37.63 and v['sel'][2]['peers']['all']['med']['roe'] == 10.0, 'listed among the peers, out of their median'


def test_the_multiple_beside_it_comes_from_the_markets_row():
    filed = lambda value, marks=(): {'value': None, 'status': 'report_error', 'refuted': 'line', 'as_filed': {'value': value, 'marks': list(marks), 'why': WHY[:1]}}
    group = {x.ticker: x for x in (refused('AAA', 10.9), issuer('BBB', 8.0), issuer('CCC', 10.0), issuer('DDD', 9.0))}
    market = {t: {'pe': 5.0 + i, 'pb': 1.0} for i, t in enumerate(('BBB', 'CCC', 'DDD'))}
    marks = lambda pe: c.compare_view(group['AAA'], 's', group, dict.fromkeys(group, 's'), {**market, 'AAA': {'pe': None, 'marks': {'pe': pe}}})['years'][2]['at']['AAA']['marks']['pe']
    assert marks(filed(7.47)) == {'value': 7.47, 'status': 'as_filed', 'marks': ['as_filed'], 'why': [{'period': '2026-09-30', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]}
    assert marks(filed(170.0, ['over_100']))['marks'] == ['as_filed', 'over_100']
    assert (marks(filed(None, ['loss']))['value'], marks(filed(None, ['loss']))['status']) == (None, 'loss'), 'a loss of the filed amount is said in its word'
    assert marks({'value': None, 'status': 'report_error', 'refuted': 'line'})['status'] == 'report_error'


def test_the_own_page_draws_the_very_figure_its_comparison_does():
    from server.catalog import issuer_twelve
    co = refused('AAA', -37.63)
    assert issuer_twelve.drawn(co.twelve)['roe'] == {'value': -37.63, 'status': 'as_filed', 'marks': ['as_filed'], 'why': [{'period': '2026-09-30', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]}
    assert m.history(co)[2]['roe'] is None and co.twelve['metrics']['roe']['value'] is None, 'what is ranked, audited and averaged stays blank'


def test_a_full_year_that_stands_for_the_twelve_months_keeps_its_filed_figure_too():
    """UzMED-lizing's profit is of 2025, beside a balance of September 2026: the comparison is of that year's column."""
    co = refused('AAA', -37.63)
    co.twelve['base'] = {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    co.d['F2270'] = [10, None, None]
    v = view(co, issuer('BBB', 8.0), issuer('CCC', 10.0), issuer('DDD', 9.0))
    assert v['live'] == 1 and v['years'][1]['at']['AAA']['marks']['roe']['value'] == -37.63 and v['years'][1]['at']['AAA']['roe'] is None
    assert 'roe' not in (v['years'][0]['at']['AAA'].get('marks') or {}), 'no other year has it'
    v = view(issuer('BBB', 8.0, kind='last_year', end='2025-12-31'), co, issuer('CCC', 10.0))
    assert v['years'][1]['at']['AAA']['marks']['roe']['value'] == -37.63, 'listed among the peers of that year'


YEARS = ['2022', '2023', '2024', '2025', 'asof:2026-09-30']
LONG = {'keys': YEARS, 'ytd': 4, 'months': 9, 'ytdDate': '2026-09-30', 'n': 5, 'index': {k: i for i, k in enumerate(YEARS)}}


def bank(ticker, costs, twelve=None, gone=(), income=150):
    """A bank of 100 a year of operating income, so its costs are its cost-to-income. `twelve`
    is that of its twelve months; without one they cannot be assembled and 2025 stands for them (MCBA)."""
    part = [1, 1, 1, 1, .75]
    flow = lambda v: [None if i in gone else x * p for i, (x, p) in enumerate(zip(v if isinstance(v, list) else [v] * 5, part))]
    lines = {'A': [1000, 1100, 1200, 1300, 1400], 'L': [900, 980, 1060, 1140, 1220], 'E': [100, 120, 140, 160, 180], 'II': flow(income) if income else [None] * 5, 'IE': flow(80), 'NI': flow(50), 'NE': flow(20),
             'OPX': flow([*costs, costs[-1]]), 'NP': flow(20), 'CASH': [100, 110, 120, 130, 210], 'CBU': [0] * 5, 'IB': [0] * 5,
             'L7A': [700, 770, 840, 910, 980], 'RES': [20] * 5}
    co = m.Issuer(ticker, 'bank', LONG, lines)
    year = m.full_history(co)[3]
    metrics = {k: {'value': year[k], 'status': 'ok' if year[k] is not None else 'no_data', 'marks': [] if year[k] is not None else ['no_data']} for k in BANK}
    if twelve is not None:
        metrics['cir'] = {'value': twelve, 'status': 'ok', 'marks': []}
    co.twelve = {'end': '2026-09-30', 'base': {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'} if twelve is not None else {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'},
                 'flows': {}, 'metrics': metrics}
    return co


def banks(*group):
    return c.compare_view(group[0], 'bank', {x.ticker: x for x in group}, {}, {})


def test_a_bank_on_its_last_full_year_is_set_against_that_year_of_the_others():
    """Mikrokreditbank, December 2026: five points in the matrix of 9 months of 2026 and fourteen in that of 2025.
    Its profit is of 2025, the other banks' of twelve months to September, so most ratios had nobody to be set against."""
    v = banks(bank('AAA', [60, 50, 40, 55]), bank('BBB', [45, 45, 45, 45], 90.0), bank('CCC', [70, 70, 70, 70], 91.0), bank('DDD', [30, 30, 30, 30], 92.0, gone=(3,)))
    entry, year = v['sel'][4], v['sel'][3]
    row, own = entry['pools']['all']['rows'], year['pools']['all']['rows']
    assert (row['cir']['mv'], row['cir']['pmed'], row['cir']['of']) == (pytest.approx(55), pytest.approx(55), 3), '2025 beside 2025; DDD has no such year and is left out'
    assert row['cir']['pp'] == own['cir']['pp'] and row['cir']['pp']['gd'] == 50.0 and 'why' not in row['cir']
    assert 'of' not in row['liq'] and row['liq']['mv'] == 210 / 1400 * 100, 'a balance ratio stays with the latest balance'
    quad = {p['k']: p for p in entry['pools']['all']['quad']}
    assert quad['cir'] == {'k': 'cir', 'self': pytest.approx(100 / 3), 'peer': 50.0, 'lv': pytest.approx(55), 'last': 4, 'of': 3}, 'against 2022, 2023 and 2024, not against 2025 itself'
    assert {'cir', 'nis', 'roe', 'roa', 'er', 'liq'} <= set(quad) and 'of' not in quad['er']
    assert entry['of'] == 3 and {p['k']: p.get('of') for p in entry['overview']}['cir'] == 3
    assert all(x.get('of') == 3 for x in (*entry['pools']['all']['good'], *entry['pools']['all']['bad']) if x['k'] in BANK)


def test_interest_income_stands_in_the_matrix_beside_non_interest_income():
    """January 2027: «Непроц. доходы» had a point for every bank, its interest income had none (Mikrokreditbank)."""
    me, others = bank('AAA', [60, 50, 40, 55]), [bank('BBB', [45] * 4, 90.0), bank('CCC', [70] * 4, 91.0), bank('DDD', [30] * 4, 92.0)]
    v = banks(me, *others)
    on_year, year = ({p['k']: p for p in v['sel'][sel]['pools']['all']['quad']} for sel in (4, 3))
    assert {'yiea', 'nis'} <= set(on_year) and {'yiea', 'nis'} <= set(year)
    assert on_year['yiea']['of'] == 3 and on_year['yiea']['lv'] == pytest.approx(150 / 875 * 100), 'of 2025, to the average of 840 and 910'
    assert {k: on_year['yiea'][k] for k in ('self', 'peer', 'lv')} == {k: year['yiea'][k] for k in ('self', 'peer', 'lv')}, 'the very point of 2025'
    assert 'yiea' in {p['k'] for p in v['sel'][4]['overview']}
    assert v['coef']['chord'] == len(c.BSM) - 1, 'the round matrix counts it too, without equity to assets'
    # A bank whose report has no such line gets no point, and nothing in its place.
    entry = banks(bank('AAA', [60, 50, 40, 55], income=None), *others)['sel'][4]
    assert {p['k'] for p in entry['pools']['all']['quad']} >= {'er', 'liq'} and 'yiea' not in {p['k'] for p in entry['pools']['all']['quad']} and entry['pools']['all']['rows']['yiea']['mv'] is None


def test_the_page_asks_after_every_ratio_the_server_scores():
    """A ratio scored here and unknown to the page would be drawn by its code; one known there alone would be listed as missing for ever."""
    text = (Path(__file__).parents[1] / 'frontend/src/features/catalog/issuer/model.js').read_text(encoding='utf-8')
    for name, scored in (('SM', c.SM), ('BSM', c.BSM)):
        line = re.search(rf'^export const {name} = (.+);$', text, re.M)[1]
        assert [(k, int(d)) for k, d in re.findall(r"\['(\w+)', '[^']+', (-?1)\]", line)] == list(scored)


def test_the_year_that_stands_for_twelve_months_is_not_counted_twice_in_the_banks_own_history():
    cir = banks(bank('AAA', [60, 50, 40, 55]), bank('BBB', [45] * 4, 90.0), bank('CCC', [70] * 4, 91.0))['sel'][4]['self']['cir']
    assert cir['med'] == pytest.approx(52.5) and cir['trend'] == 'eq', 'usual of four years, 2025 among them once; 55 against 60, 50 and 40'


def test_twelve_months_are_still_compared_with_twelve_months_alone():
    group = lambda: (bank('BBB', [45] * 4, 90.0), bank('CCC', [70] * 4, 91.0), bank('DDD', [30] * 4, 92.0), bank('AAA', [60, 50, 40, 55]))
    entry = banks(*group())['sel'][4]
    row = entry['pools']['all']['rows']['cir']
    assert 'of' not in entry and (row['mv'], row['pmed']) == (90.0, 91.0) and 'of' not in row, 'AAA, of 2025, is not among them'
    assert all('of' not in p for p in (*entry['pools']['all']['quad'], *entry['overview']))
    table = banks(*reversed(group()))['years'][4]['at']
    assert table['BBB']['cir'] is None and table['BBB']['marks']['cir'] == {'value': 90.0, 'status': 'other_period'}, 'the table of «Аналоги» keeps the period each bank stands on'


def test_an_enterprise_on_an_older_year_is_compared_on_that_year_and_not_on_an_empty_one():
    """Bekobodsement: its profit is of 2024, there is no annual report of 2025, and that column was the one compared."""
    me = issuer('AAA', 12.0, kind='last_year', end='2024-12-31')
    for line in ('F2010', 'F2270', 'F2030', 'F2100'):
        me.d[line] = [me.d[line][0], None, me.d[line][2]]
    v = view(me, issuer('BBB', 8.0), issuer('CCC', 10.0))
    entry = v['sel'][2]
    rows = entry['pools']['all']['rows']
    assert (entry['year'], entry['of']) == (1, 0)
    assert (rows['nm']['mv'], rows['nm']['pmed'], rows['nm']['of']) == (10.0, 10.0, 0)
    assert rows['de']['mv'] == 1.0 and 'of' not in rows['de'], 'the balance of 2025 is there'
    assert entry['pools']['all']['chord']['members'] == ['AAA', 'BBB', 'CCC']
    entry['pools']['all']['rows']['pfx'] = {'mv': 10.0, 'pmed': 8.0, 'of': 0}
    rates = [{'flow': 2, 'stock': 1}, {'flow': 4, 'stock': 1}, {'flow': 5, 'stock': 1}]
    assert c.convert_compare(v, rates)['sel'][2]['pools']['all']['rows']['pfx'] == {'mv': 5.0, 'pmed': 4.0, 'of': 0}, 'at the rate of its own year'


def test_the_round_matrix_by_years_sets_no_year_against_itself():
    metrics = (('cir', -1), ('nis', 1), ('roe', 1), ('roa', 1), ('er', 1), ('liq', 1))
    own, other = bank('AAA', [60, 50, 40, 55]), bank('BBB', [45] * 4, 90.0)
    assert c.chord_years(own, 4, metrics)['members'] == [0, 1, 2, 3], 'the profit of 2025 stands in the last column too: 2025 speaks for both'
    assert c.chord_years(other, 4, metrics)['members'] == [0, 1, 2, 3, 4], 'twelve months are a period of their own'
