"""The added coefficients of the issuer page, struck on filed rows (Openinfo) and on the cases a filing rarely shows."""
import json
import re
from datetime import date
from pathlib import Path

import pytest

from server.catalog import coefficients as c, issuer_compare as cmp, issuer_forms, issuer_model as m, issuer_twelve
from server.metrics import base as unified

FIXTURES = Path(__file__).parent / 'fixtures'
TODAY = date(2026, 12, 31)


def filed(ticker, bs, pl):
    """The statement table of a real annual report: its opening column is the year before."""
    sheet = json.loads((FIXTURES / f'openinfo/{ticker}_2025_complete_rows.json').read_text(encoding='utf-8'))['sheets'][0]['source_rows']
    rows, form = {}, None
    for row in sheet:
        cells = row['cells']
        if 'форма № 1' in str(cells[0]) or 'форма № 2' in str(cells[0]):
            form = bs if '№ 1' in cells[0] else pl
        if not form or not re.fullmatch(r'\d{3,4}', str(cells[1] or '')):
            continue
        # Form 2 files income and expenses of a period in two columns; the site's table holds income less expenses,
        # so a cost has a minus (financial_columns.nsbu.flow_pair).
        before, now = cells[2:4] if form == bs else ((cells[2] or 0) - (cells[3] or 0), (cells[4] or 0) - (cells[5] or 0))
        rows.setdefault(f'{form}:{cells[1]}', {'2024': before, '2025': now})
    return rows


def table(template, rows, keys=('2024', '2025')):
    return {'template': template, 'columns': [{'key': k} for k in keys],
            'rows': [{'id': line, 'cells': {k: ({'value': v} if not isinstance(v, dict) else v) for k, v in cells.items()}} for line, cells in rows.items()]}


def struck(template, rows, keys=('2024', '2025'), quarters=None, fin=None, today=TODAY, ticker='AAAA'):
    """{period: {'v', 'say', …}} as the record of the issuer carries them."""
    full = table(template, rows, keys)
    raw = issuer_twelve.read(ticker, template, full, lambda *a, **kw: quarters or {'columns': [], 'rows': []})
    kind, slots = issuer_forms.drawn_kind(template), [k for k in keys if not k.startswith('ttm:')]
    lines = issuer_forms.as_drawn(template, {line: [cells.get(k) for k in slots] for line, cells in rows.items()})
    co = m.issuer(ticker, kind, slots, lines)
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(unified, 'today', lambda: today)
        patch.setattr(unified.deductions, 'of', lambda *a: None)
        co.twelve = unified.record_of(co, raw, fin)
    co.template = template
    return co, co.twelve['coef']['rows']


def test_a_leasing_company_on_its_filed_2025_report():
    _, rows = struck('leasing', filed('uzal', 'F1', 'F2'))
    v = rows['2025']['v']
    assert v['port'] == pytest.approx(7_121_878.7, rel=1e-6) and v['pgr'] == pytest.approx(72.1, abs=.05)
    assert v['pyld'] == pytest.approx(12.3, abs=.05) and v['cod'] == pytest.approx(13.4, abs=.05)
    assert v['nlm'] == pytest.approx(2.7, abs=.05) and v['lci'] == pytest.approx(84.5, abs=.05)
    assert v['dte'] == pytest.approx(4.34, abs=.005) and v['lic'] == pytest.approx(1.06, abs=.005) and v['pdb'] == pytest.approx(1.49, abs=.005)
    assert not set(v) & {'roic', 'clq', 'nde'}, 'an enterprise\'s coefficients are not a leasing company\'s'


def test_an_insurer_on_its_filed_2025_report():
    _, rows = struck('insurance', filed('kfsk', 'INSURANCE_BS', 'INSURANCE_PL'))
    v = rows['2025']['v']
    assert v['comb'] == pytest.approx(99.3, abs=.05) and v['cinc'] == pytest.approx(71.6, abs=.05) and v['exr'] == pytest.approx(27.7, abs=.05)
    assert v['iyld'] == pytest.approx(22.6, abs=.05) and v['invr'] == pytest.approx(.94, abs=.005)
    assert v['rese'] == pytest.approx(259436970.5 / 256692978.03) and v['ince'] == pytest.approx(418452510 / 256692978.03)
    assert v['ret'] == pytest.approx(20272484.64 / 256692978.03 * 100)


def test_an_enterprise_on_its_filed_2025_report():
    _, rows = struck('industry', filed('uztl', 'F1', 'F2'))
    v = rows['2025']['v']
    ready = 28021846 + 248388016
    assert v['clq'] == pytest.approx((ready + 1529232185 + 889252507) / 4454606112)
    assert v['qlq'] == pytest.approx((ready + 1529232185) / 4454606112) and v['alq'] == pytest.approx(ready / 4454606112)
    debt = 5628836416 + 1936822167
    assert v['debt'] == pytest.approx(debt / 1000) and v['ndebt'] == pytest.approx((debt - ready) / 1000)
    assert v['pfx'] == pytest.approx((742054818 - 910781909 + 1044050016) / 1000), 'currency losses are an expense: added back'
    before = 2487194911 + 5841557424 + 1291419395
    assert v['roic'] == pytest.approx(1431367549 * (590906080 / 742054818) / ((3030753112 + debt + before) / 2) * 100)
    assert v['npg'] == pytest.approx((590906080 / 41629721 - 1) * 100), 'the page prints it as «×14,2»'


