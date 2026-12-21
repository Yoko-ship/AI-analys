"""Dividend and report badges on the price charts (server/company/chart_events.py)."""
from datetime import date

import pytest

from server.company import chart_events

TODAY = date(2026, 12, 14)


def dividend(**extra):
    return {'filing_id': '1', 'decision_date': '2026-06-29', 'pub_date': '2026-07-09T19:15:04',
            'ordinary_amount': 372.57, 'preferred_amount': 288.5, 'ordinary_start': '2026-06-30',
            'ordinary_end': '2026-08-27', 'preferred_start': None, 'preferred_end': None, **extra}


def row(metric, value, quality='valid', end='2026-09-30'):
    return {'metric_id': metric, 'value': value, 'quality': quality, 'unit': 'UZS_thousand',
            'role': 'PRIMARY', 'raw_label': metric, 'period_end': end}


def test_a_dividend_shows_the_amount_of_the_charted_share_class():
    ordinary, = chart_events.dividend_events([dividend()], preferred=False, actions=(), today=TODAY)
    assert (ordinary['type'], ordinary['date'], ordinary['amount']) == ('dividend', '2026-06-29', 372.57)
    assert (ordinary['pay_from'], ordinary['pay_to']) == ('2026-06-30', '2026-08-27')
    preferred, = chart_events.dividend_events([dividend()], preferred=True, actions=(), today=TODAY)
    assert preferred['amount'] == 288.5 and preferred['pay_from'] is None


@pytest.mark.parametrize('amount', [0.0, None])
def test_no_payout_means_no_badge(amount):
    assert chart_events.dividend_events([dividend(ordinary_amount=amount)], preferred=False, actions=(), today=TODAY) == []


def test_an_impossible_decision_date_falls_back_to_the_publication_day():
    event, = chart_events.dividend_events([dividend(decision_date='2108-10-02')], preferred=False, actions=(), today=TODAY)
    assert (event['date'], event['date_basis']) == ('2026-07-09', 'published')


def test_a_payout_before_a_split_is_marked_as_per_old_share():
    from types import SimpleNamespace
    split = (SimpleNamespace(ex_date='2026-08-01'),)
    event, = chart_events.dividend_events([dividend()], preferred=False, actions=split, today=TODAY)
    assert event['before_split'] is True
    event, = chart_events.dividend_events([dividend(decision_date='2026-08-01', pub_date='2026-08-05T10:00:00')], preferred=False, actions=split, today=TODAY)
    assert event['before_split'] is False


def report(**extra):
    return {'report_form': 'NSBU', 'year': 2026, 'quarter': 3, 'published_at': '2026-10-29T12:47:18', **extra}


def test_a_report_stands_on_its_publication_day_with_filed_amounts_in_soum():
    rows = {'2026-09-30': [row('revenue', '8771988231'), row('net_income', '1379742486')]}
    event, = chart_events.report_events([report()], rows, today=TODAY)
    assert (event['date'], event['period'], event['period_end']) == ('2026-10-29', '2026Q3', '2026-09-30')
    assert event['income'] == {'kind': 'revenue', 'value': 8771988231000.0}
    assert event['net_income'] == 1379742486000.0
    assert 'eps' not in event


def test_a_report_before_a_split_is_marked_as_per_old_share():
    from types import SimpleNamespace
    rows = {'2026-09-30': [row('net_income', '7')]}
    event, = chart_events.report_events([report()], rows, actions=(SimpleNamespace(ex_date='2026-11-15'),), today=TODAY)
    assert event['before_split'] is True
    event, = chart_events.report_events([report()], rows, today=TODAY)
    assert event['before_split'] is False


def test_insurer_income_is_named_for_what_it_is():
    event, = chart_events.report_events([report()], {'2026-09-30': [row('net_insurance_revenue', '10')]}, today=TODAY)
    assert event['income'] == {'kind': 'net_insurance_revenue', 'value': 10000.0}
    assert event['net_income'] is None
    # A company's interest income is a side line, never its revenue.
    rows = {'2026-09-30': [row('interest_income', '5'), row('revenue', None, 'missing'), row('net_income', '7')]}
    event, = chart_events.report_events([report()], rows, today=TODAY)
    assert event['income'] is None


# SQBN's 2025 annual as filed on the bank form (thousand UZS): the card showed
# line 1 alone, 10,80 trillion of «Процентные доходы», as the bank's income.
SQBN_2025 = [row('interest_income', '10798148130', end='2025-12-31'),
             row('noninterest_income', '7030153839', end='2025-12-31'),
             row('fx_income', '3084670386', end='2025-12-31'),
             row('noninterest_expense', '2222984073', end='2025-12-31'),
             row('fx_expense', '1606744795', end='2025-12-31'),
             row('net_income', '1880069362', end='2025-12-31')]
