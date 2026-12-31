"""One reading of a filing behind every table: the stored row takes the lines
the catalogue has checked before anything is divided by it."""
import pytest

from server.catalog import issuer_model
from server.comparison import twelve
from server.metrics import checked, coefficients

DAY = '2026-09-30'
# TNBN: the balance of September is split by currency; the profit of 2025 was read off the income line.
TNBN = {'kind': 'bank', 'end': DAY, 'checked': {
    DAY: {'total_assets': 22525366462.0, 'total_liabilities': 19798354289.0, 'total_equity': 2727012173.0, 'net_income': 34043865.0, 'cash': 700.0},
    '2025-12-31': {'total_assets': 21767899109.0, 'total_liabilities': 19675758850.0, 'total_equity': 2092140259.0, 'net_income': 24936908.0}},
    'years': {'2025': {'roe': {'value': 1.24, 'status': 'ok', 'marks': []}, 'roa': {'value': 0.13, 'status': 'ok', 'marks': []}, 'cir': {'value': None, 'status': 'no_data', 'marks': ['no_data']}}}}
HALF = {'total_assets': 9165004164.0, 'total_liabilities': 8899075879.0, 'total_equity': 265928285.0, 'net_income': 34043865.0, 'cash': 205.0, 'customer_funds': 9.0, 'loan_portfolio': None}


def test_a_column_of_a_split_balance_gives_way_to_the_checked_one():
    got = checked.settle(HALF, TNBN, DAY)
    assert (got['total_assets'], got['total_equity'], got['net_income']) == (22525366462.0, 2727012173.0, 34043865.0)
    assert (got['cash'], got['customer_funds'], got['loan_portfolio']) == (700.0, None, None), 'the lines beside it are of the same wrong column'


def test_a_year_takes_its_checked_profit_and_the_missing_balance():
    got = checked.series({'2025': {'net_income': 523054504.0, 'total_assets': None, 'total_liabilities': 19675758850.0, 'cash': 5.0}, '2019': {'net_income': 1.0}}, TNBN)
    assert (got['2025']['net_income'], got['2025']['total_assets'], got['2025']['cash']) == (24936908.0, 21767899109.0, 5.0)
    assert got['2019'] == {'net_income': 1.0}, 'a period the catalogue does not hold stays as stored'


def test_rounding_and_no_record_change_nothing():
    row = {**HALF, **TNBN['checked'][DAY], 'total_assets': 22525366462.4}
    assert checked.settle(row, TNBN, DAY) is row and checked.settle(HALF, None, DAY) is HALF and checked.settle(HALF, TNBN, '2024-12-31') is HALF


def test_the_market_row_and_its_debt_share():
    row = {'year': 2026, 'quarter': 3, 'net_income': 34043865.0, 'total_liabilities': 8899075879.0, 'cash': 205.0, 'balance': {'assets_end': 9165004164.0, 'equity_end': 265928285.0, 'assets_start': None},
           'annual': {'year': 2025, 'quarter': 0, 'net_income': 523054504.0, 'total_liabilities': 19675758850.0, 'balance': None}, 'prior': None}
    got = checked.market_row(row, TNBN)
    assert got['balance'] == {'assets_end': 22525366462.0, 'equity_end': 2727012173.0, 'assets_start': None}
    assert (got['total_liabilities'], got['annual']['net_income'], got['prior']) == (19798354289.0, 24936908.0, None) and 'total_assets' not in got
    calc = {'value': 97.098, 'period': '2026Q3', 'operands': {'total_liabilities': 8899075879.0, 'total_assets': 9165004164.0}}
    record = {**TNBN, 'metrics': {}, 'refused_ends': []}
    from datetime import date
    table = coefficients.ratios({'TNBN': {'debt_ratio': 97.098, 'calculations': {'debt_ratio': calc}}}, {'TNBN': record}, date(2026, 12, 27))
    assert table['TNBN']['debt_ratio'] == pytest.approx(87.89, abs=0.01) and table['TNBN']['calculations']['debt_ratio']['operands']['total_assets'] == 22525366462.0


def test_only_a_balance_that_adds_up_is_laid():
    lines = {'F1:400': [100.0, 100.0], 'F1:770': [60.0, 10.0], 'F1:480': [40.0, 40.0], 'F2:270': [7.0, 8.0], 'F2:010': [50.0, 60.0]}
    co = issuer_model.issuer('X', 'industry', ['2024', '2025'], {k: [v * 1e6 for v in row] for k, row in lines.items()})
    got = checked.lines_of(co, {'points': {'A': {'2025-06-30': 3.0}, 'E': {'2025-06-30': 2.0}}})
    assert got['2024-12-31']['total_equity'] == pytest.approx(40e6) and got['2024-12-31']['revenue'] == pytest.approx(50e6)
    assert 'total_assets' not in got['2025-12-31'] and got['2025-12-31']['net_income'] == pytest.approx(8e6)
    assert got['2025-06-30'] == {'total_assets': 3000.0, 'total_equity': 2000.0}