ENTERPRISE = {
    'F2:010': 1000.0, 'F2:030': 300.0, 'F2:100': 100.0, 'F2:150': 10.0, 'F2:180': -20.0, 'F2:200': -30.0, 'F2:240': 80.0, 'F2:270': 60.0,
    'F1:011': 50.0, 'F1:021': 0.0, 'F1:140': 200.0, 'F1:210': 100.0, 'F1:320': 40.0, 'F1:370': 10.0, 'F1:390': 400.0, 'F1:400': 1000.0, 'F1:410': 100.0, 'F1:450': 300.0,
    'F1:480': 600.0, 'F1:570': 100.0, 'F1:580': 0.0, 'F1:600': 300.0, 'F1:730': 50.0, 'F1:740': 0.0, 'F1:750': 0.0, 'F1:770': 400.0}


def made_up(last=None, first=None, template='industry', base=ENTERPRISE):
    """Two years alike, but for what is given; accumulated depreciation grows by 20. Thousands."""
    a, b = {**base, **(first or {})}, {**base, **({'F1:011': base['F1:011'] + 20} if 'F1:011' in base else {}), **(last or {})}
    return struck(template, {line: {'2024': a[line], '2025': b[line]} for line in base if not (a[line] is None and b[line] is None)})


@pytest.mark.parametrize('first,last,value,word', [
    ({'F2:270': -5.0}, {}, None, 'to_profit'), ({}, {'F2:270': -5.0}, None, 'now_loss'), ({'F2:270': 0.0}, {}, None, 'zero_base'), ({'F2:270': 50.0}, {}, 20.0, None)])
def test_profit_growth_from_or_into_a_loss_is_said_in_words(first, last, value, word):
    _, rows = made_up(last, first)
    assert rows['2025']['v'].get('npg') == (value and pytest.approx(value)) and rows['2025']['say'].get('npg') == word


def test_no_debt_net_cash_and_a_negative_ebitda_have_their_own_words():
    none = {'F1:570': 0.0, 'F1:730': 0.0}
    _, rows = made_up(none, none)
    v, say = rows['2025']['v'], rows['2025']['say']
    assert v['debt'] == 0 and v['dte'] == 0 and say['dte'] == say['debt'] == 'no_debt'
    assert v['ndebt'] == pytest.approx(-.05) and say['ndebt'] == say['nde'] == 'net_cash'
    _, rows = made_up({'F2:100': -90.0})
    assert 'nde' not in rows['2025']['v'] and rows['2025']['say']['nde'] == 'ebitda_neg'
    assert rows['2025']['v']['roic'] == pytest.approx(-90 / 750 * 100), 'no tax is taken off a loss'
    _, rows = made_up({'F2:100': -19.0, 'F1:570': 200.0})
    assert rows['2025']['say']['nde'] == 'over_50' and rows['2025']['v']['nde'] == pytest.approx(200)


def test_a_line_the_report_does_not_have_gives_no_figure_and_names_the_line():
    _, rows = made_up({'F1:370': None})
    assert not {'clq', 'qlq', 'alq', 'ndebt', 'nde'} & set(rows['2025']['v']), 'a missing line is never a zero'
    assert rows['2025']['say']['alq'] == 'line:F1:370' and rows['2025']['v']['debt'] == pytest.approx(.15)
    _, rows = made_up({'F1:770': 900.0})
    assert rows['2025']['say']['clq'] == rows['2025']['say']['debt'] == 'balance', 'a balance that does not add up proves none of its lines'
    assert rows['2025']['v']['pfx'] == pytest.approx(.1), 'the income statement stands on its own'


def test_a_tax_share_out_of_bounds_is_taken_as_fifteen_percent():
    _, rows = made_up({'F2:240': 50.0})  # net profit above the pre-tax one
    assert rows['2025']['v']['roic'] == pytest.approx(100 * .85 / 750 * 100)


def test_growth_over_years_starts_from_the_first_filed_year_and_names_their_number():
    keys = ('2020', '2021', '2022', '2023', '2024', '2025')
    rev = {'2020': None, '2021': 1000.0, '2022': 1.0, '2023': 1.0, '2024': 1.0, '2025': 1464.1}
    rows = {line: {k: v for k in keys} for line, v in ENTERPRISE.items()} | {'F2:010': rev, 'F2:270': {**{k: 5.0 for k in keys}, '2020': -5.0}}
    _, got = struck('industry', rows, keys)
    assert got['2025']['v']['cgi'] == pytest.approx(10) and got['2025']['n']['cgi'] == 4
    assert got['2025']['say']['cgp'] == 'start_loss' and got['2025']['v']['cga'] == pytest.approx(0) and got['2025']['n']['cga'] == 5
    assert got['2022']['say']['cgi'] == 'years', 'one year apart is growth, not a rate over years'


def test_a_leasing_company_without_interest_or_a_portfolio():
    base = {**ENTERPRISE, 'F1:110': 0.0, 'F2:040': -10.0, 'F2:090': 5.0, 'F2:190': 0.0}
    _, rows = made_up({'F2:180': 0.0}, template='leasing', base=base)
    assert rows['2025']['say']['lic'] == rows['2025']['say']['cod'] == 'no_interest', 'a nought beside borrowings is a line left blank, not a free loan'
    assert rows['2025']['say']['pyld'] == 'small_portfolio', 'under a billion of sum on average'
    assert rows['2025']['say']['nlm'] == 'no_interest', 'a margin before an interest nobody stated is not one'


