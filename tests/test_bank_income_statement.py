"""A bank's Финансы income statement comes from its own BANK_PL lines.

«Совокупные доходы» is interest income (1л) plus non-interest income (4е).
Showing 1л alone under that name understated every bank's income by 25–60 %
(data check of 19.12.2026: ALKB 2025 printed 3 231 instead of 5 171 bn).
"""
import asyncio
import json
from decimal import Decimal
from pathlib import Path

import pytest

from catalogue import organization
from financial_columns import bank_history, bank_income, source_store
from server.company import financials

FIXTURES = Path('tests/fixtures/openinfo')


@pytest.fixture
def isolated_store(monkeypatch, tmp_path):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))


def workbook(name, scale=None):
    book = json.loads((FIXTURES / name).read_text(encoding='utf-8'))
    if scale is not None:
        # An earlier cumulative filing of the same bank: every amount smaller.
        for sheet in book['sheets']:
            for row in sheet['source_rows']:
                cells = row['cells']
                if len(cells) > 1 and isinstance(cells[1], (int, float)) and not isinstance(cells[1], bool):
                    cells[1] = int(Decimal(cells[1]) * Decimal(scale))
        book['source_url'] += f'&scaled={scale}'
    return book


def record(book, *, ticker, issuer_id, year, quarter):
    data = {'ok': True, 'income': book, 'balance': book}
    source_store.record_nsbu(ticker=ticker, issuer_id=issuer_id, year=year, quarter=quarter, template='bank',
                             data=data, urls={'excel_url': book['source_url'], 'published_at': '2026-10-20'})


def line(book, code):
    """The filed amount (thousands of UZS) of one BANK_PL line in a fixture workbook."""
    record(book, ticker='PROBE', issuer_id='probe', year=2000, quarter=0)
    doc = source_store.read('probe', standard='NSBU', scope='separate')[0]
    row = next(r for r in doc['rows'] if r['source_form'] == 'BANK_PL' and r['source_code'] == code)
    return Decimal(row['current']['value'])


def test_annual_total_income_is_interest_plus_noninterest_income_as_filed(isolated_store):
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']
    assert cells['interest_income']['value'] == '3230868672'
    assert cells['noninterest_income']['value'] == '1939711438'
    assert cells['noninterest_income']['source_code'] == '4е'
    assert cells['total_income']['value'] == '5170580110'
    assert cells['total_income']['formula'] == bank_income.FORMULA
    # The gross currency lines stay itemised.
    assert cells['fx_income']['value'] == '260127599'
    assert cells['fx_expense']['value'] == '146879577'
    assert 'noninterest_expense' not in cells
    # The bank's own result lines, as filed.
    assert cells['net_interest_before_ecl']['value'] == '456518362'
    assert cells['credit_loss_expense']['value'] == '175755125'
    assert cells['income_before_opex']['value'] == '1168823869'
    assert cells['operating_expenses']['value'] == '824485464'
    assert cells['profit_before_tax']['value'] == '257238131'


def test_income_lines_are_only_read_for_banks(isolated_store):
    # A microfinance issuer that once filed on the bank form keeps its own
    # income presentation; only its balance lines come from the bank form.
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    cells = bank_history.cells('ALKB', 'alkb', 'microfinance', ['2025'])['2025']
    assert not set(cells) & bank_history.INCOME


def test_quarterly_income_is_the_three_months_not_the_running_total(isolated_store):
    nine = workbook('iptb_2026q3_complete_rows.json')
    half = workbook('iptb_2026q3_complete_rows.json', scale='0.6')
    record(half, ticker='IPTB', issuer_id='iptb', year=2026, quarter=2)
    record(nine, ticker='IPTB', issuer_id='iptb', year=2026, quarter=3)
    cells = bank_history.cells('IPTB', 'iptb', 'bank', ['2026Q3', '2026Q2', '2026Q1'])
    # The quarter's lines are the differences of the running totals, and its
    # total income is struck from them by the one definition (bank_income).
    quarter = {code: line(nine, code) - line(half, code) for code in ('1л', '4е')}
    expected = quarter['1л'] + quarter['4е']
    assert Decimal(cells['2026Q3']['total_income']['value']) == expected
    assert Decimal(cells['2026Q3']['interest_income']['value']) == Decimal('9447836814') - line(half, '1л')
    # No Q1 filing: the half-year must not stand in for the second quarter.
    assert 'total_income' not in cells.get('2026Q2', {})
    assert 'interest_income' not in cells.get('2026Q2', {})


