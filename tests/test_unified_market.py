"""The market's answer under the unified calculation (ТЗ §2, §5)."""
from server.metrics import market

BASE = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}


def record(**kw):
    judged = {'value': 20.0, 'status': 'ok', 'marks': [], 'average': 'five'}
    return {'kind': 'industry', 'end': '2026-09-30', 'base': BASE, 'old': False, 'old_balance': False,
            'metrics': {k: dict(judged) for k in ('roe', 'roa', 'nm')}, **kw}


def multiples(**kw):
    ok = {'value': 10.0, 'status': 'ok', 'calculation_status': 'CALCULATED', 'display_value': 10.0, 'estimate': True}
    return {k: {**ok, **kw.get(k, {})} for k in ('pe', 'pb', 'ps', 'roe', 'roa', 'net_margin', 'equity_assets')}


def test_a_figure_carries_its_twelve_months_and_no_estimate():
    got = market.overlay(multiples(), record())
    assert got['pe']['mark'] == 'ok' and got['pe']['period'] == BASE and 'estimate' not in got['pe']
    assert got['pb']['period'] == {'kind': 'date', 'end': '2026-09-30'}
    assert got['roe']['value'] == 20 and got['roe']['average'] == 'five'


def test_a_loss_is_a_word_and_never_a_negative_multiple():
    got = market.overlay(multiples(pe={'value': None, 'status': 'loss_making', 'computed': -4.2, 'display_value': -4.2, 'calculation_status': 'NOT_MEANINGFUL'}), record())
    assert got['pe']['mark'] == 'loss' and got['pe']['display_value'] is None and 'computed' not in got['pe']


def test_a_loss_is_said_even_where_another_line_is_checked():
    got = market.overlay(multiples(pe={'value': None, 'status': 'unverified', 'calculation_status': 'DATA_CONFLICT'}), record(flows={'np': -5}))
    assert got['pe']['mark'] == 'loss'


def test_without_a_fresh_price_the_reason_is_the_price():
    got = market.overlay(multiples(pe={'value': None, 'status': 'no_market_cap', 'calculation_status': 'STALE_PRICE', 'display_value': None}), record())
    assert got['pe']['mark'] == 'no_price'


def test_an_old_report_marks_what_rests_on_it():
    got = market.overlay(multiples(), record(old=True, old_balance=False))
    assert got['pe']['mark'] == 'old_report' and got['pe']['value'] == 10 and got['pb']['mark'] == 'ok'


def test_above_a_hundred():
    got = market.overlay(multiples(pe={'value': 140.0, 'display_value': 140.0}), record())
    assert got['pe']['mark'] == 'over_100' and got['pe']['value'] == 140


def test_a_refuted_line_is_a_dash_with_its_reason():
    got = market.overlay(multiples(pe={'value': None, 'status': 'unverified', 'calculation_status': 'DATA_CONFLICT', 'display_value': 8.0}), record())
    assert got['pe']['mark'] == 'report_error' and got['pe']['display_value'] is None


def test_banks_have_no_price_to_sales():
    got = market.overlay(multiples(ps={'value': None, 'status': 'not_applicable', 'calculation_status': 'NOT_APPLICABLE', 'display_value': None}), record())
    assert got['ps']['mark'] == 'not_applicable'


def test_without_a_record_nothing_is_touched():
    given = multiples()
    assert market.overlay(given, None) == given


def test_a_figure_taken_from_the_record_does_not_carry_how_the_old_one_was_got():
    """«Прибыль за отчётный период × 12» stood beside a ROE of twelve real months."""
    old = {'annualised': True, 'formula': 'net_income * 12 / period_months', 'note': 'Прибыль × 12', 'base_period': '2026Q3', 'denominator_value': 5.0, 'market_date': '2026-12-25'}
    got = market.overlay(multiples(roe=old), record())['roe']
    assert not set(got) & {'annualised', 'formula', 'note', 'base_period', 'denominator_value'} and got['market_date'] == '2026-12-25'