def test_a_cost_filed_with_the_sign_of_an_income_gives_no_figure():
    _, rows = made_up({'F2:200': 30.0})
    assert rows['2025']['say']['pfx'] == 'held:F2:200' and 'pfx' in rows['2024']['v']


# ---------------------------------------------------------------- twelve months
def nine_months():
    keys = ('2024', '2025', 'asof:2026-09-30', 'ttm:2026-09-30')
    rows = {line: {'2024': v, '2025': v, 'asof:2026-09-30': v if line.startswith('F1') else None, 'ttm:2026-09-30': v * 1.5 if line.startswith('F2') else None}
            for line, v in ENTERPRISE.items()}
    rows['F1:011'] = {'2024': 50.0, '2025': 70.0, 'asof:2026-09-30': 90.0}
    quarters = {'columns': [{'key': '2025-09-30'}, {'key': '2025-12-31'}, {'key': '2026-09-30'}],
                'rows': [{'id': line, 'cells': {'2025-09-30': {'value': v / 2 if line in ('F1:570', 'F1:730') else v}, '2025-12-31': {'value': v}, '2026-09-30': {'value': v}}}
                         for line, v in ENTERPRISE.items() if line.startswith('F1') and line != 'F1:011']
                + [{'id': 'F1:011', 'cells': {'2025-09-30': {'value': 60.0}, '2025-12-31': {'value': 70.0}, '2026-09-30': {'value': 90.0}}}]}
    fin = {'year': 2026, 'quarter': 3, 'net_income': 45.0, 'revenue': 750.0, 'gross_profit': 225.0, 'operating_income': 75.0,
           'annual': {'year': 2025, 'quarter': 0, 'net_income': 60.0, 'revenue': 1000.0, 'gross_profit': 300.0, 'operating_income': 100.0},
           'prior': {'year': 2025, 'quarter': 3, 'net_income': 30.0, 'revenue': 500.0, 'gross_profit': 150.0, 'operating_income': 50.0}}
    return keys, rows, quarters, fin


def test_the_unfinished_year_is_read_over_twelve_months_and_averaged_with_the_same_day_a_year_before():
    keys, rows, quarters, fin = nine_months()
    _, got = struck('industry', rows, keys, quarters, fin)
    now = got['asof:2026-09-30']
    assert now['v']['npg'] == pytest.approx(50), 'nine months against the same nine months'
    assert now['v']['pfx'] == pytest.approx((80 - 10 + 30) * 1.5 / 1000)
    tax = 75 / 120  # net profit of the twelve months (60 + 45 − 30) to the pre-tax one
    assert now['v']['roic'] == pytest.approx(125 * tax / ((750 + 675) / 2) * 100)
    assert now['v']['cga'] == got['2025']['v'].get('cga') if 'cga' in now['v'] else now['say']['cga'] == 'years'


def test_without_the_same_months_of_last_year_nothing_is_struck_over_twelve():
    keys, rows, quarters, fin = nine_months()
    _, got = struck('industry', rows, keys, quarters, {**fin, 'prior': None, 'prior_refused': True})
    now = got['asof:2026-09-30']
    assert now['say']['roic'] == now['say']['pfx'] == 'twelve' and now['say']['npg'] == 'before'
    assert now['v']['debt'] == pytest.approx(.15), 'the balance has its own date'


# ------------------------------------------------------------- prices and shares
def priced(row=None, last=None, **over):
    co, _ = made_up(last)
    market = {'AAAA': {'ps': 1.5, 'pe': 9.0, 'market_cap': 1_200_000.0, 'issuer_shares': 1000.0, 'issuer_par': 100_000.0, 'dividends_12m': {'total': 30_000.0, 'decisions': 1}, **over}}
    co.ticker = 'AAAA'
    view = cmp.compare_view(co, 'x', {'AAAA': co}, {'AAAA': 'x'}, market)
    return view['years'][view['live']]['at']['AAAA'], view


def test_what_stands_on_a_price_or_a_share_count():
    row, _ = priced()
    assert row['ps'] == 1.5 and row['eve'] == pytest.approx((1200 + 100) / 120)
    assert row['eps'] == pytest.approx(60) and row['bvps'] == pytest.approx(600) and row['payout'] == pytest.approx(50)


def test_a_stale_price_no_share_count_and_a_loss_give_no_figure():
    row, _ = priced(market_cap=None, market_cap_reason='STALE_PRICE')
    assert row.get('eve') is None and row['marks']['eve']['status'] == 'no_price' and row['eps'] == pytest.approx(60)
    row, _ = priced(issuer_shares=None, issuer_par=None)
    assert row['say']['bvps'] == 'shares'
    row, _ = priced(last={'F2:270': -5.0})
    assert row.get('payout') is None and row['say']['payout'] == 'loss' and row['eps'] == pytest.approx(-5)
    row, _ = priced(dividends_12m={'total': 0.0, 'decisions': 0})
    assert row['say']['payout'] == 'no_dividend'


ON_SHARES = ('pe', 'pb', 'ps', 'eve', 'eps', 'bvps', 'payout')


