"""ТЗ «единый расчёт» §3, §5, §7: «Сравнение» shows the figures of every other page and multiplies no part of a year."""
import pytest

from server.comparison import twelve

BASE = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}
CELLS = {'roe': {'value': 12.9, 'annualised': True, 'unit': '%'}, 'roa': {'value': 1.5, 'unit': '%'}, 'cost_income': {'value': 14.0, 'unit': '%'},
         'pe': {'value': 7.4, 'unit': 'x'}, 'pb': {'value': 1.7, 'unit': 'x'}, 'ps': {'value': 2.0, 'unit': 'x', 'estimate': True},
         'assets': {'value': 5, 'unit': 'UZS'}}


def judged(value, *marks):
    return {'value': value, 'status': marks[0] if marks else 'ok', 'marks': list(marks)}


RECORD = {'end': '2026-09-30', 'base': BASE, 'metrics': {'roe': judged(13.6), 'roa': judged(1.6), 'cir': judged(15.0, 'one_off'), 'nm': judged(4.0)}}
ITEM = {'pe': {'value': None, 'mark': 'loss', 'marks': ['loss'], 'period': BASE}, 'pb': {'value': 1.76, 'mark': 'ok', 'marks': [], 'period': {'kind': 'date', 'end': '2026-09-30'}}}


def test_the_latest_period_takes_the_figures_every_page_shows():
    got = twelve.lay(CELLS, RECORD, ITEM, '2026-09-30')
    assert (got['roe']['value'], got['roe']['mark'], got['roe']['twelve']) == (13.6, 'ok', BASE)
    assert (got['cost_income']['value'], got['cost_income']['mark']) == (15.0, 'one_off')
    assert got['pe']['value'] is None and got['pe']['mark'] == 'loss' and got['pe']['status'] == 'unavailable'
    assert got['pb']['value'] == 1.76 and 'net_margin' not in got, 'a row the profile has no cell for is not added'
    assert got['assets'] is CELLS['assets'] and CELLS['roe']['value'] == 12.9


def row(year, quarter, profit, equity, assets=1000.0, **kw):
    return {'year': year, 'quarter': quarter, 'net_income': profit, 'revenue': None, 'total_equity': equity, 'total_assets': assets, **kw}


def test_an_earlier_unfinished_period_is_counted_over_twelve_months():
    fin = row(2026, 1, 20.0, 110.0, annual=row(2025, 0, 70.0, 100.0), prior=row(2025, 1, 10.0, 90.0))
    got = twelve.earlier(CELLS, fin, {'net_income': 5.0, 'total_equity': 80.0, 'total_assets': 900.0})
    assert got['roe']['value'] == pytest.approx(80 / 100 * 100)  # 70 + 20 - 10 over the average of 110 and 90
    assert got['roe']['twelve'] == {'kind': 'ttm', 'year': 2026, 'end': '2026-03-31'}


def test_without_last_years_months_the_last_full_year_stands():
    fin = row(2026, 1, 20.0, 110.0, annual=row(2025, 0, 70.0, 100.0), prior=None)
    got = twelve.earlier(CELLS, fin, {'net_income': 5.0, 'total_equity': 80.0, 'total_assets': 900.0})
    assert got['roe']['value'] == pytest.approx(70 / 90 * 100)
    assert got['roe']['twelve'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}


def test_no_part_of_a_year_is_multiplied_when_nothing_else_is_filed():
    got = twelve.earlier(CELLS, row(2026, 1, 20.0, 110.0, annual=None, prior=None), {})
    assert got['roe']['value'] is None and got['roe']['mark'] == 'no_data'
    assert got['ps']['value'] is None, 'an estimate off a part of the year is gone too'
    assert got['pe'] is CELLS['pe']


def test_a_loss_and_a_capital_below_zero_are_words_not_dashes():
    fin = row(2026, 1, -90.0, -5.0, annual=row(2025, 0, 70.0, 100.0), prior=row(2025, 1, 10.0, 90.0))
    got = twelve.earlier({**CELLS, 'pe': {'value': None}}, fin, {})
    assert (got['pe']['mark'], got['pb']['mark']) == ('loss', 'negative_equity')


def test_negative_equity_is_said_in_words():
    fin = row(2026, 1, 20.0, -110.0, annual=row(2025, 0, 70.0, -100.0), prior=row(2025, 1, 10.0, -90.0))
    assert twelve.earlier(CELLS, fin, {})['roe']['mark'] == 'negative_equity'