def test_a_filing_that_breaks_the_running_total_yields_no_quarter(isolated_store):
    # SQBN's 2024 annual came in empty beside an 8 018 bn nine months: the
    # subtraction would print a fourth quarter of −8 T. Gross income cannot
    # shrink through a year, so the filing off the rising chain gives no quarter.
    for quarter, scale in [(1, '0.3'), (2, '0.6'), (0, '0.5')]:
        record(workbook('iptb_2026q3_complete_rows.json', scale=scale), ticker='IPTB', issuer_id='iptb',
               year=2026, quarter=quarter)
    record(workbook('iptb_2026q3_complete_rows.json'), ticker='IPTB', issuer_id='iptb', year=2026, quarter=3)
    cells = bank_history.cells('IPTB', 'iptb', 'bank', ['2026Q4', '2026Q3', '2026Q2', '2026Q1'])
    assert not set(cells.get('2026Q4', {})) & bank_history.INCOME
    assert Decimal(cells['2026Q3']['total_income']['value']) > 0
    assert Decimal(cells['2026Q2']['interest_income']['value']) > 0
    assert 'total_income' in cells['2026Q1']


def test_one_line_off_the_chain_withholds_the_whole_statement_of_that_filing(isolated_store):
    # HMKB 2025: non-interest income fell from 1 129 bn (Q1) to 408 bn (H1)
    # while interest income kept rising. A quarter of −721 bn is not a figure.
    record(workbook('iptb_2026q3_complete_rows.json', scale='0.3'), ticker='IPTB', issuer_id='iptb', year=2026, quarter=1)
    half = workbook('iptb_2026q3_complete_rows.json', scale='0.6')
    row = next(r for r in half['sheets'][0]['source_rows'] if r['cells'][1] == int(Decimal(2907421266) * Decimal('0.6')))
    row['cells'][1] = 100
    record(half, ticker='IPTB', issuer_id='iptb', year=2026, quarter=2)
    record(workbook('iptb_2026q3_complete_rows.json'), ticker='IPTB', issuer_id='iptb', year=2026, quarter=3)
    cells = bank_history.cells('IPTB', 'iptb', 'bank', ['2026Q3', '2026Q2', '2026Q1'])
    for period, fields in cells.items():
        for field in bank_history.INCOME & set(fields):
            if field in {'interest_income', 'noninterest_income', 'total_income'}:
                assert Decimal(fields[field]['value']) >= 0, (period, field)
    # One filing is off the chain, so the quarters it bounds give no income.
    assert sum('total_income' in cells.get(p, {}) for p in ('2026Q1', '2026Q2', '2026Q3')) == 1


def code_row(book, code, form='BANK_PL'):
    """The fixture row of one bank form line, found through the stored parse."""
    record(book, ticker='PROBE', issuer_id='probe-rows', year=2000, quarter=0)
    doc = source_store.read('probe-rows', standard='NSBU', scope='separate')[0]
    wanted = next(r['row'] for r in doc['rows'] if r['source_form'] == form and r['source_code'] == code)
    return next(r for r in book['sheets'][0]['source_rows'] if r['row'] == wanted)


def test_a_repeated_running_total_is_not_a_quarter_of_zero(isolated_store):
    # IPTB «Q1 2016» repeats the half-year: the difference printed 0 in every
    # row. A bank's gross income cannot stand still for three months.
    half = workbook('iptb_2026q3_complete_rows.json', scale='0.6')
    record(half, ticker='IPTB', issuer_id='iptb', year=2026, quarter=1)
    record(half, ticker='IPTB', issuer_id='iptb', year=2026, quarter=2)
    record(workbook('iptb_2026q3_complete_rows.json'), ticker='IPTB', issuer_id='iptb', year=2026, quarter=3)
    cells = bank_history.cells('IPTB', 'iptb', 'bank', ['2026Q3', '2026Q2', '2026Q1'])
    for period in ('2026Q1', '2026Q2'):
        assert 'interest_income' not in cells.get(period, {})
        assert 'total_income' not in cells.get(period, {})
    assert Decimal(cells['2026Q3']['total_income']['value']) > 0


def test_a_zero_gross_income_line_is_a_gap_not_a_figure(isolated_store):
    # DRBK 2020 files 0 interest and 0 non-interest income beside a 118 bn
    # pre-tax profit; HMKB «Q1 2021» files 0 non-interest income, which made
    # «Совокупные доходы» equal interest income alone.
    book = workbook('alkb_2025_complete_rows.json')
    for code in ('4а', '4б', '4в', '4г', '4д', '4е'):
        code_row(book, code)['cells'][1] = 0
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']
    assert 'noninterest_income' not in cells
    assert 'total_income' not in cells
    assert cells['interest_income']['value'] == '3230868672'