def test_what_stands_on_a_share_count_off_the_charter_capital_is_shown_under_a_mark_and_counted_nowhere():
    """Kafolat, December 2026: EPS was hidden for its share count while the P/B of 77.68 on that very count stood as sound."""
    row, view = priced(issuer_par=150_000.0, pb=77.68)
    marks = row['marks']
    assert {k: marks[k]['status'] for k in ON_SHARES} == dict.fromkeys(ON_SHARES, 'shares_differ')
    assert marks['eps']['value'] == pytest.approx(60) and marks['bvps']['value'] == pytest.approx(600) and (marks['pe']['value'], marks['pb']['value']) == (9.0, 77.68)
    assert all(row.get(k) is None for k in ON_SHARES) and not set(row.get('say') or {}) & set(ON_SHARES)
    rows = view['sel'][5]['pools']['all']['rows']
    assert all(rows[k]['mv'] is None and rows[k]['pp'] is None for k in ON_SHARES)
    row, _ = priced(issuer_par=150_000.0, pe=None, marks={'pe': {'value': 180.0, 'status': 'over_100'}})
    assert row['marks']['pe'] == {'value': 180.0, 'status': 'shares_differ', 'marks': ['shares_differ', 'over_100']}
    row, _ = priced(issuer_par=150_000.0, pe=None, marks={'pe': {'value': None, 'status': 'loss'}})
    assert row['marks']['pe'] == {'value': None, 'status': 'loss'}, 'a loss is a loss whatever the count'


def test_a_peers_doubted_share_count_keeps_it_out_of_the_groups_median():
    cos = group(AAAA='industry', BBBB='industry', CCCC='industry', DDDD='industry')
    row = lambda pe, par=100_000.0: {'pe': pe, 'pb': 1.0, 'ps': 1.0, 'issuer_shares': 1000.0, 'issuer_par': par}
    market = {'AAAA': row(4.0), 'BBBB': row(6.0), 'CCCC': row(8.0), 'DDDD': row(99.0, 500_000.0)}
    view = cmp.compare_view(cos['AAAA'], 'x', cos, dict.fromkeys(cos, 'x'), market)
    assert view['years'][5]['at']['DDDD']['marks']['pe']['value'] == 99.0
    assert view['sel'][5]['pools']['all']['rows']['pe']['pmed'] == view['sel'][5]['peers']['all']['med']['pe'] == view['sel'][5]['peers']['all']['cards']['pe']['med'] == 6.0