def test_every_security_of_an_issuer_finds_its_record():
    """IQMK: the share is listed as IQMK, the catalogue card with the filings is IQMK5B8. PLSTP has no card at all."""
    from server.metrics import base
    name = '"IPOTEKANI QAYTA MOLIYALASHTIRISH" aksiyadorlik jamiyati'
    securities = {'IQMK': {'ticker': 'IQMK', 'name': name, 'type': 'stock'}, 'IQMK5B8': {'ticker': 'IQMK5B8', 'name': name, 'type': 'bond'},
                  'ZZZ': {'ticker': 'ZZZ', 'name': '"BOSHQA KORXONA" aksiyadorlik jamiyati', 'type': 'stock'}}
    held = {'IQMK5B8': record(), 'OWN': {**record(), 'end': 'own'}}
    found = base.by_name(held, {**securities, 'OWN': {'ticker': 'OWN', 'name': name, 'type': 'stock'}})
    assert found['IQMK'] and 'ZZZ' not in found
    assert found['OWN']['end'] == 'own'  # a record of its own is never replaced


def test_a_multiple_names_the_report_it_was_counted_from():
    """A new filing reaches the catalogue before the market's row for a few minutes: the P/E is still June's."""
    from datetime import date
    ytd = lambda year, value: {'year': year, 'quarter': 2, 'is_ytd': True, 'period_months': 6, 'net_income': value, 'revenue': 10 * value}
    june = {**ytd(2026, 6.0), 'prior': ytd(2025, 5.0), 'annual': {'year': 2025, 'quarter': 0, 'period_months': 12, 'net_income': 10.0, 'revenue': 100.0}}
    old = {k: {'value': 8., 'status': 'ok', 'calculation_status': 'CALCULATED'} for k in ('pe', 'pb', 'roe')}
    out = market.overlay(old, record(), june, date(2026, 12, 26))
    assert out['pe']['period'] == {'kind': 'ttm', 'year': 2026, 'end': '2026-06-30'} and out['pb']['period']['end'] == '2026-06-30'
    assert out['roe']['period'] == BASE  # the record's own figure
    nine = lambda row: {**row, 'quarter': 3, 'period_months': 9}
    september = {**nine(june), 'prior': nine(june['prior'])}
    assert market.overlay(old, record(), september, date(2026, 12, 26))['pe']['period'] == BASE


def cbsk(**kw):
    """The market's row of CBSK without the nine months of 2025: no twelve months, so the year 2025."""
    return {'year': 2026, 'quarter': 3, 'is_ytd': True, 'period_months': 9, 'rule': 'unified', 'net_income': 34e9, 'revenue': 70e9,
            'annual': {'year': 2025, 'quarter': 0, 'period_months': 12, 'net_income': 41719485000.0, 'revenue': 90e9}, **kw}


def priced(value, flow, said='ttm_net_income', cap=170924980184.55, **kw):
    return {'value': value, 'status': 'ok', 'calculation_status': 'CALCULATED', 'base_period': '2025A', 'financial_period': '2025A',
            'inputs': {'issuer_market_cap': cap, said: flow}, **kw}


LAST_YEAR = {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}


def on(metric, rec, name='pe', **row):
    from datetime import date
    return market.overlay({name: metric}, rec, cbsk(**row), date(2026, 12, 26))[name]


def test_a_price_multiple_and_its_label_are_of_the_same_twelve_months():
    # 4.10 on the profit of 2025 stood under «12 мес. до сентября 2026».
    got = on(priced(4.097, 41719485000.0), record(flows={'np': 45609.286, 'rev': 97744.646}))
    assert round(got['value'], 2) == 3.75 and got['period'] == BASE and got['base_period'] == '2025A + 9М2026 − 9М2025'
    assert got['inputs'] == {'issuer_market_cap': 170924980184.55, 'ttm_net_income': 45609.286e6}
    assert round(on(priced(1.9, 90e9, 'ttm_revenue'), record(flows={'rev': 97744.646}), 'ps')['value'], 2) == 1.75


def test_the_market_row_without_a_profit_takes_the_records():
    blank = priced(None, None, status='no_financials', calculation_status='NO_DATA', limitation_reason='no_financials')
    got = on(blank, record(flows={'np': 45609.286}), net_income=None, annual=None)
    assert round(got['value'], 2) == 3.75 and got['mark'] == 'ok' and 'limitation_reason' not in got


def test_a_multiple_the_record_cannot_count_names_its_own_months():
    got = on(priced(4.097, 41719485000.0), record(flows={'np': None}))
    assert got['value'] == 4.097 and got['period'] == LAST_YEAR