# Its total income with currency dealing net (financial_columns.bank_income):
# 1л + 4е − 5б, since its 4б gains exceed its 5б losses.
SQBN_2025_TOTAL = (10798148130 + 7030153839 - 1606744795) * 1000.0
# UZAL's 2025 annual on the commercial form №2: стр.010, 090, 110 and the
# interest line inside 110.
UZAL_2025 = [row('revenue', '694333485.1', end='2025-12-31'),
             row('other_operating_income', '34786021.3', end='2025-12-31'),
             row('finance_income', '5177247.5', end='2025-12-31'),
             row('interest_income', '5175636.2', end='2025-12-31'),
             row('net_income', '28065468.3', end='2025-12-31')]
ANNUAL_2025 = report(year=2025, quarter=0, published_at='2026-07-02T10:00:00')


def test_a_bank_card_shows_total_income_interest_plus_noninterest():
    event, = chart_events.report_events([ANNUAL_2025], {'2025-12-31': SQBN_2025}, today=TODAY, lender='bank')
    assert event['income'] == {'kind': 'total_income', 'value': SQBN_2025_TOTAL}
    assert event['net_income'] == 1880069362000.0


def test_a_bank_card_without_its_currency_lines_shows_the_filed_total():
    rows = [r for r in SQBN_2025 if r['metric_id'] not in ('fx_income', 'fx_expense')]
    event, = chart_events.report_events([ANNUAL_2025], {'2025-12-31': rows}, today=TODAY, lender='bank')
    assert event['income'] == {'kind': 'total_income', 'value': (10798148130 + 7030153839) * 1000.0}


def test_a_leasing_card_shows_every_income_line_of_form_2():
    event, = chart_events.report_events([ANNUAL_2025], {'2025-12-31': UZAL_2025}, today=TODAY, lender='leasing')
    assert event['income']['kind'] == 'total_income'
    assert event['income']['value'] == pytest.approx((694333485.1 + 34786021.3 + 5177247.5) * 1000)


def test_a_company_that_lends_nothing_keeps_its_revenue():
    event, = chart_events.report_events([ANNUAL_2025], {'2025-12-31': UZAL_2025}, today=TODAY)
    assert event['income'] == {'kind': 'revenue', 'value': pytest.approx(694333485100.0)}


@pytest.mark.parametrize('lender,rows', [
    ('bank', [r for r in SQBN_2025 if r['metric_id'] != 'noninterest_income']),
    ('bank', [{**r, 'value': None, 'quality': 'blocked'} if r['metric_id'] == 'noninterest_income' else r for r in SQBN_2025]),
    ('leasing', [r for r in UZAL_2025 if r['metric_id'] != 'finance_income']),
    ('leasing', [{**r, 'value': None, 'quality': 'blocked'} if r['metric_id'] == 'revenue' else r for r in UZAL_2025]),
])
def test_a_total_with_a_missing_or_unproven_part_is_left_out(lender, rows):
    event, = chart_events.report_events([ANNUAL_2025], {'2025-12-31': rows}, today=TODAY, lender=lender)
    assert event['income'] is None and event['net_income'] is not None


@pytest.mark.parametrize('kind,name,lender', [
    ('bank', '"O\'zbekiston sanoat - qurilish banki" aksiyadorlik tijorat banki', 'bank'),
    ('financial', '"O\'zagrolizing" aksiyadorlik jamiyati', 'leasing'),
    ('financial', '"UzMED-lizing" aksiyadorlik jamiyati lizing kompaniyasi', 'leasing'),
    # The exchange and insurers file the same forms but lend nothing.
    ('financial', '"O\'zbekiston respublika tovar-xomashyo birjasi" aksiyadorlik jamiyati', None),
    ('insurance', '"Kafolat" sug\'urta kompaniyasi', None),
    ('industry', '"Kvarts" aksiyadorlik jamiyati', None),
])
def test_which_issuers_report_a_total_income(kind, name, lender):
    assert chart_events.lender_kind(kind, name) == lender


def test_unproven_amounts_make_no_badge():
    blocked = {'2026-09-30': [row('revenue', '10', 'blocked'), row('net_income', None, 'missing')]}
    assert chart_events.report_events([report()], blocked, today=TODAY) == []
    assert chart_events.report_events([report()], {}, today=TODAY) == []


def test_publication_dates_that_cannot_be_true_are_skipped():
    rows = {'2026-09-30': [row('net_income', '7')], '2026-12-31': [row('net_income', '7', end='2026-12-31')]}
    for bad in (report(published_at='2026-09-01'), report(published_at=None), report(published_at='2027-01-05'),
                report(report_form='MSFO'), report(year=2026, quarter=0, published_at='2026-12-01')):
        assert chart_events.report_events([bad], rows, today=TODAY) == []


def test_year_end_filed_as_annual_and_q4_is_one_badge_on_the_first_publication():
    rows = {'2025-12-31': [row('net_income', '7', end='2025-12-31')]}
    events = chart_events.report_events([
        report(year=2025, quarter=0, published_at='2026-07-09T10:00:00'),
        report(year=2025, quarter=4, published_at='2026-02-10T10:00:00')], rows, today=TODAY)
    assert [(e['date'], e['period']) for e in events] == [('2026-02-10', '2025')]