def test_operating_expenses_cannot_shrink_through_the_year_either(isolated_store):
    # AGBA «Q4 2023» printed operating expenses of −376 bn.
    record(workbook('iptb_2026q3_complete_rows.json', scale='0.3'), ticker='IPTB', issuer_id='iptb', year=2026, quarter=1)
    half = workbook('iptb_2026q3_complete_rows.json', scale='0.6')
    code_row(half, '7з')['cells'][1] = 1
    record(half, ticker='IPTB', issuer_id='iptb', year=2026, quarter=2)
    record(workbook('iptb_2026q3_complete_rows.json'), ticker='IPTB', issuer_id='iptb', year=2026, quarter=3)
    cells = bank_history.cells('IPTB', 'iptb', 'bank', ['2026Q3', '2026Q2', '2026Q1'])
    for fields in cells.values():
        if 'operating_expenses' in fields:
            assert Decimal(fields['operating_expenses']['value']) > 0


def presented(monkeypatch, series, *, ticker, issuer_id, kind='bank', periods=('2025',), freq='annual', gaps=()):
    async def raw(*args):
        return {'ok': True, 'standard': 'NSBU', 'freq': freq, 'periods': list(periods), 'series': series,
                'data_gaps': [dict(g) for g in gaps]}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': issuer_id, 'company_name': t, 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: kind)
    return asyncio.run(financials.financial_series(ticker, freq))


def stored_series(net_revenue):
    # What the filings store hands the endpoint for a bank: its «revenue» is
    # line 1л, its «gross profit» line 6 and its «operating income» line 9.
    return {'net_revenue': {'unit': 'UZS', 'money': True, 'values': {'2025': net_revenue}},
            'gross_profit': {'unit': 'UZS', 'money': True, 'values': {'2025': 1168823869000}},
            'operating_income': {'unit': 'UZS', 'money': True, 'values': {'2025': 257238131000}},
            'operating_expenses': {'unit': 'UZS', 'money': True, 'derived': True, 'values': {'2025': 911585738000}},
            'net_profit': {'unit': 'UZS', 'money': True, 'values': {'2025': 251453457000}}}


def test_finansy_tab_shows_total_income_and_the_bank_result_lines(monkeypatch, isolated_store):
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    result = presented(monkeypatch, stored_series(3230868672000), ticker='ALKB', issuer_id='alkb')
    series = result['series']
    assert series['net_revenue']['values']['2025'] == 5170580110000
    assert series['net_revenue']['label_ru'] == 'Совокупные доходы'
    assert series['interest_income']['values']['2025'] == 3230868672000
    assert series['noninterest_income']['values']['2025'] == 1939711438000
    assert series['fx_income']['values']['2025'] == 260127599000
    assert series['fx_expense']['values']['2025'] == 146879577000
    # As filed, so the row keeps the page's own name for it.
    assert 'label_ru' not in series['noninterest_income']
    assert series['fx_income']['label_ru'] == 'Валютные операции: прибыль, брутто (стр. 4б)'
    assert series['fx_expense']['label_ru'] == 'Валютные операции: убытки, брутто (стр. 5б)'
    assert series['operating_expenses']['values']['2025'] == 824485464000   # line 7з, not 6 − 9
    assert series['profit_before_tax']['values']['2025'] == 257238131000
    # Line 6 and line 9 are shown under their bank names, never as a gross or
    # operating profit.
    assert 'gross_profit' not in series and 'operating_income' not in series
    assert series['net_profit']['values']['2025'] == 251453457000


def test_a_bank_year_without_its_income_lines_shows_no_total_income(monkeypatch, isolated_store):
    # Interest income alone must never be printed as «Совокупные доходы».
    result = presented(monkeypatch, stored_series(3230868672000), ticker='ALKB', issuer_id='alkb')
    assert 'net_revenue' not in result['series']
    assert 'gross_profit' not in result['series']


