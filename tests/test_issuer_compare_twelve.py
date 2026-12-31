"""ТЗ «единый расчёт» §7: «Аналоги» и медианы compare one and the same twelve months."""
from server.catalog import issuer_compare as c, issuer_model as m, usd_rates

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
    assert (row['roe']['mv'], row['roe']['pmed'], row['pe']['mv']) == (12.0, 9.0, 9.0)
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
    v = view(issuer('AAA', 12.0), issuer('BBB', 8.0, ebitda=None), issuer('CCC', 10.0, ebitda=(40.0, 30.0)), issuer('DDD', 9.0, end='2026-06-30'))
    at, year = v['years'][2]['at'], {'status': 'other_period', 'year': 2025}
    for t in ('BBB', 'DDD'):  # DDD: its twelve months end in June
        assert at[t]['ebitda'] is None and at[t]['em'] is None
        assert at[t]['marks']['ebitda'] == {**year, 'value': 20}
        assert at[t]['marks']['em'] == {**year, 'value': 20 / 150 * 100}
    assert at['DDD']['marks']['rev'] == {'value': None, 'status': 'other_period'} and at['DDD']['marks']['roe']['value'] == 9.0
    assert v['sel'][2]['peers']['all']['med']['ebitda'] == 31.0, 'the median is of the two over these months'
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
    assert (pe['mv'], pe['pmed']) == (9.0, 13.5), 'the median is of the two over the same months'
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
