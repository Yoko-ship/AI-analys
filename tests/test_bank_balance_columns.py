"""Which date each amount column of a bank's quarterly balance (BANK_BS) stands for.

The quarterly bank form has two amount columns and no column headings. The
right one is the reporting date. The left one is the opening balance, and
banks read «opening» two ways: Agrobank files the start of the quarter
(9M 2026 left column = its Q2 2026 closing, Openinfo reports 1296 and 1317),
Orient Finans the start of the year. Read as the previous year end, the left
column of a nine-month filing put the June balance into the annual column.

Some banks fill only the left column (SQB and BRB, Q2 and Q3 2026): there
the left column is the reporting date, and its equity moves by the period's
profit from the year-end balance.
"""
import json
from decimal import Decimal
from pathlib import Path

import pytest

from catalogue.storage import get_catalog_conn
from financial_columns import bank_history, observations, service, source_store

FIXTURES = Path('tests/fixtures/openinfo')


@pytest.fixture
def store(monkeypatch, tmp_path):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))


def record(name, *, ticker, issuer_id, year, quarter):
    book = json.loads((FIXTURES / f'{name}.json').read_text(encoding='utf-8'))
    source_store.record_nsbu(ticker=ticker, issuer_id=issuer_id, year=year, quarter=quarter, template='bank',
                             data={'ok': True, 'income': book, 'balance': book},
                             urls={'excel_url': book['source_url'], 'published_at': book['captured_at']})


def company(ticker, issuer_id, name='bank'):
    c = get_catalog_conn()
    with c:
        c.execute('INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES (?,?,?)', (ticker, name, issuer_id))
    c.close()


def balance(issuer_id, code):
    """{(period_end, role): value} of one BANK_BS line across every stored filing."""
    rows = observations.nsbu(source_store.read(issuer_id, standard='NSBU', scope='separate'))
    return {(r['period_end'], r['role']): r['value'] for r in rows
            if r['source_form'] == 'BANK_BS' and r['source_code'] == code and r['value'] is not None}


def test_a_nine_month_opening_column_is_the_quarter_start_not_the_year_end(store):
    record('agba_2025_bank_form', ticker='AGBA', issuer_id='19', year=2025, quarter=0)
    record('agba_2026q3_bank_form', ticker='AGBA', issuer_id='19', year=2026, quarter=3)
    assets = balance('19', '14')
    assert assets[('2025-12-31', 'PRIMARY')] == '103596612644'
    assert ('2025-12-31', 'COMPARATIVE') not in assets          # was 118 431 903 760, the June balance
    assert assets[('2026-09-30', 'PRIMARY')] == '126508899705'
    # With the half-year filed (Openinfo 1296 closes at 118 431 903 760), the
    # left column takes the date of the closing balance it repeats.
    half = json.loads((FIXTURES / 'agba_2026q3_bank_form.json').read_text(encoding='utf-8'))
    for sheet in half['sheets']:
        for row in sheet['source_rows']:
            if len(row['cells']) == 3 and str(row['cells'][0]).startswith('14.'):
                row['cells'][2] = row['cells'][1]
    half['source_url'] = half['source_url'].replace('report_id=1317', 'report_id=1296')
    source_store.record_nsbu(ticker='AGBA', issuer_id='19', year=2026, quarter=2, template='bank',
                             data={'ok': True, 'income': half, 'balance': half},
                             urls={'excel_url': half['source_url'], 'published_at': '2026-07-30'})
    assert balance('19', '14')[('2026-06-30', 'COMPARATIVE')] == '118431903760'


def test_an_opening_column_nothing_dates_is_left_out(store):
    # Without the annual filing the left column could be either opening date.
    record('agba_2026q3_bank_form', ticker='AGBA', issuer_id='19', year=2026, quarter=3)
    assert set(balance('19', '14')) == {('2026-09-30', 'PRIMARY')}


def test_an_opening_column_equal_to_the_year_end_keeps_that_date(store):
    record('orfi_2025_bank_form', ticker='ORFI', issuer_id='orfi', year=2025, quarter=0)
    record('orfi_2026q3_bank_form', ticker='ORFI', issuer_id='orfi', year=2026, quarter=3)
    assets = balance('orfi', '14')
    assert assets[('2025-12-31', 'COMPARATIVE')] == assets[('2025-12-31', 'PRIMARY')]


def test_a_first_quarter_opening_column_is_the_year_end(store):
    # The start of the first quarter is the start of the year: both readings agree.
    record('agba_2026q3_bank_form', ticker='AGBA', issuer_id='19', year=2026, quarter=1)
    assert balance('19', '14')[('2025-12-31', 'COMPARATIVE')] == '118431903760'


@pytest.mark.parametrize('ticker, issuer_id, assets, equity, deposits', [
    ('SQBN', '30', '104272548442', '13052479941', '16782864693'),
    ('BRBN', '23', '40981055277', '5541146264', '2046851285'),
])
def test_a_balance_filed_only_in_the_left_column_is_the_reporting_date(store, ticker, issuer_id, assets, equity, deposits):
    name = ticker.lower()
    record(f'{name}_2025_bank_form', ticker=ticker, issuer_id=issuer_id, year=2025, quarter=0)
    record(f'{name}_2026q3_bank_form', ticker=ticker, issuer_id=issuer_id, year=2026, quarter=3)
    assert balance(issuer_id, '14')[('2026-09-30', 'PRIMARY')] == assets
    assert balance(issuer_id, '30')[('2026-09-30', 'PRIMARY')] == equity
    assert ('2025-12-31', 'COMPARATIVE') not in balance(issuer_id, '14')
    # The catalogue's table and the company page read the same balance.
    company(ticker, issuer_id)
    table = service.load(ticker, freq='interim', view='full', include_sources=False, include_ratios=False)
    cells = {r['id']: r['cells'] for r in table['rows']}
    assert cells['BANK_BS:14']['2026-09-30']['value'] == assets
    assert cells['BANK_BS:15']['2026-09-30']['value'] == deposits
    page = bank_history.cells(ticker, issuer_id, 'bank', ['2026Q3', '2025'])
    assert page['2026Q3']['demand_deposits']['value'] == deposits
    assert Decimal(page['2025']['demand_deposits']['value']) > 0


def test_a_left_column_equal_to_the_year_end_is_not_moved_to_the_reporting_date(store):
    # SQB's annual left-only form copied into the nine months would be the
    # opening balance with an empty closing one: it stays undated.
    record('sqbn_2025_bank_form', ticker='SQBN', issuer_id='30', year=2025, quarter=0)
    book = json.loads((FIXTURES / 'sqbn_2026q3_bank_form.json').read_text(encoding='utf-8'))
    annual = source_store.read('30', standard='NSBU', scope='separate', period_end='2025-12-31')[0]
    closing = {r['raw_label']: r['current']['raw_value'] for r in annual['rows'] if r['source_form'] == 'BANK_BS'}
    for sheet in book['sheets']:
        for row in sheet['source_rows']:
            if row['cells'][0] in closing:
                row['cells'][1] = closing[row['cells'][0]]
    book['source_url'] += '&opening'
    source_store.record_nsbu(ticker='SQBN', issuer_id='30', year=2026, quarter=3, template='bank',
                             data={'ok': True, 'income': book, 'balance': book},
                             urls={'excel_url': book['source_url'], 'published_at': book['captured_at']})
    assert ('2026-09-30', 'PRIMARY') not in balance('30', '14')
