"""A bank year the statement store holds a form for is read from that form.

The page's net profit was the filings feed's (catalog_financials) for every
bank year: line 6, «чистый доход до операционных расходов», in the rows the
bundled financials seed carried (SQBN 2025: 4 265.64 bn against 1 880 bn of
line 11; HMKB 2024: 3 168.48 bn against 1 426.60 bn), and Aloqabank's 2025
row a hundred times its form (problem report 21.12.2026). Where a form
exists every total comes from its lines through one mapping
(financials.BANK_FORM_TOTALS, bank_history.cells(totals=True)); the feed
only fills a year without one.
"""
import asyncio
from decimal import Decimal

from catalogue import organization
from server.company import financials
from tests.test_bank_income_statement import bank_line, code_row, isolated_store, presented, record, workbook  # noqa: F401

LINE_6 = 1_168_823_869
TOTALS = (('net_profit', 'BANK_PL', '11'), ('total_assets', 'BANK_BS', '14'),
          ('total_liabilities', 'BANK_BS', '25'), ('total_equity', 'BANK_BS', '30'), ('cash', 'BANK_BS', '1'))


def feed_row(year='2025', **values):
    """What the feed held for Aloqabank 2025: line 6 as net profit, the
    balance a hundred times its form, and no assets or equity."""
    base = {'net_profit': LINE_6 * 1000, 'total_liabilities': 27_680_661_795 * 100_000,
            'cash': 476_990_527 * 100_000, **values}
    return {field: {'unit': 'UZS', 'money': True, 'values': {year: value}} for field, value in base.items()}


def test_a_bank_form_year_takes_every_total_from_its_form_not_the_feed_row(monkeypatch, isolated_store, isolated_terminal_journal):
    book = workbook('alkb_2025_complete_rows.json')
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    gaps = [{'period': '2025', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['total_assets', 'total_equity']}]
    result = presented(monkeypatch, feed_row(), ticker='ALKB', issuer_id='alkb', gaps=gaps)
    series = result['series']
    for field, form, code in TOTALS:
        assert series[field]['values']['2025'] == bank_line(book, form, code) * 1000, field
    assert series['net_profit']['values']['2025'] != LINE_6 * 1000
    # The totals the feed lacked are no longer named as missing.
    assert not [g for g in result['data_gaps'] if g['period'] == '2025' and g['code'] == 'MISSING_FINANCIAL_FIELDS']


def test_a_total_the_form_refuses_is_a_gap_not_the_feed_row(monkeypatch, isolated_store, isolated_terminal_journal):
    # Line 14 doubled: the balance no longer adds up, so assets, liabilities
    # and equity are withheld; the feed's figures must not stand in for them.
    book = workbook('alkb_2025_complete_rows.json')
    code_row(book, '14', 'BANK_BS')['cells'][1] = bank_line(book, 'BANK_BS', '14') * 2
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    feed = feed_row(total_assets=31_527_540_077_000, total_equity=3_846_878_282_000)
    result = presented(monkeypatch, feed, ticker='ALKB', issuer_id='alkb')
    series = result['series']
    for field in ('total_assets', 'total_liabilities', 'total_equity'):
        assert '2025' not in series.get(field, {}).get('values', {}), field
    assert series['net_profit']['values']['2025'] == bank_line(book, 'BANK_PL', '11') * 1000
    # The reason is the one any balance gets whose sides disagree, with both
    # sides — not «not collected» (MISSING_FINANCIAL_FIELDS).
    notes = [g for g in result['data_gaps'] if g['period'] == '2025']
    assert {'period': '2025', 'code': 'BALANCE_MISMATCH', 'fields': ['total_assets', 'total_equity', 'total_liabilities'],
            'assets': 63_055_080_154_000, 'equity_and_liabilities': 31_527_540_077_000} in notes
    assert not [g for g in notes if g['code'] == 'MISSING_FINANCIAL_FIELDS']


def test_a_year_without_a_bank_form_keeps_the_feed_row(monkeypatch, isolated_store, isolated_terminal_journal):
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    feed = feed_row()
    feed['total_assets'] = {'unit': 'UZS', 'money': True, 'values': {'2019': 9_000_000_000_000}}
    feed['net_profit']['values']['2019'] = 120_000_000_000
    result = presented(monkeypatch, feed, ticker='ALKB', issuer_id='alkb', periods=('2025', '2019'))
    assert result['series']['total_assets']['values']['2019'] == 9_000_000_000_000
    assert result['series']['net_profit']['values']['2019'] == 120_000_000_000


def test_the_value_quarantine_judges_the_form_figure_not_the_feed_row_it_replaced(monkeypatch, isolated_store, isolated_terminal_journal):
    # A feed profit above 1.5 × assets used to take the whole year off the
    # page; the form's own line 11 is what is published, so it is what the
    # quarantine checks.
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    feed = feed_row(net_profit=10 ** 17, total_assets=31_527_540_077_000)
    result = presented(monkeypatch, feed, ticker='ALKB', issuer_id='alkb')
    assert not [g for g in result['data_gaps'] if g['code'] == 'VALUE_QUARANTINE']
    assert result['series']['net_profit']['values']['2025'] == 251_453_457_000


