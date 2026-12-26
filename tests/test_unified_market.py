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
    september = {**june, 'quarter': 3}
    assert market.overlay(old, record(), september, date(2026, 12, 26))['pe']['period'] == BASE