def test_a_banks_non_interest_income_is_checked_like_its_interest_income():
    lines = {'BANK_PL:1л': [100.0, 110.0], 'BANK_PL:4е': [40.0, 50.0]}
    co = issuer_model.issuer('X', 'bank', ['2024', '2025'], {k: [v * 1e6 for v in row] for k, row in lines.items()})
    held = checked.lines_of(co, None)
    assert held['2025-12-31'] == {'revenue': pytest.approx(110e6), 'noninterest_income': pytest.approx(50e6)}
    record = {'kind': 'bank', 'checked': held}
    assert checked.settle({'revenue': 110e6, 'noninterest_income': 5.0}, record, '2025-12-31')['noninterest_income'] == pytest.approx(50e6)
    row = {'revenue': 110e6}
    assert checked.settle(row, record, '2025-12-31') is row, 'a table that does not hold the line is not given it'


CELLS = {'roe': {'value': 77.0, 'unit': '%'}, 'roa': {'value': 3.0, 'unit': '%'}, 'cost_income': {'value': 14.0}, 'pe': {'value': 1136.9, 'base_period': '2025A'}, 'pb': {'value': 1.5}, 'ps': {'value': None}}


def test_a_full_year_has_the_catalogues_returns_and_the_rules_of_the_price():
    got = twelve.yearly(CELLS, TNBN, {'net_income': 5.0, 'total_equity': 9.0}, '2025-12-31')
    assert (got['roe']['value'], got['roa']['value'], got['cost_income']['mark']) == (1.24, 0.13, 'no_data')
    assert (got['pe']['mark'], got['pe']['twelve'], got['pe']['base_period']) == ('over_100', {'kind': 'year', 'year': 2025, 'end': '2025-12-31'}, '2025A'), 'saved comparisons and the export track the basis by its code'
    loss = twelve.yearly(CELLS, TNBN, {'net_income': -5.0, 'total_equity': -9.0}, '2025-12-31')
    assert (loss['pe']['mark'], loss['pb']['mark']) == ('loss', 'negative_equity')


def test_a_line_read_past_the_stored_row_is_settled_too():
    cells = {'total_liabilities': {'value': 8899075879e3, 'source': 'x'}, 'assets': {'value': None}, 'net_profit': {'value': 34043865e3}}
    got = twelve.settle(cells, TNBN, DAY)
    assert got['total_liabilities'] == {'value': 19798354289e3, 'source': 'x'} and got['net_profit'] is cells['net_profit'] and got['assets'] is cells['assets']