def test_bank_gap_notes_describe_the_rows_the_table_shows(monkeypatch, isolated_store):
    # The store's gaps for «gross profit» and «operating income» describe rows
    # a bank no longer shows; a year without total income must be named.
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    gaps = [{'period': '2025', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['gross_profit', 'total_equity']},
            {'period': '2024', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['operating_income']}]
    series = stored_series(3230868672000)
    series['net_profit']['values']['2024'] = 1
    result = presented(monkeypatch, series, ticker='ALKB', issuer_id='alkb', periods=('2025', '2024'), gaps=gaps)
    # 2025 is read from its form, whose line 30 answers for the equity the
    # feed lacked: no note is left for it.
    assert result['data_gaps'] == [
        {'period': '2024', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_revenue']},
    ]


def test_a_withheld_total_names_why_and_each_period_is_noted_once(monkeypatch, isolated_store):
    # DRBK 2020 was received and refused for its noughts: «not fully collected»
    # would tell the reader the figures are still on their way.
    book = workbook('alkb_2025_complete_rows.json')
    for code in ('4а', '4б', '4в', '4г', '4д', '4е'):
        code_row(book, code)['cells'][1] = 0
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    gaps = [{'period': '2024', 'code': 'VALUE_QUARANTINE', 'field': 'total_equity'}]
    result = presented(monkeypatch, stored_series(3230868672000), ticker='ALKB', issuer_id='alkb',
                       periods=('2025', '2024'), gaps=gaps)
    # 2024's note on its equity does not explain its blank total income
    # (OCBK 2025Q3), which keeps a note of its own.
    assert result['data_gaps'] == [
        {'period': '2024', 'code': 'VALUE_QUARANTINE', 'field': 'total_equity'},
        {'period': '2025', 'code': 'ZERO_GROSS_LINE', 'fields': ['net_revenue']},
        {'period': '2024', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_revenue']},
    ]


def test_a_quarter_off_the_chain_is_noted_as_conflicting_filings(monkeypatch, isolated_store):
    for quarter, scale in [(1, '0.3'), (2, '0.6'), (0, '0.5')]:
        record(workbook('iptb_2026q3_complete_rows.json', scale=scale), ticker='IPTB', issuer_id='iptb',
               year=2026, quarter=quarter)
    record(workbook('iptb_2026q3_complete_rows.json'), ticker='IPTB', issuer_id='iptb', year=2026, quarter=3)
    result = presented(monkeypatch, {'net_profit': {'unit': 'UZS', 'money': True, 'values': {'2026Q4': 1}}},
                       ticker='IPTB', issuer_id='iptb', periods=('2026Q4', '2026Q3'), freq='quarterly')
    # The quarter's net profit is the form's, refused with its total income;
    # the feed's figure does not stand in for it. The annual here repeats the
    # third quarter's balance to the sum, which is withheld as a copy.
    assert result['data_gaps'] == [
        {'period': '2026Q4', 'code': 'INCONSISTENT_CUMULATIVE_INCOME', 'fields': ['net_profit', 'net_revenue']},
        {'period': '2026Q4', 'code': 'BALANCE_REPEATED', 'fields': ['total_assets', 'total_equity', 'total_liabilities', 'cash'],
         'source_period': '2026Q3'},
    ]
    assert '2026Q4' not in result['series']['net_profit']['values']


def test_non_bank_revenue_is_left_as_filed(monkeypatch, isolated_store):
    series = stored_series(10_000_000)
    result = presented(monkeypatch, series, ticker='UZTL', issuer_id='uztl', kind='non_financial')
    assert result['series']['net_revenue']['values']['2025'] == 10_000_000
    assert 'label_ru' not in result['series']['net_revenue']
    assert 'gross_profit' in result['series']


def test_total_income_passport_names_both_lines(monkeypatch, isolated_store):
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    monkeypatch.setattr('catalogue.filings.get_company_index',
                        lambda t: {'org_id': 'alkb', 'company_name': t, 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'bank')
    total = asyncio.run(financials.financial_passport('ALKB', '2025', 'net_revenue'))
    assert total['status'] == 'DERIVED'
    assert total['formula'] == bank_income.FORMULA
    assert total['inputs'] == ['interest_income', 'noninterest_income']
    noninterest = asyncio.run(financials.financial_passport('ALKB', '2025', 'noninterest_income'))
    assert (noninterest['status'], noninterest['source']['normalized_value']) == ('SOURCED', '1939711438000')
    gains = asyncio.run(financials.financial_passport('ALKB', '2025', 'fx_income'))
    assert (gains['status'], gains['source']['normalized_value']) == ('SOURCED', '260127599000')
    interest = asyncio.run(financials.financial_passport('ALKB', '2025', 'interest_income'))
    assert interest['status'] == 'SOURCED'
    assert interest['source']['title'] == 'BANK_PL'
    assert interest['source']['normalized_value'] == '3230868672000'


# ── the form's own arithmetic (ТЗ v2 §4.1, §5) ───────────────────────────────
# 3 = 1л − 2л, 6 = 3б + 4е − 5е, 9 = 6 − 7з − 8. A result line that misses its
# own sum by more than 1% is not shown as if it were right.

def test_a_result_line_that_misses_its_own_sum_is_withheld(monkeypatch, isolated_store):
    # SQB 2021 filed 2020's line 9 (1 012 bn) again; 6 − 7з − 8 is 1 228.
    book = workbook('alkb_2025_complete_rows.json')
    code_row(book, '9')['cells'][1] = 300000000
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    failed = {}
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'], failed=failed)['2025']
    assert 'profit_before_tax' not in cells
    assert cells['income_before_opex']['value'] == '1168823869'
    assert failed == {'2025': ['profit_before_tax']}
    result = presented(monkeypatch, stored_series(3230868672000), ticker='ALKB', issuer_id='alkb')
    assert 'profit_before_tax' not in result['series'] or '2025' not in result['series']['profit_before_tax']['values']
    assert {'period': '2025', 'code': 'LINE_CHECK_FAILED', 'fields': ['profit_before_tax']} in result['data_gaps']


def test_operating_expenses_copied_from_another_line_give_way_not_the_profit(isolated_store):
    # AGBA 2023: 7з equals 5е (1 207,7 bn), and 6 − 7з no longer gives line 9.
    book = workbook('alkb_2025_complete_rows.json')
    code_row(book, '7з')['cells'][1] = code_row(book, '5е')['cells'][1]
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    failed = {}
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'], failed=failed)['2025']
    assert 'operating_expenses' not in cells
    assert cells['profit_before_tax']['value'] == '257238131'
    assert failed == {'2025': ['operating_expenses']}


def test_a_provision_filed_with_a_minus_is_the_deduction_it_is(isolated_store):
    # AGBA 9M 2026 files 3а as −6 348 bn while 3б = 3 + 3а: the form deducts
    # it, so it is a provision of +6 348, not a release.
    book = workbook('alkb_2025_complete_rows.json')
    code_row(book, '3а')['cells'][1] = -175755125
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    assert bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']['credit_loss_expense']['value'] == '175755125'


def test_a_real_release_of_provisions_keeps_its_minus(isolated_store):
    # A release adds to the net interest line: 3б = 3 − 3а with 3а < 0.
    book = workbook('alkb_2025_complete_rows.json')
    net = code_row(book, '3')['cells'][1]
    code_row(book, '3а')['cells'][1] = -1000
    code_row(book, '3б')['cells'][1] = net + 1000
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    assert bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']['credit_loss_expense']['value'] == '-1000'


def test_a_line_repeating_last_years_filing_is_the_one_to_blame(isolated_store):
    # SQB 2021 repeats 2020's 5е (285 bn) and line 9 (1 012 bn): line 6 does not
    # add up because 5е is stale, so 6 stands; line 9 is stale, so it goes.
    last = workbook('alkb_2025_complete_rows.json', scale='0.8')
    this = workbook('alkb_2025_complete_rows.json')
    for code in ('5е', '9'):
        code_row(this, code)['cells'][1] = code_row(last, code)['cells'][1]
    record(last, ticker='ALKB', issuer_id='alkb', year=2024, quarter=0)
    record(this, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    failed = {}
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'], failed=failed)['2025']
    assert cells['income_before_opex']['value'] == '1168823869'
    assert 'profit_before_tax' not in cells
    assert failed == {'2025': ['profit_before_tax']}


def test_a_line_the_next_sum_confirms_stands(isolated_store):
    # Line 6 misses 3б + 4е − 5е, but 6 − 7з − 8 gives the filed line 9: a
    # component is off, not line 6.
    book = workbook('alkb_2025_complete_rows.json')
    code_row(book, '5е')['cells'][1] += 400000000
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    failed = {}
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'], failed=failed)['2025']
    assert cells['income_before_opex']['value'] == '1168823869'
    assert failed == {}


# ── the same arithmetic in every view, and the sub-line totals ───────────────
# The catalogue reads BANK_PL through financial_columns.service, the company
# page through bank_history; both now get the lines the form's arithmetic
# leaves standing.

def catalogue_cells(ticker, issuer_id, column):
    from catalogue.storage import get_catalog_conn
    from financial_columns import service
    c = get_catalog_conn()
    with c:
        c.execute('INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES (?,?,?) ON CONFLICT DO NOTHING',
                  (ticker, 'bank', issuer_id))
    c.close()
    table = service.load(ticker, view='full', include_sources=False, include_ratios=False)
    return {r['id']: r['cells'].get(column, {}) for r in table['rows']}


def test_operating_expenses_below_their_own_lines_give_way_not_the_profit(isolated_store):
    # Trastbank 2025 (Openinfo annual 421): 7а…7ж add to 740 667 456, yet
    # 7з «Итого операционных расходов» is 18 375 081 and line 8 holds
    # 759 042 537 = 740 667 456 + 18 375 081; line 9 = 6 − 759 042 537.
    # The filing put its totals a line out: 7з is not shown, 9 stands.
    record(workbook('trsb_2025_bank_form.json'), ticker='TRSB', issuer_id='24', year=2025, quarter=0)
    failed = {}
    cells = bank_history.cells('TRSB', '24', 'bank', ['2025'], failed=failed)['2025']
    assert 'operating_expenses' not in cells
    assert cells['profit_before_tax']['value'] == '999856160'
    assert failed == {'2025': ['operating_expenses']}
    table = catalogue_cells('TRSB', '24', '2025')
    assert table['BANK_PL:7з'].get('value') is None and table['BANK_PL:7з']['reason'] == 'LINE_CHECK_FAILED'
    assert table['BANK_PL:9']['value'] == '999856160'


def test_operating_expenses_the_profit_confirms_stand_below_their_lines(isolated_store):
    # Turonbank 2021: 7а…7ж add to 318 988 967 against 7з = 286 929 791, but
    # 6 − 7з − 8 gives the filed line 9 to the unit: the total is right.
    record(workbook('tnbn_2021_bank_form.json'), ticker='TNBN', issuer_id='22', year=2021, quarter=0)
    assert catalogue_cells('TNBN', '22', '2021')['BANK_PL:7з']['value'] == '286929791'


def test_totals_filed_at_nought_over_filled_lines_are_their_lines_when_line_9_confirms(isolated_store):
    # Davr Bank 2020 (Openinfo annual 228, filed 2023-07-28) leaves every
    # total of its income statement at nought — 1л, 2е, 2л, 3, 3б, 4е, 5е,
    # 6 — and files the lines: 1з = 251 752 954, 2в = 99 271 099, 4а + 4б +
    # 4г = 53 644 252, 5а = 12 410 679. The form's own sums from those lines
    # give line 9 as 117 131 304 against 117 996 580 filed (0.7%, inside the
    # form's 1% check), so the totals are the lines' sums, marked as built.
    record(workbook('drbk_2020_bank_form.json'), ticker='DRBK', issuer_id='26', year=2020, quarter=0)
    table = catalogue_cells('DRBK', '26', '2020')
    built = {'1л': '251752954', '2е': '99271099', '2л': '99271099', '3': '152481855', '3б': '142830274',
             '4е': '53644252', '5е': '12410679', '6': '184063847'}
    for code, value in built.items():
        assert table[f'BANK_PL:{code}']['value'] == value, code
        assert (table[f'BANK_PL:{code}']['quality'], table[f'BANK_PL:{code}']['reason']) == ('warn', 'TOTAL_FROM_LINES'), code
    assert table['BANK_PL:9']['value'] == '117996580' and table['BANK_PL:11']['value'] == '93133461'
    cells = bank_history.cells('DRBK', '26', 'bank', ['2020'])['2020']
    assert cells['interest_income']['value'] == '251752954'
    assert cells['total_income']['value'] == '305397206'


def test_a_nought_total_the_next_sum_confirms_from_its_lines_is_their_sum(isolated_store):
    # Aloqabank 2025 with 4е left at nought and its lines filed: line 6 =
    # 3б + 4е − 5е, filed, holds with the lines' sum and not with the nought.
    book = workbook('alkb_2025_complete_rows.json')
    code_row(book, '4е')['cells'][1] = 0
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']
    assert cells['noninterest_income']['value'] == '1939711438'
    assert cells['noninterest_income']['quality'] == 'warn'


def test_totals_filed_at_nought_stay_a_gap_when_their_lines_miss_line_9(isolated_store):
    # The same filing with a line 9 its lines do not reach (5% above): the
    # lines are not the whole statement, so the noughts are gaps, not sums.
    book = workbook('drbk_2020_bank_form.json')
    code_row(book, '9')['cells'][1] = 123_896_409
    record(book, ticker='DRBK', issuer_id='26', year=2020, quarter=0)
    table = catalogue_cells('DRBK', '26', '2020')
    for code in ('1л', '2л', '4е', '5е'):
        assert table[f'BANK_PL:{code}'].get('value') is None, code
        assert table[f'BANK_PL:{code}']['reason'] == 'ZERO_GROSS_LINE'
    assert table['BANK_PL:1з']['value'] == '251752954'


def test_a_subtotal_its_own_total_confirms_stands_below_its_lines(isolated_store):
    # Aloqabank 2025: 2б = 6 774 bn puts 2а…2д far above 2е = 2 274 bn, but
    # 2л = 2е + 2к and 3 = 1л − 2л hold: a line under 2е is off, not 2е.
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    table = catalogue_cells('ALKB', 'alkb', '2025')
    assert table['BANK_PL:2е']['value'] == '2274245653'
    assert table['BANK_PL:2л']['value'] == '2774350310'


def test_non_interest_income_below_its_own_lines_gives_way(isolated_store):
    # Mikrokreditbank 9M 2026: 4е repeats 4д (226 bn) while 4а + 4б + 4д is
    # 843 bn, and only 843 bn gives the filed line 6 (3б + 4е − 5е = 970 bn).
    book = workbook('alkb_2025_complete_rows.json')
    code_row(book, '4е')['cells'][1] = code_row(book, '4д')['cells'][1]
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']
    assert 'noninterest_income' not in cells and 'total_income' not in cells
    assert cells['income_before_opex']['value'] == '1168823869'


def test_a_statement_none_of_whose_sums_holds_is_not_shown(isolated_store):
    # SQB 2024 (Openinfo annual 362) filed the row numbers 1…21 as amounts:
    # 1л = 1, 2л = 13, 3 = 14, 9 = 8. The catalogue printed interest income 0.
    record(workbook('sqbn_2024_bank_form.json'), ticker='SQBN', issuer_id='30', year=2024, quarter=0)
    table = catalogue_cells('SQBN', '30', '2024')
    filed = {key: cell for key, cell in table.items() if key.startswith('BANK_PL:') and cell}
    assert filed and all(cell.get('value') is None for cell in filed.values())
    assert table['BANK_PL:1л']['reason'] == 'STATEMENT_CHECKS_FAILED'
    # A statement with one sum holding is read line by line (BRBN 2024).


def test_a_profit_the_form_confirms_stands_in_a_statement_whose_main_sums_fail(isolated_store):
    # Agrobank 2023 (Openinfo annual 335): 3 = 0 with its amount typed in 3а, and 7з repeats 5е.
    record(workbook('agba_2023_bank_form.json'), ticker='AGBA', issuer_id='19', year=2023, quarter=0)
    table = catalogue_cells('AGBA', '19', '2023')
    shown = {code: table[f'BANK_PL:{code}']['value'] for code in ('1л', '2л', '9', '9а', '10', '11')}
    assert shown == {'1л': '11309634200', '2л': '9731422266', '9': '752990465', '9а': '2100000', '10': '750890465', '11': '750890465'}
    # The misplaced amount is no provision, and nothing vouches for the lines it breaks.
    for code in ('3', '3а', '3б', '4е', '6', '7з'):
        assert table[f'BANK_PL:{code}'].get('value') is None, code
        assert table[f'BANK_PL:{code}']['reason'] == ('LINE_CHECK_FAILED' if code == '7з' else 'LINE_UNCONFIRMED'), code
    # The company page names every line held back, not only those of a sum of their own.
    failed = {}
    cells = bank_history.cells('AGBA', '19', 'bank', ['2023'], failed=failed)['2023']
    assert {'net_interest_before_ecl', 'credit_loss_expense', 'noninterest_income', 'operating_expenses'} <= set(failed['2023'])
    assert not set(failed['2023']) & set(cells)


def test_nothing_is_vouched_for_without_a_profit_the_form_confirms(isolated_store):
    book = workbook('agba_2023_bank_form.json')
    code_row(book, '9')['cells'][1] = 900000000
    record(book, ticker='AGBA', issuer_id='19', year=2023, quarter=0)
    table = catalogue_cells('AGBA', '19', '2023')
    assert all(cell.get('value') is None for key, cell in table.items() if key.startswith('BANK_PL:') and cell)


def bank_line(book, form, code):
    """The filed amount (thousands of UZS) of one bank form line in a fixture workbook."""
    record(book, ticker='PROBE', issuer_id='probe-lines', year=2000, quarter=0)
    doc = source_store.read('probe-lines', standard='NSBU', scope='separate')[0]
    row = next(r for r in doc['rows'] if r['source_form'] == form and r['source_code'] == code)
    return int(Decimal(row['current']['value']))


def test_a_year_filed_on_the_bank_form_is_a_year_of_the_page_without_a_feed_row(monkeypatch, isolated_store):
    # GRBK's 2021 annual (Openinfo 261) is not in the issuer's listing, and
    # MCBA's FY2023 annual (334) is listed as 2024; the statement store dates
    # both by the year their form states, but the Финансы years came only from
    # the listing's rows, so 2021 and 2023 were missing from the company page
    # while the catalogue drew them (problem report 20.12.2026 §5).
    book = workbook('tnbn_2021_bank_form.json')
    record(book, ticker='TNBN', issuer_id='22', year=2021, quarter=0)
    result = presented(monkeypatch, stored_series(3230868672000), ticker='TNBN', issuer_id='22', periods=('2025',))
    assert result['periods'] == ['2025', '2021']
    series = result['series']
    for field, form, code in (('total_assets', 'BANK_BS', '14'), ('total_liabilities', 'BANK_BS', '25'),
                              ('total_equity', 'BANK_BS', '30'), ('net_profit', 'BANK_PL', '11'),
                              ('interest_income', 'BANK_PL', '1л')):
        assert series[field]['values']['2021'] == bank_line(book, form, code) * 1000, field
    assert series['net_revenue']['values']['2021'] > series['interest_income']['values']['2021']
    assert series['net_profit']['values']['2025'] == 251453457000, 'a year the feed has keeps its figures'
    assert not [g for g in result['data_gaps'] if g['period'] == '2021' and g['code'] != 'LINES_COPIED']


def test_a_blank_bank_filing_adds_no_year(monkeypatch, isolated_store):
    # SQBN's 2024 annual (Openinfo 362) files every balance line at 0 and the
    # form's line numbers as its income: nothing in it is a figure.
    record(workbook('sqbn_2024_bank_form.json'), ticker='SQBN', issuer_id='30', year=2024, quarter=0)
    gaps = [{'period': '2024', 'code': 'REPORT_NOT_PARSED'}, {'period': '2023', 'code': 'REPORT_NOT_PARSED'}]
    result = presented(monkeypatch, stored_series(3230868672000), ticker='SQBN', issuer_id='30', periods=('2025',),
                       gaps=gaps)
    assert result['periods'] == ['2025']
    # The reader is told the issuer filed zeros, not that the report was not
    # read; a year with no filing in the store keeps its own note.
    assert {'period': '2024', 'code': 'EMPTY_SOURCE_FILING'} in result['data_gaps']
    assert not [g for g in result['data_gaps'] if g['period'] == '2024' and g['code'] == 'REPORT_NOT_PARSED']
    assert {'period': '2023', 'code': 'REPORT_NOT_PARSED'} in result['data_gaps']


def test_a_bank_form_year_whose_balance_does_not_add_up_shows_its_income_and_names_the_gap(monkeypatch, isolated_store):
    # GRBK's 2021 annual files total assets (line 14) of 1 063 bn against
    # liabilities and equity (line 31) of 604 bn: the totals are withheld, the
    # income statement still stands, and the totals are named under the
    # reason any balance gets whose sides disagree, with both sides.
    book = workbook('tnbn_2021_bank_form.json')
    code_row(book, '14', 'BANK_BS')['cells'][1] = bank_line(book, 'BANK_BS', '14') * 2
    record(book, ticker='TNBN', issuer_id='22', year=2021, quarter=0)
    result = presented(monkeypatch, stored_series(3230868672000), ticker='TNBN', issuer_id='22', periods=('2025',))
    assert result['periods'] == ['2025', '2021']
    assert '2021' not in result['series'].get('total_assets', {}).get('values', {})
    assert result['series']['net_profit']['values']['2021'] == bank_line(book, 'BANK_PL', '11') * 1000
    mismatch = [g for g in result['data_gaps'] if g['period'] == '2021' and g['code'] == 'BALANCE_MISMATCH']
    assert mismatch and mismatch[0]['assets'] == bank_line(book, 'BANK_BS', '14') * 1000
    assert mismatch[0]['equity_and_liabilities'] == bank_line(book, 'BANK_BS', '31') * 1000
    assert not [g for g in result['data_gaps'] if g['period'] == '2021' and g['code'] == 'MISSING_FINANCIAL_FIELDS'
                and 'total_assets' in (g.get('fields') or [])]


def test_a_bank_form_year_total_cites_its_filing(monkeypatch, isolated_store):
    # A total the page took from the bank form names the form's line, not
    # «no parsed filing value».
    book = workbook('tnbn_2021_bank_form.json')
    record(book, ticker='TNBN', issuer_id='22', year=2021, quarter=0)
    monkeypatch.setattr(bank_history_filings(), 'get_company_index',
                        lambda t: {'org_id': '22', 'company_name': t, 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'bank')
    monkeypatch.setattr(financials.catalogue_evidence, 'get_financial_value_passport',
                        lambda *args, **kwargs: {'status': 'NO_DATA'})
    for field, form, code in (('total_assets', 'BANK_BS', '14'), ('net_profit', 'BANK_PL', '11')):
        result = asyncio.run(financials.financial_passport('TNBN', '2021', field))
        assert result['status'] == 'SOURCED', field
        assert result['source']['title'] == form
        assert Decimal(result['source']['normalized_value']) == bank_line(book, form, code) * 1000


def bank_history_filings():
    from catalogue import filings
    return filings


def test_a_net_loss_on_currency_dealing_leaves_total_income_as_filed(isolated_store):
    # Losses above gains (GRBK 2024): Aloqabank 2025 with 160 m of its 4б
    # gains moved to other income (4д), so 4е and every total stay as filed.
    book = workbook('alkb_2025_complete_rows.json')
    other = bank_line(book, 'BANK_PL', '4д')
    code_row(book, '4б')['cells'][1] = 100_000_000
    code_row(book, '4д')['cells'][1] = other + 160_127_599
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    cells = bank_history.cells('ALKB', 'alkb', 'bank', ['2025'])['2025']
    assert cells['noninterest_income']['value'] == str(1_939_711_438)
    assert cells['total_income']['value'] == str(3_230_868_672 + 1_939_711_438)
