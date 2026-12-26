"""ТЗ «единый расчёт» §3: no part of a year is multiplied up to a whole one,
in the statement columns and in the reading of one report alike."""
import pytest

from catalogue import ratios as catalogue_ratios, switches
from financial_columns import ratios


@pytest.fixture
def calculation(monkeypatch):
    def choose(new):
        monkeypatch.setattr(switches, 'unified', lambda: new)
    choose(True)
    return choose


def fact(metric, value, end, start=None):
    return {'metric_id': metric, 'value': str(value), 'period_end': end, 'period_start': start, 'kind': 'flow' if start else 'stock', 'quality': 'valid',
            'standard': 'NSBU', 'scope': 'separate', 'issuer_id': '1', 'source_form': 'F2' if start else 'F1', 'unit': 'UZS_thousand', 'raw_label': metric}


def facts(prior=True):
    rows = [fact('net_income', 70, '2025-12-31', '2025-01-01'), fact('net_income', 60, '2026-09-30', '2026-01-01'),
            fact('net_income', 25, '2026-06-30', '2026-01-01')]
    if prior:
        rows.append(fact('net_income', 40, '2025-09-30', '2025-01-01'))
    return rows + [fact('total_equity', v, end) for v, end in ((200, '2025-09-30'), (240, '2025-12-31'), (300, '2026-06-30'), (400, '2026-09-30'))]


def roe(rows, basis, end='2026-09-30'):
    return next(r for r in ratios.calculate(rows, ticker='AAA', template='industry', end=end, basis=basis) if r['metric_id'] == 'roe')


@pytest.mark.parametrize('basis', ['ytd', 'quarter'])
def test_an_interim_column_counts_the_twelve_months_to_its_end(calculation, basis):
    got = roe(facts(), basis)
    assert float(got['value']) == pytest.approx((70 + 60 - 40) / 300 * 100)
    assert got['twelve_months'] is True and got['annualized'] is False and '12 /' not in got['formula'] and '× 4' not in got['formula']


def test_without_last_years_months_an_interim_column_has_no_figure(calculation):
    got = roe(facts(prior=False), 'ytd')
    assert got['value'] is None and got['reason']


def test_a_full_year_is_as_it_was(calculation):
    rows = [*facts(), fact('total_equity', 160, '2024-12-31')]
    got = roe(rows, 'annual', '2025-12-31')
    calculation(False)
    assert got == roe(rows, 'annual', '2025-12-31') and float(got['value']) == 35


def test_the_switch_brings_the_scaled_column_back(calculation):
    calculation(False)
    got = roe(facts(), 'ytd')
    assert float(got['value']) == pytest.approx(60 / 320 * 100 * 12 / 9) and got['annualized'] is True


def filed(*lines):
    keys = ('net_income', 'total_equity', 'total_assets', 'operating_expenses', 'revenue')
    row = {k: v * 1_000_000 for k, v in zip(keys, lines)}
    return {**row, 'total_liabilities': row['total_assets'] - row['total_equity']}


@pytest.fixture
def stored(monkeypatch):
    years, quarters = {'2025': filed(70, 240, 950, 45, 480)}, {'2026Q3': filed(60, 400, 1040, 33, 360), '2025Q3': filed(40, 200, 960, 28, 310)}
    monkeypatch.setattr(catalogue_ratios, '_catalog_series', lambda ticker, form, quarterly: quarters if quarterly else years)
    monkeypatch.setattr(catalogue_ratios, '_filed_periods', lambda *a: set())
    return years, quarters


def test_the_reading_of_an_interim_report_counts_twelve_months(calculation, stored):
    got = catalogue_ratios.get_cached_catalog_period('AAA', 'NSBU', 2026, 3)
    assert got['metrics']['ROE'] == 30.0 and got['metrics']['ROA'] == 9.0
    assert got['annualized'] is False and got['twelve']['base'] == {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}
    assert got['twelve']['flows']['operating_expenses'] == 50e6 and got['twelve']['average']['total_equity'] == 300e6


def test_it_falls_back_to_the_last_full_year_and_then_to_nothing(calculation, stored):
    years, quarters = stored
    del quarters['2025Q3']
    got = catalogue_ratios.get_cached_catalog_period('AAA', 'NSBU', 2026, 3)
    assert got['twelve']['base'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    assert got['metrics']['ROE'] == catalogue_ratios.get_cached_catalog_period('AAA', 'NSBU', 2025)['metrics']['ROE']
    years.clear()
    got = catalogue_ratios.get_cached_catalog_period('AAA', 'NSBU', 2026, 3)
    assert got['metrics']['ROE'] is None and got['twelve']['base'] is None


def test_the_old_reading_comes_back_with_the_switch(calculation, stored):
    calculation(False)
    got = catalogue_ratios.get_cached_catalog_period('AAA', 'NSBU', 2026, 3)
    assert got['annualized'] is True and 'twelve' not in got and got['metrics']['ROE'] == 20.0