def test_a_wrong_year_does_not_make_a_false_twelve_months():
    """MCBA: 2025 was stored with −690 bn and no income (the year is +161 bn of 3 565);
    nine months of 2025 hold more income than that year, so 2025 itself stands."""
    from datetime import date
    from server.catalog import issuer_twelve
    from unified import periods
    record = {'kind': 'bank', 'checked': {'2025-12-31': {'net_income': 160.8e6, 'revenue': 3565.0e6}}}
    fin = {'year': 2026, 'quarter': 3, 'net_income': -50.4e6, 'revenue': 4547.9e6, 'annual': {'year': 2025, 'quarter': 0, 'net_income': -690.1e6, 'revenue': None},
           'prior': {'year': 2025, 'quarter': 3, 'net_income': 90.9e6, 'revenue': 3876.5e6}}
    settled = periods.settle(checked.market_row(fin, record))
    assert settled['prior'] is None and settled['prior_refused'] == 'exceeds_its_year' and settled['annual']['net_income'] == 160.8e6
    raw = {'end': DAY, 'annual': False, 'flows': {'NP': 19516.4, 'II': 4236207.0}, 'refuted': [], 'points': {}}
    got = issuer_twelve.record('bank', raw, checked.market_row(fin, record), {2025: {'NP': 160.8e3, 'roe': 2.8, 'roa': 0.6}}, date(2026, 12, 27))
    assert got['base'] == {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'} and got['metrics']['roe']['value'] == 2.8
    # Stored as it was, the same row summed to a loss of 831 bn.
    assert issuer_twelve.record('bank', raw, fin, {2025: {'NP': 160.8e3, 'roe': 2.8}}, date(2026, 12, 27))['flows']['NP'] == pytest.approx(-831.4e3, rel=1e-3)


def test_the_margin_stands_on_the_year_of_the_multiples():
    from datetime import date
    from server.catalog import issuer_twelve
    raw = {'end': DAY, 'annual': False, 'flows': {}, 'refuted': [], 'points': {}}
    fin = {'year': 2026, 'quarter': 3, 'net_income': 9.0, 'revenue': 90.0, 'prior': None, 'annual': {'year': 2025, 'quarter': 0, 'net_income': 5.0, 'revenue': 50.0}}
    nm = lambda years, kind='industry': issuer_twelve.record(kind, raw, fin, years, date(2026, 12, 27))['metrics'].get('nm')
    assert nm({2025: {'eq': 4.0}})['value'] == pytest.approx(10.0)
    assert nm({2025: {'np': 5.0, 'rev': None, 'nm': None}})['value'] is None, 'a line the catalogue holds or refuses is not gone round'
    assert nm({2025: {}}, 'bank') is None


def _worker_reads(ticker):
    return checked.record_for(ticker), checked.lines_at_hand(ticker)


def test_a_worker_process_reads_the_records_it_was_started_with(monkeypatch):
    from server import parallel
    monkeypatch.setattr(parallel, 'workers', lambda jobs: 1)
    (found, error), (none, _) = parallel.each(_worker_reads, ['TNBN', 'X'], {'TNBN': {**TNBN, 'metrics': {}}})
    lines = {'checked': TNBN['checked'], 'refused_lines': None, 'refused_ends': None, 'disputed': None, 'unsound': None}
    assert not error and found == ({'kind': 'bank', **lines}, lines) and none == (None, None)


def _worker_loads_the_records_module(ticker):
    from server.metrics import base
    return checked.record_for(ticker) is not None and base._records.held is None


def test_a_worker_keeps_the_records_it_was_given_when_their_module_loads(monkeypatch):
    """30.12.2026: a task's own module loads `base`, which put its readers over
    the given records, and every worker read every issuer in processes of its own."""
    from server import parallel
    monkeypatch.setattr(parallel, 'workers', lambda jobs: 1)
    assert parallel.each(_worker_loads_the_records_module, ['TNBN'], {'TNBN': {**TNBN, 'metrics': {}}}) == [(True, None)]


def test_the_reports_words_name_the_checked_amounts(monkeypatch):
    import issuer_financials as financials
    monkeypatch.setattr(financials, 'get_financials_series', lambda *a: {'2025': {'net_income': 523054504.0, 'total_assets': None}})
    monkeypatch.setattr(financials, 'get_financials_series_quarterly', lambda *a: {'2026Q3': dict(HALF)})
    issuer = {'id': 'none', 'ticker': 'TNBN', 'name': 'Turonbank', 'sector': 'banks', 'isin': None, 'security': {}, 'index': {}}
    monkeypatch.setattr(checked, '_read', lambda: {'TNBN': TNBN})
    got = {o['metric']: o['raw'] for o in financials.financial_snapshot(issuer, 'nsbu', None, 'separate')['observations']}
    assert float(got['total_assets']) == 22525366462.0


def test_a_kept_report_is_made_again_when_its_checked_lines_arrive(monkeypatch):
    from reporting import read_cache
    held = {}
    monkeypatch.setattr(checked, '_held', lambda: held)
    monkeypatch.setattr(read_cache.catalogue_version, 'of', lambda issuer, figures: figures)
    issuer = {'id': 'none', 'ticker': 'TNBN'}
    before = read_cache._revision(issuer, 'nsbu', 'separate', 'ru', 'same')
    held['TNBN'] = TNBN
    after = read_cache._revision(issuer, 'nsbu', 'separate', 'ru', 'same')
    assert before != after == read_cache._revision(issuer, 'nsbu', 'separate', 'ru', 'same')


@pytest.mark.parametrize('entry', ['server.market.routes', 'analysis_monitor'])
def test_each_process_that_writes_reports_has_the_checked_lines(entry, tmp_path):
    """In a process of its own: here another test may already have loaded them."""
    import os, pathlib, subprocess, sys
    root = pathlib.Path(checked.__file__).resolve().parents[2]
    code = f'import {entry}\nfrom server.metrics import checked\nassert checked._read and checked._held'
    env = {**os.environ, 'DATABASE_BACKEND': 'sqlite', 'DATABASE_URL': '', 'APP_DATA_DIR': str(tmp_path), 'CATALOG_DB_PATH': str(tmp_path / 'c.db')}
    done = subprocess.run([sys.executable, '-c', code], cwd=root, env=env, capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr[-800:]


def test_every_worker_task_that_reads_reports_is_given_the_records(monkeypatch):
    from server.company import chart_events, summaries
    from server.metrics import base
    from server.terminal import market_table, service
    given = []
    monkeypatch.setattr(base, 'current', lambda: {'TNBN': TNBN})
    for module in (chart_events, summaries, market_table):
        monkeypatch.setattr(module.parallel, 'each', lambda task, jobs, records=None: given.append(records) or [])
    monkeypatch.setattr(market_table.parallel, 'workers', lambda jobs: 2)
    monkeypatch.setattr(service, 'universe', lambda: [{'ticker': 'TNBN', 'kind': 'bank'}])
    monkeypatch.setattr(market_table.histories, 'get', lambda *a: None)
    monkeypatch.setattr(chart_events, '_tickers', lambda: ['TNBN'])
    monkeypatch.setattr(summaries, '_tickers', lambda: ['TNBN'])
    chart_events._load_all(), summaries._load_all(), market_table._read_reports()
    assert given == [{'TNBN': TNBN}] * 3
