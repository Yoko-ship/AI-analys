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


# ── lines a bank left at nought under a filled subtotal ─────────────────────
# Line 4 «Счета купли и продажи» is 4а securities + 4б metals; 4г is 4 less
# the allowance 4в. Trastbank 2023 (Openinfo annual 313) files line 4 at
# 1 036 819 478 and 4а, 4б at nought: the details are unfilled, not zero, and
# a nought in the catalogue's «Ценные бумаги» was a false figure.

def lines(issuer_id, end):
    rows = observations.nsbu(source_store.read(issuer_id, standard='NSBU', scope='separate', period_end=end))
    return {r['source_code']: r for r in rows if r['source_form'] == 'BANK_BS' and r['role'] == 'PRIMARY'}


def test_details_filed_at_nought_under_a_positive_subtotal_are_gaps(store):
    record('trsb_2023_bank_form', ticker='TRSB', issuer_id='24', year=2023, quarter=0)
    filed = lines('24', '2023-12-31')
    assert filed['4']['value'] == '1036819478' and filed['4г']['value'] == '1022838837'
    for code in ('4а', '4б', '7а', '7б'):
        assert filed[code]['value'] is None and filed[code]['raw_value'] == 0, code
        assert filed[code]['reason'] == 'UNFILLED_BANK_LINE'
    company('TRSB', '24')
    table = service.load('TRSB', view='full', include_sources=False, include_ratios=False)
    cells = {r['id']: r['cells'].get('2023', {}) for r in table['rows']}
    assert cells['BANK_BS:4а'].get('value') is None


def test_a_nought_beside_details_far_short_of_their_subtotal_is_a_gap(store):
    # Trastbank 2022 (Openinfo annual 272, stamped 2023-01-01): line 4 is
    # 1 476 235 657, 4б metals 43, 4а securities 0. The form's line 4 is
    # 4а + 4б, so the nought is the unfilled line. Only lines the form
    # exhausts (4, 7, 26) are read so: line 12 and 28 hold more than their
    # lettered lines in most filings (ALKB 2024: 12 = 349 bn, 12б = 159 bn).
    record('trsb_2022_bank_form', ticker='TRSB', issuer_id='24', year=2022, quarter=0)
    filed = lines('24', '2022-12-31')
    assert filed['4а']['value'] is None and filed['4а']['reason'] == 'UNFILLED_BANK_LINE'
    assert filed['4б']['value'] == '43'
    rows = [{'source_form': 'BANK_BS', 'source_code': code, 'source_url': 'u', 'sheet': 's',
             'current': {'value': value, 'quality': 'valid'}, 'previous': {'value': None, 'quality': 'missing'}}
            for code, value in (('12', '348511262'), ('12а', '0'), ('12б', '159319537'), ('12г', '348511262'),
                                ('4', '133439325'), ('4а', '130677735'), ('4б', '0'))]
    assert observations._unfilled_bank_lines(rows) == {}


def test_a_nought_the_subtotal_agrees_with_stays_a_nought(store):
    # Invest Finance Bank 2023: no line 4, metals 19 848 in 4б and 4г — the
    # bank held no trading securities, and 4а = 0 is that fact.
    record('infb_2023_bank_form', ticker='INFB', issuer_id='25', year=2023, quarter=0)
    filed = lines('25', '2023-12-31')
    assert filed['4а']['value'] == '0' and filed['4б']['value'] == '19848'
    assert filed['4г']['value'] == '19848'