def test_the_value_quarantine_still_holds_a_feed_row_of_a_year_without_a_form(monkeypatch, isolated_store, isolated_terminal_journal):
    record(workbook('alkb_2025_complete_rows.json'), ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    feed = feed_row()
    feed['total_assets'] = {'unit': 'UZS', 'money': True, 'values': {'2019': 1_000_000_000}}
    feed['net_profit']['values']['2019'] = 900_000_000_000
    result = presented(monkeypatch, feed, ticker='ALKB', issuer_id='alkb', periods=('2025', '2019'))
    assert {'period': '2019', 'field': 'net_profit', 'code': 'VALUE_QUARANTINE'}.items() <= next(
        g for g in result['data_gaps'] if g['code'] == 'VALUE_QUARANTINE').items()
    assert '2019' not in result['series']['net_profit']['values']


def test_a_bank_quarter_takes_its_totals_from_the_form(monkeypatch, isolated_store, isolated_terminal_journal):
    # TNGB's 2025 Q4 net profit was the feed's line 6 for the year less its
    # nine months; the quarter is line 11 of the annual less that of the nine
    # months, and the balance is the annual's.
    year = workbook('alkb_2025_complete_rows.json')
    nine = workbook('alkb_2025_complete_rows.json', scale='0.7')
    record(nine, ticker='ALKB', issuer_id='alkb', year=2025, quarter=3)
    record(year, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    feed = {'net_profit': {'unit': 'UZS', 'money': True, 'values': {'2025Q4': 466_994_296_000}},
            'total_liabilities': {'unit': 'UZS', 'money': True, 'values': {'2025Q4': 27_680_661_795 * 100_000}}}
    result = presented(monkeypatch, feed, ticker='ALKB', issuer_id='alkb', periods=('2025Q4',), freq='quarterly')
    series = result['series']
    quarter = bank_line(year, 'BANK_PL', '11') - int(Decimal(bank_line(year, 'BANK_PL', '11')) * Decimal('0.7'))
    assert series['net_profit']['values']['2025Q4'] == quarter * 1000
    assert series['total_liabilities']['values']['2025Q4'] == bank_line(year, 'BANK_BS', '25') * 1000


def test_a_bank_form_year_passport_cites_the_form_even_where_the_feed_has_a_row(monkeypatch, isolated_store):
    book = workbook('alkb_2025_complete_rows.json')
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    from catalogue import filings
    monkeypatch.setattr(filings, 'get_company_index', lambda t: {'org_id': 'alkb', 'company_name': t, 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'bank')
    feed = {'status': 'SOURCED', 'value': LINE_6 * 1000, 'source': {'title': 'feed'}}
    monkeypatch.setattr(financials.catalogue_evidence, 'get_financial_value_passport', lambda *args, **kwargs: feed)
    for field, form, code in TOTALS[:4]:
        result = asyncio.run(financials.financial_passport('ALKB', '2025', field))
        assert result['status'] == 'SOURCED', field
        assert result['source']['title'] == form, field
        assert Decimal(result['source']['normalized_value']) == bank_line(book, form, code) * 1000, field
    # A year without a form keeps the feed's passport.
    assert asyncio.run(financials.financial_passport('ALKB', '2019', 'net_profit'))['source'] == {'title': 'feed'}


def test_a_refused_bank_total_is_named_by_what_refused_it():
    """bank_history.cells(totals=True) refuses a total for a reason of the
    form's checks; the page names each by its own note, never «not collected»
    (MISSING_FINANCIAL_FIELDS) for a figure that was read and refused."""
    from financial_columns.bank_history import refusal
    assert refusal({'reason': 'SOURCE_BALANCE_MISMATCH'}) == 'BALANCE_MISMATCH'
    assert refusal({'reason': 'STATEMENT_CHECKS_FAILED'}) == refusal({'reason': 'LINE_UNCONFIRMED'}) == 'LINE_CHECK_FAILED'
    for same in ('LINE_CHECK_FAILED', 'LINES_COPIED', 'INCONSISTENT_CUMULATIVE_INCOME', 'ZERO_GROSS_LINE'):
        assert refusal({'reason': same}) == same
    # A quarter is its running total less the last one: with the last one
    # missing, it is the prior period that is lacking (DRBK 2024Q4) ...
    assert refusal({'reason': 'PERIOD_COVERAGE_MISSING', 'components': [{'value': '1'}]}) == 'MISSING_COMPARATIVE_INPUT'
    # ... with its own running total missing, the figure was not read.
    assert refusal({'reason': 'PERIOD_COVERAGE_MISSING', 'components': []}) == 'MISSING_FINANCIAL_FIELDS'


def test_a_total_income_refused_for_a_missing_prior_quarter_says_so():
    """A bank quarter's total income is interest plus non-interest income;
    with the prior quarter's running totals missing both parts are refused,
    and the total is named by that reason, not «not collected»."""
    from financial_columns import bank_history
    part = {'reason': 'PERIOD_COVERAGE_MISSING', 'components': [{'value': '1'}], 'value': None, 'quality': 'missing'}
    assert bank_history.total_refusal([part, part]) == 'MISSING_COMPARATIVE_INPUT'
    assert bank_history.total_refusal([{'reason': 'ZERO_GROSS_LINE'}, {}]) == 'ZERO_GROSS_LINE'
    assert bank_history.total_refusal([{}, {}]) is None


def test_a_blank_total_income_keeps_its_reason_beside_another_lines_note():
    """OCBK 2025Q3: its net profit had a note, and the blank total income
    beside it was left without one."""
    from server.company import financials
    data = {'periods': ['2025Q3'], 'series': {'interest_income': {'values': {}}},
            'data_gaps': [{'period': '2025Q3', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_profit']}]}
    financials._bank_income_statement(data, {'2025Q3': 'MISSING_COMPARATIVE_INPUT'})
    assert {'period': '2025Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'fields': ['net_revenue']} in data['data_gaps']