def test_agreeing_months_change_nothing_and_no_price_stays_no_price():
    same = on(priced(4.097, 41719485000.0), record(base=LAST_YEAR, flows={'np': 41719.485}))
    assert same['value'] == 4.097 and same['period'] == LAST_YEAR and same['base_period'] == '2025A'
    stale = on(priced(None, None, status='no_market_cap', calculation_status='STALE_PRICE'), record(flows={'np': 45609.286}))
    assert stale['value'] is None and stale['mark'] == 'no_price'


def test_a_loss_of_the_last_twelve_months_is_a_loss_though_the_year_had_a_profit():
    got = on(priced(4.097, 41719485000.0), record(flows={'np': -5.0}))
    assert got['value'] is None and got['mark'] == 'loss'


def test_the_row_is_labelled_by_the_profit_its_pe_was_counted_on():
    from datetime import date
    given = {'pe': priced(4.097, 41719485000.0), 'base_period': '2025A', 'base_months': 12}
    assert market.overlay(given, record(flows={'np': 45609.286}), cbsk(), date(2026, 12, 26))['base_period'] == '2025A + 9М2026 − 9М2025'
    assert market.overlay(given, record(flows={}), cbsk(), date(2026, 12, 26))['base_period'] == '2025A'


def withheld_by(code, profit, field='net_income'):
    """P/E the size checks of a statement took down, as `fundamentals` leaves it."""
    said = {'field': field, 'code': code, 'reason': 'слова'}
    pe = {'value': None, 'status': 'unverified', 'calculation_status': 'DATA_CONFLICT', 'inputs': {'issuer_market_cap': 5e10, 'ttm_net_income': profit}}
    return {**multiples(pe=pe), 'validation': {'valid': False, 'findings': [said]}}


def test_a_loss_larger_than_the_revenue_is_a_loss_not_a_broken_report():
    # UZML 2025: a loss of 472 mln on a revenue of 187 mln; the catalogue has no income statement of that year.
    assert market.overlay(withheld_by('net_gt_revenue', -472466600.0), record())['pe']['mark'] == 'loss'


def test_only_the_size_of_a_loss_is_forgiven():
    # MXUS: a profit above the revenue stays under check, and so does a loss read beside another broken line.
    assert market.overlay(withheld_by('net_gt_revenue', 952200.0), record())['pe']['mark'] == 'report_error'
    assert market.overlay(withheld_by('gross_gt_revenue', -5.0, 'gross_profit'), record())['pe']['mark'] == 'report_error'
    assert market.overlay(withheld_by('net_gt_revenue', -5.0), record(flows={'np': 7.0}))['pe']['mark'] == 'report_error', "the record's own profit is the one that counts"
    # The auditor's own refusal is not one of size.
    taken = {**withheld_by('net_gt_revenue', -5.0)}
    taken['pe'] = {**taken['pe'], 'status': 'audit_blocked'}
    assert market.overlay(taken, record())['pe']['mark'] == 'report_error'


def test_banks_have_no_net_margin():
    # ТЗ §4: margins are «кроме банков»; the comparison and the catalogue never had one.
    bank = record(kind='bank', metrics={k: {'value': 20.0, 'status': 'ok', 'marks': []} for k in ('roe', 'roa')})
    got = market.overlay(multiples(), bank)['net_margin']
    assert (got['value'], got['display_value'], got['mark'], got['status'], got['calculation_status']) == (None, None, 'not_applicable', 'not_applicable', 'NOT_APPLICABLE')


def test_a_loss_keeps_its_negative_returns_beside_the_word_of_pe():
    # TGPG: a loss larger than the assets is a return below minus a hundred, not an error (ТЗ аудитора §5.1).
    from unified import status
    lost = record(flows={'np': -9_400.0}, metrics={'roe': status.judge('roe', -160.2), 'roa': status.judge('roa', -113.4), 'nm': status.judge('nm', -66.0)})
    got = market.overlay(multiples(pe={'value': None, 'status': 'unverified', 'calculation_status': 'DATA_CONFLICT'}), lost)
    assert (got['pe']['value'], got['pe']['mark']) == (None, 'loss')
    assert (got['roa']['value'], got['roa']['mark'], got['roe']['value']) == (-113.4, 'ok', -160.2)


