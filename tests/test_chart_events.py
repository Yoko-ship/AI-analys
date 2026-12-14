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
    event, = chart_events.report_events([report()], rows, {'2026Q3': 12.5}, today=TODAY)
    assert (event['date'], event['period'], event['period_end']) == ('2026-10-29', '2026Q3', '2026-09-30')
    assert event['income'] == {'kind': 'revenue', 'value': 8771988231000.0}
    assert (event['net_income'], event['eps']) == (1379742486000.0, 12.5)


def test_eps_before_a_split_is_marked_as_per_old_share():
    from types import SimpleNamespace
    rows = {'2026-09-30': [row('net_income', '7')]}
    split = (SimpleNamespace(ex_date='2026-11-15'),)
    event, = chart_events.report_events([report()], rows, {'2026Q3': 12.5}, actions=split, today=TODAY)
    assert event['before_split'] is True
    event, = chart_events.report_events([report()], rows, {}, actions=split, today=TODAY)
    assert event['before_split'] is False


def test_bank_and_insurer_income_is_named_for_what_it_is():
    for metric in ('interest_income', 'net_insurance_revenue'):
        event, = chart_events.report_events([report()], {'2026-09-30': [row(metric, '10')]}, {}, today=TODAY)
        assert event['income'] == {'kind': metric, 'value': 10000.0}
        assert event['net_income'] is None and event['eps'] is None
    # A company's interest income is a side line, never its revenue.
    rows = {'2026-09-30': [row('interest_income', '5'), row('revenue', None, 'missing'), row('net_income', '7')]}
    event, = chart_events.report_events([report()], rows, {}, today=TODAY)
    assert event['income'] is None


def test_unproven_amounts_make_no_badge():
    blocked = {'2026-09-30': [row('revenue', '10', 'blocked'), row('net_income', None, 'missing')]}
    assert chart_events.report_events([report()], blocked, {}, today=TODAY) == []
    assert chart_events.report_events([report()], {}, {}, today=TODAY) == []


def test_publication_dates_that_cannot_be_true_are_skipped():
    rows = {'2026-09-30': [row('net_income', '7')], '2026-12-31': [row('net_income', '7', end='2026-12-31')]}
    for bad in (report(published_at='2026-09-01'), report(published_at=None), report(published_at='2027-01-05'),
                report(report_form='MSFO'), report(year=2026, quarter=0, published_at='2026-12-01')):
        assert chart_events.report_events([bad], rows, {}, today=TODAY) == []


def test_year_end_filed_as_annual_and_q4_is_one_badge_on_the_first_publication():
    rows = {'2025-12-31': [row('net_income', '7', end='2025-12-31')]}
    events = chart_events.report_events([
        report(year=2025, quarter=0, published_at='2026-07-09T10:00:00'),
        report(year=2025, quarter=4, published_at='2026-02-10T10:00:00')], rows, {}, today=TODAY)
    assert [(e['date'], e['period']) for e in events] == [('2026-02-10', '2025')]


def test_route_answers_ok_empty_for_an_unknown_security(authenticated_reader):
    import importlib
    from fastapi.testclient import TestClient
    body = TestClient(importlib.import_module('api').app).get('/api/company/ZZZZ/chart-events').json()
    assert body == {'ok': True, 'ticker': 'ZZZZ', 'items': []}