def test_a_net_line_filed_at_nought_beside_a_positive_gross_is_a_gap(store):
    # Agrobank 9M 2026: loans 92 306 365 468 (line 7), allowance 3 580 135 730,
    # «Кредиты, чистые» 7г at nought. Invest Finance 2023: investments 5а
    # 3 564 707, no allowance, 5в at nought.
    record('agba_2026q3_bank_form', ticker='AGBA', issuer_id='19', year=2026, quarter=3)
    record('infb_2023_bank_form', ticker='INFB', issuer_id='25', year=2023, quarter=0)
    agba, infb = lines('19', '2026-09-30'), lines('25', '2023-12-31')
    assert agba['7г']['value'] is None and agba['7г']['reason'] == 'UNFILLED_BANK_LINE'
    assert agba['7']['value'] == '92306365468'
    assert infb['5в']['value'] is None and infb['5а']['value'] == '3564707'
    # Fully reserved: a nought net line is the filed fact.
    assert observations._unfilled_bank_lines([
        {'source_form': 'BANK_BS', 'source_code': code, 'source_url': 'u', 'sheet': 's',
         'current': {'value': value, 'quality': 'valid'}, 'previous': {'value': None, 'quality': 'missing'}}
        for code, value in (('8а', '500'), ('8б', '500'), ('8в', '0'))]) == {}


# ── one amount filed on two lines of a section that no longer adds up ───────

def test_an_amount_filed_on_two_lines_of_a_broken_section_is_on_neither(store):
    # Agrobank 2021 (Openinfo annual 256) files 16 737 353 861 on both line 19
    # «К оплате в другие банки» and line 21 «Кредиты к оплате»; lines 15–24
    # then add to 45 979 bn against «Итого обязательств» 30 625 bn. Which line
    # holds the amount the filing does not say, so neither is shown.
    record('agba_2021_bank_form', ticker='AGBA', issuer_id='19', year=2021, quarter=0)
    filed = lines('19', '2021-12-31')
    for code in ('19', '21'):
        assert filed[code]['value'] is None and filed[code]['reason'] == 'LINES_COPIED', code
        assert filed[code]['raw_value'] == 16737353861
    assert filed['25']['value'] == '30625016324' and filed['17']['value'] == '9500775000'
    # Business Development Bank 2024: lines 2 and 3 both 4 200 764 925.
    record('brbn_2024_bank_form', ticker='BRBN', issuer_id='23', year=2024, quarter=0)
    filed = lines('23', '2024-12-31')
    assert filed['2']['value'] is None and filed['3']['value'] is None
    assert filed['1']['value'] == '657477014'


def test_equal_lines_of_a_section_that_adds_up_stand():
    url = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=annual&org_type=bank&report_id=1&lang=ru'
    amounts = {'15': '500', '16': '0', '17': '500', '24': '100', '25': '1100'}
    rows = [{'source_form': 'BANK_BS', 'source_code': code, 'source_url': url, 'sheet': 's',
             'current': {'value': value, 'quality': 'valid'}, 'previous': {'value': None, 'quality': 'missing'}}
            for code, value in amounts.items()]
    assert observations._copied_bank_lines(rows) == {}


# ── a closing balance the bank's own arithmetic refutes, restated later ─────

def test_a_year_end_balance_restated_in_balance_by_a_later_filing_replaces_the_broken_one(store):
    # Octobank 2025 (Openinfo annual 431) files «Итого обязательств» as
    # 169 394 413 beside total assets 12 201 759 061 and equity 1 020 971 144.
    # Its 9M 2026 filing opens on the same assets, liabilities 11 180 787 917.
    record('ocbk_2025_bank_form', ticker='OCBK', issuer_id='27', year=2025, quarter=0)
    company('OCBK', '27')
    alone = service.load('OCBK', view='full', include_sources=False, include_ratios=False)
    cell = next(r for r in alone['rows'] if r['id'] == 'BANK_BS:25')['cells']['2025']
    assert cell['quality'] == 'blocked' and cell['value'] == '169394413'
    record('ocbk_2026q3_bank_form', ticker='OCBK', issuer_id='27', year=2026, quarter=3)
    table = service.load('OCBK', view='full', include_sources=False, include_ratios=False)
    cells = {r['id']: r['cells']['2025'] for r in table['rows'] if '2025' in r['cells']}
    assert cells['BANK_BS:25']['value'] == '11180787917' and cells['BANK_BS:25']['quality'] == 'valid'
    assert cells['BANK_BS:25']['role'] == 'COMPARATIVE'
    assert cells['BANK_BS:14']['value'] == '12201759061'
    # A line the annual files in balance keeps the annual's own figure.
    assert cells['BANK_BS:15']['role'] == 'PRIMARY'