@pytest.fixture
def uztl(monkeypatch):
    """UZTL as filed: 39 closed periods, whose EPS check reads the whole market once per period."""
    import catalogue.filings
    import dividends
    import financial_analysis.report_investor_metrics as investor
    import issuer_financials
    import securities_catalog
    periods = [(y, q) for y in range(2016, 2026) for q in (1, 2, 3, 0)][:39]
    ends = {0: '12-31', 1: '03-31', 2: '06-30', 3: '09-30'}
    reports = [report(year=y, quarter=q, published_at=f'{y + (q == 0)}-{ {0: "02", 1: "04", 2: "07", 3: "10"}[q] }-28') for y, q in periods]
    rows = {f'{y}-{ends[q]}': [row('revenue', '5'), row('net_income', '7')] for y, q in periods}
    checked = []

    def metrics(_issuer, _standard, _scope, period, *_):
        checked.append(period)
        return [{'metric_code': 'book_value_per_share', 'value': 9.0}, {'metric_code': 'eps_basic', 'value': 12.5}]

    monkeypatch.setattr(securities_catalog, 'get_securities_map', lambda: {'UZTL': {}, 'UZTLP': {'is_preferred': True}})
    monkeypatch.setattr(dividends, 'read_snapshot', lambda _ticker: [dividend()])
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda _ticker: {'id': '1', 'ticker': 'UZTL'})
    monkeypatch.setattr(issuer_financials, 'report_rows', lambda *_: [])
    monkeypatch.setattr(catalogue.filings, 'get_company_reports', lambda _ticker: reports)
    monkeypatch.setattr(chart_events, '_filed_rows', lambda *_: rows)
    monkeypatch.setattr(investor, '_metrics_at', metrics)
    return checked


def test_badges_never_wait_for_the_eps_check_of_every_period(uztl):
    """UZTL's badges took 12-20 s locally, all of it EPS, so the live chart showed none."""
    events = chart_events.load('UZTL', today=TODAY)
    assert [sum(e['type'] == kind for e in events) for kind in ('report', 'dividend')] == [39, 1]
    assert uztl == []


def test_eps_is_checked_for_the_one_opened_period(uztl):
    assert chart_events.report_eps('uztl', '2025Q2', today=TODAY) == 12.5
    assert chart_events.report_eps('UZTL', '2024', today=TODAY) == 12.5
    assert uztl == ['2025Q2', '2024']


def test_eps_is_left_out_for_a_preferred_share_and_a_period_without_a_badge(uztl):
    assert chart_events.report_eps('UZTLP', '2025Q2', today=TODAY) is None
    for period in ('2026Q3', '2030', 'nonsense', ''):
        assert chart_events.report_eps('UZTL', period, today=TODAY) is None
    assert uztl == []


def test_a_failed_eps_check_is_no_eps(uztl, monkeypatch):
    import financial_analysis.report_investor_metrics as investor
    monkeypatch.setattr(investor, '_metrics_at', lambda *_: 1 / 0)
    assert chart_events.report_eps('UZTL', '2025Q2', today=TODAY) is None


def test_a_bank_chart_reads_its_total_income(uztl, monkeypatch):
    import catalogue.filings
    import catalogue.organization
    monkeypatch.setattr(catalogue.filings, 'get_company_reports', lambda _ticker: [ANNUAL_2025])
    monkeypatch.setattr(catalogue.filings, 'get_company_index',
                        lambda _ticker: {'company_name': 'Sanoat qurilish banki', 'sector': 'finance'})
    monkeypatch.setattr(catalogue.organization, 'filing_org_type', lambda _ticker: 'bank')
    monkeypatch.setattr(chart_events, '_filed_rows', lambda *_: {'2025-12-31': SQBN_2025})
    report_event, = [e for e in chart_events.load('UZTL', today=TODAY) if e['type'] == 'report']
    assert report_event['income'] == {'kind': 'total_income', 'value': SQBN_2025_TOTAL}


def test_route_answers_ok_empty_for_an_unknown_security(authenticated_reader):
    import importlib
    from fastapi.testclient import TestClient
    body = TestClient(importlib.import_module('api').app).get('/api/company/ZZZZ/chart-events').json()
    assert body == {'ok': True, 'ticker': 'ZZZZ', 'items': []}


def test_eps_route_answers_ok_empty_for_an_unknown_security(authenticated_reader):
    import importlib
    from fastapi.testclient import TestClient
    body = TestClient(importlib.import_module('api').app).get('/api/company/ZZZZ/chart-events/eps?period=2026Q2').json()
    assert body == {'ok': True, 'ticker': 'ZZZZ', 'period': '2026Q2', 'eps': None}
