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