# --------------------------------------------- figures of a report whose lines disagree
WHY = [{'line': 'F2270', 'period': '2025-12-31', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]


def test_a_profit_the_report_contradicts_gives_earnings_per_share_on_the_amount_it_files():
    """UzMED-lizing, December 2026: the figures «Рынок» shows with a sign were dashes in the catalogue."""
    co, _ = made_up()
    co.ticker = 'AAAA'
    co.twelve['coef']['rows']['2025']['base']['np'] = None
    co.twelve['coef']['rows']['2025']['no_profit'] = 'held:F2270'
    co.twelve['as_filed'] = {'flows': {'np': {'value': .06, 'why': WHY}}, 'metrics': {}, 'used': {}}
    market = {'AAAA': {'issuer_shares': 1000.0, 'issuer_par': 100_000.0, 'dividends_12m': {'total': 30_000.0, 'decisions': 1}}}
    row = cmp.compare_view(co, 'x', {'AAAA': co}, {'AAAA': 'x'}, market)['years'][5]['at']['AAAA']
    assert row.get('eps') is None and row['marks']['eps']['value'] == pytest.approx(60) and row['marks']['payout']['value'] == pytest.approx(50)
    assert row['marks']['eps']['status'] == 'as_filed' and row['marks']['eps']['why'] == [{'period': '2025-12-31', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]
    assert not {'eps', 'payout'} & set(row.get('say') or {})


def blocked(value, reason='SOURCE_NET_PROFIT_MISMATCH'):
    return {'value': value, 'quality': 'blocked', 'reason': reason}


def test_profit_before_tax_without_exchange_differences_stands_on_the_filed_amount_of_a_refused_line():
    _, rows = made_up({'F2:240': blocked(80.0)})
    got = rows['2025']
    assert 'pfx' not in got['v'] and got['filed']['pfx']['value'] == pytest.approx(.1) and got['filed']['pfx']['why'] == [{'period': '2025-12-31', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]
    co, _ = made_up({'F2:240': blocked(80.0)})
    laid = c.laid(co, 5, None, None)
    assert laid['marks']['pfx']['value'] == pytest.approx(.1) and laid['marks']['pfx']['status'] == 'as_filed' and 'pfx' not in laid['say']
    for lost in (blocked(80.0, 'CONFLICTING_SOURCE_VALUES'), None):  # no amount of that line is known
        _, rows = made_up({'F2:240': lost})
        assert 'pfx' not in rows['2025']['v'] and not rows['2025'].get('filed') and rows['2025']['say']['pfx'].endswith(':F2:240')


def test_the_same_over_twelve_months_is_the_year_and_these_months_less_last_years():
    """ABKZ, December 2026: the pre-tax profit of one report of the three was refused, and nothing stood for the twelve months."""
    keys, rows, quarters, fin = nine_months()
    item = lambda day, value: {'period_start': f'{day[:4]}-01-01', 'period_end': day, **(value if isinstance(value, dict) else {'value': value, 'quality': 'valid'})}
    held = blocked(60.0)
    rows['F2:240']['ttm:2026-09-30'] = {'value': None, 'quality': 'blocked', 'components': [item('2026-09-30', held)]}
    running = lambda day, value: {'value': None, 'quality': 'missing', 'components': [item(day, value)]}
    quarters['rows'].append({'id': 'F2:240', 'cells': {'2025-09-30': running('2025-09-30', 40.0), '2025-12-31': running('2025-12-31', 80.0), '2026-09-30': running('2026-09-30', held)}})
    _, got = struck('industry', rows, keys, quarters, fin)
    now = got['asof:2026-09-30']
    assert 'pfx' not in now['v'] and now['filed']['pfx']['value'] == pytest.approx((60 + 80 - 40 - 15 + 45) / 1000)
    assert now['filed']['pfx']['why'] == [{'period': '2026-09-30', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]
    quarters['rows'][-1]['cells'].pop('2025-09-30')
    _, got = struck('industry', rows, keys, quarters, fin)
    assert not got['asof:2026-09-30'].get('filed'), 'a part nobody knows makes no twelve months'


def test_dollars_move_the_amounts_and_leave_the_ratios():
    row, view = priced()
    usd = cmp.convert_compare(view, [{'flow': 10.0, 'stock': 20.0}] * 6)
    got = usd['years'][view['live']]['at']['AAAA']
    assert got['debt'] == pytest.approx(row['debt'] / 20) and got['pfx'] == pytest.approx(row['pfx'] / 10)
    assert got['eps'] == pytest.approx(row['eps'] / 10) and got['bvps'] == pytest.approx(row['bvps'] / 20)
    assert got['dte'] == row['dte'] and got['eve'] == row['eve']
    assert usd['coef']['own'][5]['v']['debt'] == pytest.approx(row['debt'] / 20)


# ------------------------------------------------------------------ comparison
def group(**templates):
    out = {}
    for i, (ticker, template) in enumerate(templates.items()):
        lease = {**ENTERPRISE, 'F1:110': 10_000_000.0, 'F1:400': 11_000_000.0, 'F1:770': 10_999_400.0, 'F2:040': -10.0, 'F2:090': 5.0, 'F2:190': 0.0}
        co, _ = made_up({'F2:270': 60.0 + 6 * i, 'F1:320': 40.0 + i}, template=template, base=lease if template == 'leasing' else ENTERPRISE)
        co.ticker = ticker
        out[ticker] = co
    return out


def test_a_company_is_ranked_among_its_own_type_only_and_from_three_of_them():
    """December 2026: an insurer's P/E was set against 38 enterprises."""
    cos = group(AAAA='industry', BBBB='industry', LLLL='leasing', FFFF='financial', IIII='industry')
    sectors = {**dict.fromkeys(cos, 'x'), 'IIII': 'finance'}
    market = {t: {'pe': 5.0 + i, 'pb': 1.0 + i} for i, t in enumerate(cos)}
    entry = cmp.compare_view(cos['AAAA'], 'x', cos, sectors, market)
    assert entry['years'][5]['all'] == ['BBBB'] and set(entry['years'][5]['at']) == {'AAAA', 'BBBB'}
    for k in ('npg', 'roe', 'pe', 'de'):
        row = entry['sel'][5]['pools']['all']['rows'][k]
        assert row['mv'] is not None and row['pp'] is None and row['pmed'] is None, 'two enterprises are not a group'
    pool = entry['sel'][5]['pools']['all']
    assert pool['quad'] == pool['good'] == pool['bad'] == [] and pool['chord']['reason'] == 'no_peers'
    cos = group(AAAA='industry', BBBB='industry', CCCC='industry', LLLL='leasing', FFFF='financial')
    view = cmp.compare_view(cos['AAAA'], 'x', cos, dict.fromkeys(cos, 'x'), {})
    rows = view['sel'][5]['pools']['all']['rows']
    assert rows['npg']['pmed'] == view['sel'][5]['peers']['all']['med']['npg'] == pytest.approx(10), 'one median: the company itself is in it, the leasing company and the fund are not'
    assert rows['npg']['pp']['word'] == 'worse' and rows['debt']['pp'] is None and rows['debt'].get('mv') == pytest.approx(.15)


@pytest.mark.parametrize('own', ['insurance', 'leasing', 'financial'])
def test_the_only_group_of_another_type_is_that_type_whatever_the_industry(own):
    cos = group(AAAA='industry', BBBB='industry', LAAA='leasing', LBBB='leasing', LCCC='leasing')
    for co in cos.values():
        co.template = own if co.template == 'leasing' else co.template
    view = cmp.compare_view(cos['LAAA'], 'finance', cos, {**dict.fromkeys(cos, 'x'), 'LBBB': 'funds'}, {})
    assert view['years'][5]['all'] == view['years'][5]['same'] == ['LBBB', 'LCCC'] and set(view['sel'][5]['peers']) == {'same', 'all'}


def test_an_enterprise_form_filed_by_a_financial_company_is_not_an_enterprise():
    """The commodity exchange: its balance holds the money of those who trade there, so no margin, liquidity or loans of its own."""
    assert c.family('industry', 'finance') == 'finance' and c.family('industry', 'trade') == c.family(None) == 'enterprise'
    assert {t: c.family(t, 'finance') for t in ('bank', 'insurance', 'leasing', 'fund')} == {'bank': 'bank', 'insurance': 'insurance', 'leasing': 'leasing', 'fund': 'finance'}
    cos = group(AAAA='industry', BBBB='industry', CCCC='industry', EXCH='industry')
    sectors = {**dict.fromkeys(cos, 'x'), 'EXCH': 'finance'}
    view = cmp.compare_view(cos['EXCH'], 'finance', cos, sectors, {'EXCH': {'pe': 9.0, 'ps': 2.0, 'market_cap': 1e6}})
    meaningless = {'gm', 'om', 'nm', 'em', 'ebitda', 'clq', 'qlq', 'alq', 'debt', 'dte', 'ndebt', 'nde', 'eve', 'ps', 'ic', 'de', 'roic', 'pfx'}
    assert view['coef']['family'] == 'finance' and not meaningless & {k for k, *_ in view['coef']['keys']}
    row, entry = view['years'][5]['at']['EXCH'], view['sel'][5]
    assert not meaningless & {k for k, v in row.items() if v is not None} and not meaningless & set(row.get('marks') or {}) and not meaningless & set(row.get('say') or {})
    assert not meaningless & set(entry['self']) and not meaningless & set(entry['pools']['all']['rows']) and not meaningless & set(entry['peers']['all']['cards'])
    assert not meaningless & {k for told in view['coef']['own'] for part in ('v', 'say', 'marks') for k in told[part]}
    others = cmp.compare_view(cos['AAAA'], 'x', cos, sectors, {})
    assert others['years'][5]['all'] == ['BBBB', 'CCCC'], 'nor is it among the enterprises'


# ---------------------------------------- the lists above the matrix and its points
GROWN = tuple(map(str, range(2021, 2026)))


def grown(ticker, rate, template='industry', debt=1.0):
    """Five whole years: sales and profit grow by `rate`, the balance by a tenth, bank loans stand at `debt` times the usual."""
    base = {**ENTERPRISE, 'F1:110': 10_000_000.0, 'F1:400': 11_000_000.0, 'F1:770': 10_999_400.0, 'F2:040': -10.0, 'F2:090': 5.0, 'F2:190': 0.0} if template == 'leasing' else ENTERPRISE
    at = lambda line, i: base[line] * (rate if line.startswith('F2') else 1.1) ** i * (debt if line in ('F1:570', 'F1:730') else 1)
    co, _ = struck(template if template == 'leasing' else 'industry', {line: {y: at(line, i) for i, y in enumerate(GROWN)} for line in base}, GROWN, ticker=ticker)
    co.template = template
    return co


def compared(template='industry', market=None):
    cos = {t: grown(t, rate, template, debt) for t, rate, debt in (('AAAA', 1.3, 2.0), ('BBBB', 1.2, 1.0), ('CCCC', 1.05, .5), ('DDDD', 1.25, .8))}
    return cmp.compare_view(cos['AAAA'], 'x', cos, {**dict.fromkeys(cos, 'x'), 'DDDD': 'y'}, market or {})


@pytest.mark.parametrize('template', ['industry', 'leasing', 'insurance', 'financial'])
def test_the_lists_above_the_matrix_are_its_points_and_nothing_else(template):
    """UZMK, January 2027: eight coefficients in «Сильнее / Слабее отрасли», eight points, and only one of them the same."""
    view, drawn = compared(template), 0
    directed = {k: d for k, _, d in view['coef']['keys']} | {k: d for k, _, d in cmp.MX}
    for sel, entry in view['sel'].items():
        for name, pool in entry['pools'].items():
            points, good, bad = {p['k']: p for p in pool['quad']}, [x['k'] for x in pool['good']], [x['k'] for x in pool['bad']]
            assert sorted([*good, *bad]) == sorted(points) and len(points) == len(pool['quad']), (sel, name)
            assert all(points[k]['peer'] >= 50 for k in good) and all(points[k]['peer'] < 50 for k in bad)
            assert all(p['peer'] == pool['rows'][k]['pp']['gd'] for k, p in points.items()), 'the place of the table'
            for side in (pool['good'], pool['bad']):
                assert [x['n'] for x in side] == sorted((x['n'] for x in side), reverse=True) and all({'n': x['n'], 'word': x['word']}.items() <= pool['rows'][x['k']]['pp'].items() for x in side)
            left = {k for k, r in pool['rows'].items() if r['pp']} - set(points)
            assert all(directed[k] for k in points) and (int(sel) < 4 or left <= c.OVER_YEARS), (sel, left)  # growth has two earlier years from 2024 on
            drawn += len(points)
    assert drawn


def test_every_coefficient_with_a_place_in_the_industry_and_in_the_past_has_a_point_no_matter_how_many():
    """What UZMK's lists had and its matrix had not: the loans to equity, the net debt to EBITDA, the growth of profit."""
    pool = compared()['sel'][5]['pools']['all']
    points = {p['k'] for p in pool['quad']}
    assert {'rg', 'roe', 'dte', 'nde', 'npg', 'roic', 'qlq', 'alq', 'ret'} <= points and len(pool['good']) + len(pool['bad']) > 8
    assert pool['rows']['cga']['pp'] is not None and pool['rows']['cgp']['pp'] is not None and not points & c.OVER_YEARS, 'a rate of its own number of years has no past to set it against'
    bare = compared()['sel'][5]
    assert [p['k'] for p in bare['pools']['all']['quad']][:3] == ['rg', 'gm', 'om'], 'the familiar ones first: a shared place is named by the first of them'


def test_growth_since_january_is_ranked_and_has_no_point():
    cos = {}
    for n, ticker in enumerate(('AAAA', 'BBBB', 'CCCC')):
        keys, rows, quarters, fin = nine_months()
        rows['F1:480']['asof:2026-09-30'] += 10.0 * n
        rows['F1:770']['asof:2026-09-30'] -= 10.0 * n
        cos[ticker], _ = struck('industry', rows, keys, quarters, fin, ticker=ticker)
    view = cmp.compare_view(cos['AAAA'], 'x', cos, dict.fromkeys(cos, 'x'), {})
    pool = view['sel'][max(view['sel'])]['pools']['all']
    assert pool['rows']['eqg']['pp'] is not None and not {'eqg', 'npg'} & {p['k'] for p in (*pool['quad'], *pool['good'], *pool['bad'])}


def test_the_round_matrix_and_the_marks_count_what_they_did():
    view = compared()
    assert view['coef']['chord'] == len(cmp.SM) - 1
    used = {x['k'] for r in view['sel'][5]['pools']['all']['chord']['rivals'] for part in ('w', 'l', 'eq') for x in r[part]}
    assert used and used <= {k for k, _ in cmp.SM}


def test_the_page_lists_the_very_coefficients_the_server_may_draw():
    """The page names what has no point by its own table: every row with a direction (coefficients.js: ratioGroups)."""
    js = Path(__file__).parents[1] / 'frontend/src/features/catalog/issuer'
    model, words = ((js / name).read_text(encoding='utf-8') for name in ('model.js', 'coefficients.js'))
    own = lambda name: re.findall(r"\['(\w+)', '[^']+', '[^']+', (-?1|0), ", model.split(f'export const {name} = [')[1].split('\n];')[0])
    for name, table in (('MX', cmp.MX), ('BMX', cmp.BMX)):
        assert sorted((k, int(d)) for k, d in own(name)) == sorted((k, d) for k, _, d in table)
    placed = set(re.findall(r"'(\w+)'", words.split('const PLACES = {')[1].split('\nconst LAST')[0])) | {'ps', 'eve'}
    assert {k for keys in c.KEYS.values() for k, _, d in keys if d} <= placed


def test_an_insurer_has_no_interest_cover():
    assert 'ic' in c.HIDDEN['insurance'] and 'ic' not in {k for k, *_ in c.KEYS['insurance']}


def test_each_type_of_company_has_its_own_set_and_none_of_what_means_nothing_for_it():
    cos = group(AAAA='industry', LLLL='leasing', FFFF='financial')
    sets = {t: cmp.compare_view(cos[t], 'x', cos, dict.fromkeys(cos, 'x'), {})['coef'] for t in cos}
    keys = {t: {k for k, *_ in s['keys']} for t, s in sets.items()}
    assert {'roic', 'clq', 'nde', 'eve', 'ps'} <= keys['AAAA'] and 'port' not in keys['AAAA']
    assert {'port', 'cod', 'dte'} <= keys['LLLL'] and not keys['LLLL'] & {'roic', 'clq', 'eve', 'ps'}
    assert keys['FFFF'] == {'npg', 'cgi', 'cgp', 'cga', 'cge', 'eqg', 'ret', 'eps', 'bvps', 'payout'}
    assert {'gm', 'om', 'nm', 'em', 'ebitda'} <= set(sets['LLLL']['hidden']) and {'gm', 'nm', 'de', 'ic'} <= set(sets['FFFF']['hidden'])
    at = {t: cmp.compare_view(cos[t], 'x', cos, dict.fromkeys(cos, 'x'), {})['years'][5]['at'][t] for t in cos}
    assert at['LLLL']['gm'] is None and at['FFFF']['nm'] is None and at['AAAA']['gm'] == pytest.approx(30)
    every = keys['AAAA'] | keys['LLLL'] | keys['FFFF'] | {k for k, *_ in c.KEYS['insurance']} | {k for k, *_ in c.KEYS['bank']}
    assert not every & {'ep', 'gp', 'op'}


def test_current_liquidity_of_the_comparison_leaves_out_what_cannot_be_paid_with():
    assert 'cr' not in dict(cmp.SM) and dict(cmp.SM)['clq'] == 1 and not {'cr', 'ep', 'gp', 'op', 'cagr'} & set(cmp.RV_COLUMNS)
    assert {'clq', 'ic', 'at', 'cgi'} <= set(cmp.RV_COLUMNS)


# ------------------------------------------------------------------------ banks
def bank():
    keys = ('2024', '2025')
    lines = {'BANK_PL:1л': (800., 1000.), 'BANK_PL:1з': (700., 900.), 'BANK_PL:2л': (300., 400.), 'BANK_PL:11': (100., 110.), 'BANK_BS:14': (4e6, 5e6), 'BANK_BS:25': (3e6, 4e6),
             'BANK_BS:30': (1e6, 1e6), 'BANK_BS:26': (4e5, 4e5), 'BANK_BS:29': (2e5, 3e5), 'BANK_BS:7г': (2e6, 3e6), 'BANK_BS:7а': (2e6, 3e6), 'BANK_BS:7в': (0., 0.)}
    return struck('bank', {line: dict(zip(keys, v)) for line, v in lines.items()}, keys)


def test_a_banks_share_is_of_every_bank_and_doubted_where_its_report_and_the_cbu_differ():
    co, rows = bank()
    assert rows['2025']['v']['ret'] == pytest.approx(30)
    main = {'source_url': 'https://cbu.uz/x', 'sector': {'assets_bn': 100.0, 'loans_bn': 50.0, 'deposits_bn': 40.0},
            'rows': [{'ticker': 'AAAA', 'assets_bn': 5.0, 'loans_bn': 3.0, 'deposits_bn': 1.0}, {'ticker': None, 'assets_bn': 60.0}, {'ticker': None, 'assets_bn': 2.0}]}
    npl = {'source_url': 'https://cbu.uz/n', 'rows': [{'ticker': 'AAAA', 'npl_pct': 1.5}]}

    def row(table):
        cbu = cmp.cbu_at(co.grid, {('main', '2026-01-01'): table, ('npl', '2026-01-01'): npl}, {'AAAA': ['AAAA']})
        view = cmp.compare_view(co, 'bank', {'AAAA': co}, {'AAAA': 'bank'}, {}, cbu)
        return view['years'][5]['at']['AAAA'], view['coef']['own']
    at, own = row(main)
    assert (at['msa'], at['msl'], at['msd']) == pytest.approx((5.0, 6.0, 2.5)) and own[5]['place'] == [2, 3]
    assert own[5]['v']['npl'] == 1.5 and own[5]['day'] == '2026-01-01' and own[4]['say']['msa'] == own[4]['say']['npl'] == 'cbu'
    at, own = row({**main, 'rows': [{**main['rows'][0], 'assets_bn': 6.5}, *main['rows'][1:]]})
    assert at['msa'] is None and at['marks']['msa']['value'] == pytest.approx(6.5) and own[5]['say']['msa'] == 'cbu_differs'
    assert 'main' in cmp.CBU_KINDS, 'and the kept comparison is made anew when the table changes'


def test_a_record_alone_gives_what_the_page_shows():
    """/compare holds the record of an issuer and not its page: one calculation serves both."""
    market = {'ps': 1.5, 'market_cap': 9e12, 'issuer_shares': 1e6, 'issuer_par': None, 'dividends_12m': {'total': 3e6, 'decisions': 1}}
    cbu = {'npl': 1.5, 'msa': 6.5, 'msl': 6.0, 'msd': 2.5, 'cbuA': 6500.0}
    for template, rows in (('industry', filed('uztl', 'F1', 'F2')), ('leasing', filed('uzal', 'F1', 'F2')), ('insurance', filed('kfsk', 'INSURANCE_BS', 'INSURANCE_PL')), ('bank', None)):
        co, _ = struck(template, rows) if rows else bank()
        co.template, co.twelve['as_filed'] = template, {'flows': {'np': {'value': .06, 'why': WHY}}}
        for i, key in enumerate(co.grid['keys']):
            assets = m.bank_checked(co)[i]['A'] if template == 'bank' else None
            for mk in (None, market, {**market, 'issuer_par': 1.0}):
                got = c.of_record(c.family_of(co), co.twelve, key, mk, cbu, assets, True)
                assert got == c.laid(co, i, mk, cbu, True), (template, key)
        assert got['v'], template


# --------------------------------------------------- shares and dividends paid
def test_dividends_of_every_class_over_twelve_months_in_todays_shares(monkeypatch):
    import corporate_actions
    import dividends
    day = date(2026, 12, 31)
    classes = [{'ticker': 'AAAA', 'preferred': False, 'shares': 1000.0}, {'ticker': 'AAAAP', 'preferred': True, 'shares': 100.0}]
    paid = lambda d, o, p: {'decision_date': d, 'pub_date': d, 'ordinary_amount': o, 'preferred_amount': p}
    rows = [paid('2026-06-20', 20.0, 5.0), paid('2026-02-01', 4.0, 0.0), paid('2025-12-31', 100.0, 100.0)]
    monkeypatch.setattr(corporate_actions, 'actions_for', lambda t: (corporate_actions.ShareAction('2026-03-01', 2.0, 'split', ''),) if t == 'AAAA' else ())
    got = dividends.over_twelve_months(rows, classes, day)
    assert got == {'total': 20 * 1000 + 5 * 100 + 4 / 2 * 1000, 'decisions': 2}, 'a sum decided before the split is of half as many shares'
    assert dividends.over_twelve_months(rows[2:], classes, day) == {'total': 0.0, 'decisions': 0}
    assert dividends.over_twelve_months([paid('2026-06-20', 20.0, None)], classes, day)['reason'] == 'class_dividend'
    assert dividends.over_twelve_months(rows, None, day)['reason'] == 'shares'


def test_the_share_count_of_an_issuer_is_whole_or_not_at_all():
    from server.terminal import service
    group = [{'ticker': 'AAAA', 'shares_outstanding': 1000, 'nominal': 100}, {'ticker': 'AAAAP', 'shares_outstanding': 50, 'nominal': 100, 'is_preferred': True}]
    got = service._issued(group, True)
    assert got['issuer_shares'] == 1050 and got['issuer_par'] == 105_000 and [c['preferred'] for c in got['share_classes']] == [False, True]
    assert service._issued(group, False)['issuer_shares'] is None
    assert service._issued([group[0], {'ticker': 'AAAAP'}], True)['issuer_shares'] is None


def test_a_new_price_or_dividend_makes_the_comparison_anew():
    from server.catalog import issuer_service as svc
    row = {'pe': 9.0, 'ps': 1.0, 'market_cap': 5.0, 'issuer_shares': 10.0, 'issuer_par': 1.0, 'dividends_12m': {'total': 1.0}}
    seen = {svc.market_digest({'AAAA': {**row, **change}}) for change in ({}, {'ps': 2.0}, {'market_cap': 6.0}, {'issuer_shares': 11.0}, {'issuer_par': 2.0}, {'dividends_12m': {'total': 2.0}}, {'market_cap_reason': 'STALE_PRICE'})}
    assert len(seen) == 7