def test_negative_equity_is_said_although_a_check_refused_something_beside_it():
    from unified import status
    assert status.judge('roe', None, refuted='line', negative_equity=True)['status'] == 'negative_equity'
    assert status.judge('roa', None, refuted='line', negative_equity=True)['status'] == 'report_error', 'assets are above zero whatever the equity is'
    got = market.overlay(multiples(pb={'value': None, 'status': 'unverified', 'calculation_status': 'DATA_CONFLICT'}), record(equity_below=True))
    assert (got['pb']['value'], got['pb']['mark']) == (None, 'negative_equity')
    # The average alone below zero says nothing of P/B, which stands on the last day.
    average = market.overlay(multiples(), record(equity_below='average'))
    assert average['pb']['mark'] == 'ok'


# --------------------------------------------- multiples on the amount a refused line files
WHY = [{'line': 'F2270', 'period': '2025-12-31', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]
PROFIT_PARTS = [284_061.318, 591_932.505, 188_850.389]


def refused_profit(profit=687_143.434, **kw):
    """UZMK: the profit of 2025 does not follow from its own lines."""
    from unified import status
    dash = status.judge('nm', None, refuted='line')
    return record(refused_flows=['np'], flows={'np': None, 'rev': 6_872_531.865}, metrics={k: dict(dash) for k in ('roe', 'roa', 'nm')},
                  as_filed={'flows': {'np': {'value': profit, 'why': WHY, 'parts': PROFIT_PARTS}}, 'used': {'np': profit, 'rev': 6_872_531.865},
                            'metrics': {'nm': {'value': 687_143.434 / 6_872_531.865 * 100, 'marks': [], 'why': WHY}}}, **kw)


def pe_filed(rec, cap=5_256.6e9, **kw):
    given = {'value': None, 'status': 'no_financials', 'calculation_status': 'NO_DATA', 'inputs': {'issuer_market_cap': cap, 'ttm_net_income': None}, **kw}
    return market.overlay(multiples(pe=given), rec)['pe']


def test_a_multiple_as_filed_stands_beside_the_blank_one():
    got = pe_filed(refused_profit())
    assert (got['value'], got['display_value'], got['mark']) == (None, None, 'report_error')
    assert got['as_filed'] == {'value': 5_256.6e9 / 687_143.434e6, 'marks': [], 'why': WHY, 'period': BASE, 'parts': [284_061_318_000, 591_932_505_000, 188_850_389_000],
                               'inputs': {'issuer_market_cap': 5_256.6e9, 'ttm_net_income': 687_143.434e6}} and round(got['as_filed']['value'], 2) == 7.65
    out = market.overlay(multiples(), refused_profit())
    assert out['net_margin']['value'] is None and round(out['net_margin']['as_filed']['value'], 3) == 9.998
    assert out['net_margin']['as_filed']['inputs'] == {'net_income_12m': 687_143.434e6, 'revenue_12m': 6_872_531.865e6}
    assert 'as_filed' not in out['roe'] and 'as_filed' not in out['ps'] and 'as_filed' not in out['pb']


def test_a_multiple_as_filed_keeps_the_rules_of_price_loss_and_size():
    assert 'as_filed' not in pe_filed(refused_profit(), cap=None)
    for state in ('STALE_PRICE', 'INCOMPLETE_MARKET_CAP', 'DATA_CONFLICT'):
        assert 'as_filed' not in pe_filed(refused_profit(), calculation_status=state)
    lost = pe_filed(refused_profit(-5.0))['as_filed']
    assert (lost['value'], lost['marks']) == (None, ['loss'])
    assert 'as_filed' not in pe_filed(refused_profit(0.0))
    assert pe_filed(refused_profit(5_000.0))['as_filed']['marks'] == ['over_100']


def test_a_refused_revenue_gives_price_to_sales_as_filed():
    why = [{'line': 'F2010', 'period': '2026-09-30', 'reason': 'SOURCE_GROSS_PROFIT_MISMATCH'}]
    rec = record(refused_flows=['rev'], flows={'np': 5.0, 'rev': None}, as_filed={'flows': {'rev': {'value': 6_872_531.865, 'why': why}}, 'metrics': {}})
    ps = {'value': 0.7, 'inputs': {'issuer_market_cap': 5_256.6e9}}
    got = market.overlay(multiples(ps=ps), rec)['ps']
    assert got['value'] is None and round(got['as_filed']['value'], 2) == 0.76


def test_a_sound_company_carries_nothing_as_filed():
    assert not any('as_filed' in m for m in market.overlay(multiples(), record(flows={'np': 5.0, 'rev': 9.0})).values() if isinstance(m, dict))


def test_both_classes_show_it_on_the_page_and_on_the_board(monkeypatch):
    """The whole way of UZMK's figure: the stored row, the record, the page of either class and the market's table."""
    from server.market import valuations
    rec = refused_profit(year_flows={}, refused_lines={'2025-12-31': ['net_income']}, checked={})
    row = lambda year, quarter, months, sales, profit: {'year': year, 'quarter': quarter, 'is_ytd': bool(quarter), 'period_months': months, 'revenue': sales, 'net_income': profit}
    fin = {**row(2026, 3, 9, 5_430_335_106.0, 591_932_505.0), 'annual': row(2025, 0, 12, 6_095_213_275.0, 284_061_318.0), 'prior': row(2025, 3, 9, 4_653_016_516.0, 188_850_389.0)}
    from datetime import date
    day = date.today().strftime('%d.%m.%Y')
    share = lambda t, price, count, **kw: {'ticker': t, 'type': 'stock', 'last_price': price, 'shares_outstanding': count, 'market_cap': price * count, 'last_trade_date': day, 'currency': 'UZS', **kw}
    board = [share('UZMK', 7_900.0, 593_644_242), share('UZMKP', 7_900.0, 71_746_111, share_type='preferred')]
    inputs = {'board': board, 'securities': {r['ticker']: {'name': 'O‘zmetkombinat', 'type': 'stock', 'is_preferred': r['ticker'] == 'UZMKP'} for r in board},
              'financials': {}, 'ratios': {}, 'listings': {}, 'stats': {}}
    inputs = valuations._combine({'stocks': board}, {}, inputs['securities'], {'UZMK': fin}, {}, {}, {}, {'UZMK': rec, 'UZMKP': rec})
    held = {}
    monkeypatch.setattr('audit.blocking_index', lambda: held)
    payload = valuations._multiples_payload(inputs)
    cap = payload['items'][0]['market_cap_issuer']['value']
    assert [i['ticker'] for i in payload['items']] == ['UZMK', 'UZMKP'] and cap > 5e12
    for item in payload['items']:
        assert item['pe']['value'] is None and round(item['pe']['as_filed']['value'], 6) == round(cap / 687_143.434e6, 6)
    # The table has it beside the blank value, which is all that ranks and compares.
    for item in valuations._board_multiples_payload(payload)['items']:
        for name in ('pe', 'net_margin'):
            assert item[name]['value'] is None and item[name]['as_filed']['why'] == [{'period': '2025-12-31', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]
        assert round(item['pe']['as_filed']['value'], 6) == round(cap / 687_143.434e6, 6)
    # The amounts it was struck on give the figure back, on the page and in the table; the months behind the profit stay with the page.
    for item in (*payload['items'], *valuations._board_multiples_payload(payload)['items']):
        filed = item['pe']['as_filed']
        assert filed['calc'] == [round(cap), 687_143_434_000] and 'calc' not in item['pe']
        assert item['net_margin']['as_filed']['calc'] == [687_143_434_000, 6_872_531_865_000]
    full, small = payload['items'][0]['pe']['as_filed'], valuations._board_multiples_payload(payload)['items'][0]['pe']['as_filed']
    assert full['parts'][0] + full['parts'][1] - full['parts'][2] == full['calc'][1] and not {'parts', 'inputs'} & set(small)
    # A finding of the auditor on the multiple itself may mean our own calculation is wrong.
    held['UZMK'] = {'pe'}
    judged = valuations._multiples_payload(inputs)
    for answer in (judged, valuations._board_multiples_payload(judged)):
        taken = {i['ticker']: i['pe'] for i in answer['items']}
        assert 'as_filed' not in taken['UZMK'] and 'as_filed' in taken['UZMKP']


# --------------------------------------------- the calculation shown beside a multiple
# December 2026: «P/E 7,65×» stood without the amounts it was divided from.
def shown(name, metric, rec=None, fin=None):
    """The metric as a page receives it."""
    return market.calculated(market.overlay({name: {'status': 'ok', 'calculation_status': 'CALCULATED', **metric}}, rec or record(), fin))[name]


def test_a_multiple_carries_the_two_amounts_it_was_divided_from():
    assert shown('pe', {'value': 10.0, 'inputs': {'issuer_market_cap': 5e12, 'ttm_net_income': 5e11}})['calc'] == [5 * 10**12, 5 * 10**11]
    assert shown('bvps', {'value': 2_000.0, 'inputs': {'ending_equity': 4e12, 'total_issuer_shares_outstanding': 2e9}})['calc'] == [4 * 10**12, 2 * 10**9]
    assert shown('equity_assets', {'value': 40.0, 'inputs': {'ending_equity': 4e12, 'ending_assets': 1e13}})['calc'] == [4 * 10**12, 10**13]
    rec = record(flows={'NP': 300.0, 'rev': None}, average={'E': 1_500.0, 'A': 15_000.0})
    assert [shown(k, {'value': 1.0}, rec).get('calc') for k in ('roe', 'roa')] == [[300_000_000, 1_500_000_000], None], '20% is not 300 of 15 000: amounts that do not give the figure are not shown'


def test_a_loss_and_a_negative_equity_name_their_amount_and_nothing_else_does():
    lost = shown('pe', {'value': None, 'status': 'loss_making', 'inputs': {'issuer_market_cap': 5e12, 'ttm_net_income': -2e10}})
    assert (lost['mark'], lost['calc']) == ('loss', [5 * 10**12, -2 * 10**10])
    below = shown('pb', {'value': None, 'status': 'negative_equity', 'inputs': {'issuer_market_cap': 5e12, 'ending_equity': -3e10}})
    assert (below['mark'], below['calc']) == ('negative_equity', [5 * 10**12, -3 * 10**10])
    for metric in ({'value': None, 'status': 'no_market_cap', 'calculation_status': 'STALE_PRICE', 'inputs': {'issuer_market_cap': None, 'ttm_net_income': 5e11}},
                   {'value': None, 'status': 'unverified', 'calculation_status': 'DATA_CONFLICT', 'inputs': {'issuer_market_cap': 5e12, 'ttm_net_income': 5e11}},
                   {'value': None, 'status': 'not_applicable', 'inputs': {'issuer_market_cap': 5e12}}, {'value': 10.0}, {'value': 10.0, 'inputs': {'issuer_market_cap': 5e12, 'ttm_net_income': 0.0}}):
        assert 'calc' not in shown('pe', metric)
    # The profit of the stored row is not the loss the record found.
    assert 'calc' not in shown('pe', {'value': None, 'inputs': {'issuer_market_cap': 5e12, 'ttm_net_income': 5e11}, 'calculation_status': 'DATA_CONFLICT'}, record(flows={'np': -5.0}))


def test_the_old_calculation_shows_no_amounts():
    given = {'pe': {'value': 10.0, 'inputs': {'issuer_market_cap': 5e12, 'ttm_net_income': 5e11}}, 'ticker': 'X'}
    assert market.calculated(given) == given


def nine_months(**kw):
    ytd = lambda year, value: {'year': year, 'quarter': 3, 'is_ytd': True, 'period_months': 9, 'net_income': value, 'revenue': 10 * value}
    return {**ytd(2026, 34e9), 'rule': 'unified', 'prior': ytd(2025, 30e9), 'annual': {'year': 2025, 'quarter': 0, 'period_months': 12, 'net_income': 41e9, 'revenue': 410e9}, **kw}


def test_twelve_months_are_told_part_by_part_only_where_the_parts_make_them():
    given = {'value': 10.0, 'inputs': {'issuer_market_cap': 450e9, 'ttm_net_income': 45e9}}
    assert shown('pe', given, record(flows={'np': 45_000.0}), nine_months())['parts'] == [41 * 10**9, 34 * 10**9, 30 * 10**9]
    rec = record(flows={'np': 45_000.0}, average={'E': 225_000.0})
    assert shown('roe', {'value': 1.0}, rec, nine_months())['parts'] == [41 * 10**9, 34 * 10**9, 30 * 10**9]
    # The record's own profit differs from the row's: the row's months do not explain it.
    assert 'parts' not in shown('roe', {'value': 1.0}, record(flows={'np': 46_000.0}, average={'E': 230_000.0}), nine_months())
    year = record(base=LAST_YEAR, flows={}, year_flows={'np': 41_000.0}, year_average={'E': 205_000.0})
    alone = shown('roe', {'value': 1.0}, year, nine_months(prior=None))
    assert alone['calc'] == [41 * 10**9, 205 * 10**9] and 'parts' not in alone
