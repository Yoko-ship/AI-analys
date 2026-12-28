"""A line the arithmetic checks refused is drawn as filed, marked, not left blank.

The owner's customer (December 2026) read the blanks as rows the site had
lost: UZMK's nine months of 2026 print a dash for revenue, cost of sales and
gross profit, QZSM's for the pretax profit, tax and net profit, a bank's for
line 4е. Those amounts were filed; the checks refused them because the
filing's own lines disagree. The issuer page now receives them apart from the
lines (`asFiled`), each with the reason; no indicator reads them. A refusal
that leaves no believable amount gives the reason alone.
"""
import copy
import csv
import io
import json
from decimal import Decimal
from pathlib import Path

import pytest

from financial_columns import as_filed, matrix, observations, service, source_store, table_export
from server.catalog import issuer_lines, issuer_quarters, issuer_service as svc, issuer_view, peer_pack
from server.catalog import usd_rates
from tests.test_bank_income_statement import code_row, isolated_store, record, workbook  # noqa: F401
from tests.test_catalog_issuer_view import _client, load

Q3 = '2026-09-30'
SLOT = f'asof:{Q3}'


def table(template, columns, lines):
    """A columns payload; a cell is a filed number, or (value, reason[, filed_amount]) of a refused one."""
    def cell(x):
        if not isinstance(x, tuple):
            return {'value': x, 'quality': 'missing' if x is None else 'valid'}
        value, reason, *filed = x
        return {'value': value, 'quality': 'blocked', 'reason': reason, **({'filed_amount': filed[0]} if filed else {})}
    return {'template': template, 'columns': [{'key': k} for k in columns],
            'rows': [{'id': line, 'cells': {k: cell(x) for k, x in zip(columns, xs)}} for line, xs in lines.items()]}


GROSS, NET = 'SOURCE_GROSS_PROFIT_MISMATCH', 'SOURCE_NET_PROFIT_MISMATCH'
# Thousands of sum. UZMK 9M 2026: line 010 as on the customer's screenshot.
UZMK = {'F2:010': [6_095_213_000, (5_430_335_106, GROSS)], 'F2:020': [-5_018_862_000, (-4_400_000_000, GROSS)],
        'F2:030': [1_076_351_000, (900_000_000, GROSS)], 'F2:270': [70_000_000, 591_933_000],
        'F1:400': [13_700_000_000, 13_940_896_000], 'F1:480': [6_060_000_000, 6_630_896_000], 'F1:770': [7_640_000_000, 7_310_000_000]}
QZSM = {'F2:010': [1_120_000_000, 682_158_000], 'F2:240': [1_895_000, (6_400_000, NET)], 'F2:250': [-876_000, (0, NET)],
        'F2:270': [1_019_000, (4_690_000, NET)],
        'F1:400': [3_900_000_000, 3_880_000_000], 'F1:480': [2_990_000_000, 2_983_000_000], 'F1:770': [910_000_000, 897_000_000]}


def view_of(monkeypatch, template, lines, columns=('2025', Q3), ccy='UZS'):
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: {})
    client = _client(monkeypatch, lambda t, **kw: table(template, columns, lines))
    return client.get(f'/api/catalog/issuer/TEST/view?ccy={ccy}').json()


def at(view, code, slot=SLOT):
    row = view['asFiled'].get(code)
    return row[view['grid']['keys'].index(slot)] if row else None


@pytest.mark.parametrize('lines,code,amount,reason', [
    (UZMK, 'F2010', 5_430_335.106, GROSS), (UZMK, 'F2020', -4_400_000.0, GROSS), (UZMK, 'F2030', 900_000.0, GROSS),
    (QZSM, 'F2240', 6_400.0, NET), (QZSM, 'F2250', 0, NET), (QZSM, 'F2270', 4_690.0, NET)])
def test_a_refused_income_line_comes_with_its_filed_amount_beside_the_lines(monkeypatch, lines, code, amount, reason):
    view = view_of(monkeypatch, 'industry', lines)
    assert at(view, code) == {'v': pytest.approx(amount), 'reason': reason}
    i = view['grid']['keys'].index(SLOT)
    assert view['lines'][code][i] is None, 'no indicator may read it'
    assert at(view, code, '2025') is None, 'a line that adds up is not marked'


def test_a_refused_revenue_still_draws_no_bridge(monkeypatch):
    view = view_of(monkeypatch, 'industry', UZMK)
    pl = view['pl'][view['grid']['keys'].index(SLOT)]
    assert pl['bridge'] is None and pl['flow'] == {'error': 'withheld'}


def test_in_dollars_income_takes_the_average_rate_and_a_balance_the_date_rate(monkeypatch):
    monkeypatch.setattr(usd_rates, 'period_rates', lambda keys: [{'flow': 10_000.0, 'stock': 12_500.0}] * len(keys))
    lines = {**UZMK, 'F1:400': [13_700_000_000, (13_000_000_000, 'SOURCE_BALANCE_MISMATCH')]}
    view = view_of(monkeypatch, 'industry', lines, ccy='USD')
    assert at(view, 'F2010')['v'] == pytest.approx(5_430_335.106 / 10_000)
    assert at(view, 'F1400') == {'v': pytest.approx(13_000_000 / 12_500), 'reason': 'SOURCE_BALANCE_MISMATCH'}


def test_an_insurers_refused_line_stands_under_the_enterprise_line_it_is_read_as(monkeypatch):
    why = 'SOURCE_INSURANCE_BALANCE_MISMATCH'
    lines = {'INSURANCE_PL:060': [194_765_916, 183_599_960], 'INSURANCE_PL:320': [21_848_903, 26_783_463],
             'INSURANCE_BS:490': [540_773_599, (363_687_892, why)], 'INSURANCE_BS:570': [136_024_256, (100_000_000, why)],
             'INSURANCE_BS:720': [179_270_160, (128_284_176, why)], 'INSURANCE_BS:1190': [225_479_183, (87_985_108, why)],
             'DERIVED:total_liabilities': [404_749_343, None]}
    view = view_of(monkeypatch, 'insurance', lines)
    assert at(view, 'F1400') == {'v': pytest.approx(363_687.892), 'reason': why}
    assert at(view, 'F1480')['v'] == pytest.approx(100_000)
    # Its liabilities are struck by the site from lines 720 and 1190: refused parts make no sum.
    assert at(view, 'F1770') == {'v': None, 'reason': 'PART_REFUSED'}


HIDDEN = ('ZERO_GROSS_LINE', 'UNFILLED_BANK_LINE', 'STATEMENT_CHECKS_FAILED', 'LINE_UNCONFIRMED', 'EMPTY_BANK_BALANCE_COLUMN', 'BANK_BALANCE_DATE_UNRESOLVED',
          'BANK_BALANCE_TOTALS_UNRESOLVED', 'UNIT_UNRESOLVED', 'AMOUNT_UNRESOLVED', 'CONFLICTING_SOURCE_VALUES', 'CODE_LABEL_MISMATCH',
          'UNDER_REVIEW', 'A_REASON_ADDED_LATER')


@pytest.mark.parametrize('reason', HIDDEN)
def test_a_refusal_that_leaves_no_believable_amount_gives_its_reason_alone(monkeypatch, reason):
    # Even were an amount left in the cell, it is not shown: the list names what may be.
    view = view_of(monkeypatch, 'bank', {'BANK_PL:1л': [100_000, 90_000], 'BANK_PL:4е': [50_000, (None, reason, '40000')],
                                         'BANK_PL:11': [5_000, (4_000, reason)]})
    assert at(view, 'NI') == {'v': None, 'reason': reason}
    assert at(view, 'NP') == {'v': None, 'reason': reason}


def test_a_settled_year_says_why_its_asset_lines_are_gone(monkeypatch):
    # BIOK 2024 repeats 2023's assets: the total is the next opening's, the lines under it are 2023's.
    lines = {'F1:130': [24_860_365, (24_860_365, 'SOURCE_ASSET_SUBTOTAL_MISMATCH')], 'F1:320': [17_454_336, 17_454_336],
             'F1:400': [94_799_303, (94_799_303, 'SOURCE_BALANCE_MISMATCH')], 'F1:480': [93_730_989, (111_178_602, 'SOURCE_BALANCE_MISMATCH')],
             'F1:770': [1_068_314, (26_207_266, 'SOURCE_BALANCE_MISMATCH')], 'F2:010': [1000, 1000]}
    series = {'2024': {'total_assets': 137_385_868.0, 'assets_confirmed_by': {'filed': 94_799_303.0, 'periods': ['2025Q1']}}}
    client = _client(monkeypatch, lambda t, **kw: table('industry', ('2023', '2024'), lines))
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: series)
    view = client.get('/api/catalog/issuer/BIOK/view').json()
    assert at(view, 'F1130', '2024') == at(view, 'F1320', '2024') == {'v': None, 'reason': 'ASSETS_REPLACED'}
    assert at(view, 'F1400', '2024') is None and at(view, 'F1480', '2024') is None, 'the settled totals are lines again'


# ------------------------------------------------- the bank form, as stored
def bank_view(monkeypatch, ticker, issuer_id):
    from catalogue.storage import get_catalog_conn
    c = get_catalog_conn()
    with c:
        c.execute('INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES (?,?,?) ON CONFLICT DO NOTHING', (ticker, 'bank', issuer_id))
    c.close()
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: {})
    co, _ = svc.own_issuer(ticker)
    return issuer_view.statement_view(co)


def test_a_banks_total_below_its_own_lines_is_shown_as_filed(monkeypatch, isolated_store):
    # MCBA 9M 2026 (226 232.737 mn on 4е against 843 196.704 mn of its lines), laid on Aloqabank's form.
    book = workbook('alkb_2025_complete_rows.json')
    small = code_row(book, '4д')['cells'][1]
    code_row(book, '4е')['cells'][1] = small
    record(book, ticker='ALKB', issuer_id='alkb', year=2025, quarter=0)
    rows = observations.nsbu(source_store.read('alkb', standard='NSBU', scope='separate'))
    cell = next(r for r in rows if r['source_form'] == 'BANK_PL' and r['source_code'] == '4е' and r['role'] == 'PRIMARY')
    assert cell['value'] is None and Decimal(cell['filed_amount']) == small, 'thousands of sum, as every value'
    view = bank_view(monkeypatch, 'ALKB', 'alkb')
    i = view['grid']['keys'].index('2025')
    assert at(view, 'NI', '2025') == {'v': pytest.approx(small / 1000), 'reason': 'LINE_CHECK_FAILED'}
    assert view['lines']['NI'][i] is None and view['checked'][i]['NI'] is None
    assert view['pl'][i]['flow'] == {'error': 'withheld'}


def test_the_amount_follows_the_filings_unit():
    book = workbook('alkb_2025_complete_rows.json')
    code_row(book, '4е')['cells'][1] = 5000
    from financial_columns.nsbu import rows
    doc = {'period_end': '2025-12-31', 'unit_scale': 1, 'quality': 'valid', 'scope': 'separate', 'issuer_id': 'x', 'template': 'bank',
           'source_version': 'v', 'rows': rows(book, template='bank'), 'source_forms': []}
    cell = next(r for r in observations.nsbu([doc]) if r['source_code'] == '4е' and r['role'] == 'PRIMARY')
    assert cell['value'] is None and Decimal(cell['filed_amount']) == 5
    refused = observations.nsbu([{**doc, 'quality': 'blocked'}])
    assert all(as_filed.amount(r) is None and 'filed_amount' not in r for r in refused), 'an unknown unit is no amount'


def test_row_numbers_filed_as_amounts_are_not_shown(monkeypatch, isolated_store):
    # SQB 2024 filed the row numbers 1…21 as amounts.
    record(workbook('sqbn_2024_bank_form.json'), ticker='SQBN', issuer_id='30', year=2024, quarter=0)
    rows = observations.nsbu(source_store.read('30', standard='NSBU', scope='separate'))
    assert not [r for r in rows if r['source_form'] == 'BANK_PL' and as_filed.amount(r) is not None]


def test_one_amount_on_two_lines_is_shown_on_both_and_marked(monkeypatch, isolated_store):
    # Agrobank 2021: 16 737 353 861 on lines 19 and 21 of a section that misses its total.
    record(json.loads(Path('tests/fixtures/openinfo/agba_2021_bank_form.json').read_text(encoding='utf-8')), ticker='AGBA', issuer_id='19', year=2021, quarter=0)
    view = bank_view(monkeypatch, 'AGBA', '19')
    for code in ('DUE', 'BOR'):
        assert at(view, code, '2021') == {'v': pytest.approx(16_737_353.861), 'reason': 'LINES_COPIED'}, code


def test_noughts_over_filled_lines_stay_a_gap(monkeypatch, isolated_store):
    book = workbook('drbk_2020_bank_form.json')
    code_row(book, '9')['cells'][1] = 123_896_409
    record(book, ticker='DRBK', issuer_id='26', year=2020, quarter=0)
    assert at(bank_view(monkeypatch, 'DRBK', '26'), 'II', '2020') == {'v': None, 'reason': 'ZERO_GROSS_LINE'}


def test_two_filings_that_disagree_show_neither_amount():
    base = {'role': 'PRIMARY', 'value': None, 'quality': 'blocked', 'reason': 'LINE_CHECK_FAILED', 'raw_label': 'x'}
    assert as_filed.amount(matrix.choose([{**base, 'filed_amount': '5'}, {**base, 'filed_amount': '7'}])) is None
    assert as_filed.amount(matrix.choose([{**base, 'filed_amount': '5'}, {**base, 'filed_amount': '5'}])) == 5
    clash = matrix.choose([{**base, 'filed_amount': '5'}, {**base, 'value': '7', 'quality': 'valid'}])
    assert clash['reason'] == 'CONFLICTING_SOURCE_VALUES' and 'filed_amount' not in clash


def test_a_period_an_administrator_holds_loses_the_filed_amount_too(monkeypatch):
    import data_quality
    monkeypatch.setattr(data_quality, 'held_public_periods', lambda ticker, form: {'2025'})
    rows = [{'period_end': '2025-12-31', 'value': None, 'quality': 'blocked', 'reason': 'LINE_CHECK_FAILED', 'filed_amount': '5', 'role': 'PRIMARY'}]
    service._check_filing_rows(rows, 'ALKB', 'NSBU')
    assert rows[0]['reason'] == 'UNDER_REVIEW' and 'filed_amount' not in rows[0]


# ------------------------------------------------- nothing else moves
@pytest.mark.parametrize('ticker,code', [('ABKZ', 'F2010'), ('ABKZ', 'F2270'), ('ABKZ', 'F1400'), ('HMKB', 'NI')])
def test_no_indicator_check_or_chart_reads_an_as_filed_amount(ticker, code):
    def refused():
        co = load(ticker)
        n = co.grid['n']
        co.d[code] = [None if i == 5 else v for i, v in enumerate(co.d[code])]
        co.wr = {code: [GROSS if i == 5 else None for i in range(n)]}
        return co
    without, with_it = refused(), refused()
    with_it.filed = {code: [{'v': 123456.0, 'reason': GROSS} if i == 5 else None for i in range(with_it.grid['n'])]}
    before, after = issuer_view.statement_view(without), issuer_view.statement_view(with_it)
    assert after.pop('asFiled')[code][5]['v'] == 123456.0
    before.pop('asFiled')
    assert before == after


def test_net_loans_of_a_balance_that_does_not_add_up_are_the_filed_line():
    co = load('HMKB')
    co.d['E'][5] = co.d['E'][5] * 3
    co._ok = co._hist = None
    view = issuer_view.statement_view(co)
    assert view['checked'][5]['NL'] is None and view['hist'][5]['NL'] is None
    assert view['asFiled']['NL'][5] == {'v': co.d['NL'][5], 'reason': 'BALANCE_NOT_SOUND'}


# ------------------------------------------------- quarters
YEAR = ['2026-03-31', '2026-06-30', '2026-09-30']


def quarters(quarter, interim, annual=None, template='industry', columns=YEAR):
    q = table(template, columns, quarter)
    return issuer_quarters.quarter_view(template, q, q, table(template, ['2026-06-30', '2026-09-30'], interim), table(template, ['2026'], annual or {}))


NO_Q = (None, 'PERIOD_COVERAGE_MISSING')  # what periods.calculate answers when an input is refused


def test_a_quarter_between_two_filed_totals_one_of_them_refused_is_their_difference_marked():
    view = quarters({'F2:010': [1_000_000, 1_100_000, NO_Q], 'F2:030': [(300_000, GROSS), NO_Q, NO_Q], 'F1:400': [9, 9, (8_000, 'SOURCE_BALANCE_MISMATCH')]},
                    {'F2:010': [2_100_000, (3_500_000, GROSS)], 'F2:030': [700_000, (900_000, GROSS)]})
    assert view['asFiled']['F2010'] == [None, None, {'v': pytest.approx(1_400.0), 'reason': GROSS, 'calc': True}]
    assert view['asFiled']['F2030'] == [{'v': pytest.approx(300.0), 'reason': GROSS}, {'v': pytest.approx(400.0), 'reason': GROSS, 'calc': True},
                                        {'v': pytest.approx(200.0), 'reason': GROSS, 'calc': True}]
    assert view['asFiled']['F1400'][2] == {'v': pytest.approx(8.0), 'reason': 'SOURCE_BALANCE_MISMATCH'}
    assert view['lines']['F2010'][2] is None
    usd = issuer_quarters.convert(view, [{'flow': 10.0, 'stock': 20.0}] * 3)
    assert usd['asFiled']['F2010'][2] == {'v': pytest.approx(140.0), 'reason': GROSS, 'calc': True}
    assert usd['asFiled']['F1400'][2]['v'] == pytest.approx(0.4)


def test_a_quarter_without_one_of_its_totals_or_with_a_hidden_one_stays_blank():
    missing = quarters({'F2:030': [None, None, NO_Q]}, {'F2:030': [None, (900_000, GROSS)]})
    assert not (missing['asFiled'].get('F2030') or [None] * 3)[2]
    hidden = quarters({'BANK_PL:7з': [100, 100, NO_Q]}, {'BANK_PL:7з': [200, (None, 'UNFILLED_BANK_LINE')]}, template='bank')
    assert hidden['asFiled']['OPX'][2] == {'v': None, 'reason': 'UNFILLED_BANK_LINE'}


def test_a_withdrawn_quarter_shows_no_as_filed_income():
    # The nine months' revenue is below the half-year's, so the half-year is the
    # odd filing (rising_chain) and both quarters rest on it.
    view = quarters({'F2:010': [1_000_000, 1_100_000, NO_Q], 'F2:030': [300_000, 400_000, NO_Q]},
                    {'F2:010': [2_100_000, (1_500_000, GROSS)], 'F2:030': [700_000, (900_000, GROSS)]})
    assert view['withdrawn'] == ['2026-06-30', '2026-09-30']
    assert not any((view['asFiled'].get(code) or [None] * 3)[2] for code in ('F2010', 'F2030'))


def test_a_gross_line_whose_refused_total_falls_within_the_year_gives_no_negative_quarter():
    # MCBA: 4е of nine months, 226 bn, under a half-year already above it.
    view = quarters({'BANK_PL:1л': [100, 100, 100], 'BANK_PL:4е': [200, 250, NO_Q]},
                    {'BANK_PL:1л': [200, 300], 'BANK_PL:4е': [450, (None, 'LINE_CHECK_FAILED', '226')]}, template='bank')
    assert view['asFiled']['NI'][2] == {'v': None, 'reason': 'RUNNING_TOTAL_FELL'}


# ------------------------------------------------- the downloaded table
def test_the_file_prints_a_banks_as_filed_amount_highlighted():
    from openpyxl import load_workbook
    payload = {'ticker': 'MCBA', 'issuer_name': 'bank', 'standard': 'NSBU', 'scope': 'separate', 'freq': 'annual', 'ratios': [],
               'columns': [{'key': '2025', 'label': '2025', 'end': '2025-12-31'}],
               'rows': [{'label': 'NI', 'source_code': '4е', 'source_form': 'BANK_PL', 'unit': 'UZS_thousand', 'cells': {
                   '2025': {'value': None, 'quality': 'blocked', 'reason': 'LINE_CHECK_FAILED', 'filed_amount': '226232737'}}},
                        {'label': 'OPX', 'source_code': '7з', 'source_form': 'BANK_PL', 'unit': 'UZS_thousand', 'cells': {
                            '2025': {'value': None, 'quality': 'blocked', 'reason': 'STATEMENT_CHECKS_FAILED', 'filed_amount': '18'}}}]}
    how = dict(lang='en', tab='original', from_year=2020, query='')
    text, _ = table_export.export_table(copy.deepcopy(payload), 'csv', **how)
    rows = list(csv.reader(io.StringIO(text.decode('utf-8-sig'))))
    assert rows[0][3:] == ['2025', 'Note'] and rows[1][3:] == ['226232737', "2025: as reported, the report's lines do not add up"] and rows[2][3:] == ['', '']
    book, _ = table_export.export_table(payload, 'xlsx', **how)
    cell = load_workbook(io.BytesIO(book)).active['D6']
    assert cell.value == 226232737 and cell.fill.fgColor.rgb.endswith('FFF0C2') and 'LINE_CHECK_FAILED' in cell.comment.text


def test_the_peer_pack_never_carries_an_as_filed_amount(monkeypatch):
    lines = {'F2:010': [1000, (900, GROSS)], 'F1:400': [5000, 5000]}
    monkeypatch.setattr(peer_pack, 'load_columns', lambda t, **kw: table('industry', ('2025', Q3), lines))
    monkeypatch.setattr(peer_pack.issuer_twelve, 'read', lambda *a, **kw: None)
    assert peer_pack._issuer({'ticker': 'UZMK'})['lines']['F2:010'] == [1000, None]


def test_a_banks_quarter_comes_from_its_stored_running_totals(monkeypatch, isolated_store):
    """The whole path: two filings of one form, 4е of the nine months under its own lines."""
    half, nine = workbook('alkb_2025_complete_rows.json', scale='0.3'), workbook('alkb_2025_complete_rows.json', scale='0.7')
    code_row(nine, '4е')['cells'][1] = code_row(nine, '4а')['cells'][1]
    record(half, ticker='ALKB', issuer_id='alkb', year=2026, quarter=2)
    record(nine, ticker='ALKB', issuer_id='alkb', year=2026, quarter=3)
    from catalogue.storage import get_catalog_conn
    c = get_catalog_conn()
    with c:
        c.execute('INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES (?,?,?)', ('ALKB', 'bank', 'alkb'))
    c.close()
    svc.clear()
    view = svc.quarters('ALKB')
    svc.clear()
    i, filed, before = view['keys'].index(Q3), code_row(nine, '4е')['cells'][1], code_row(half, '4е')['cells'][1]
    assert view['lines']['NI'][i] is None and view['lines']['II'][i] is not None
    assert filed > before
    assert view['asFiled']['NI'][i] == {'v': pytest.approx((filed - before) / 1000), 'reason': 'LINE_CHECK_FAILED', 'calc': True}


# ------------------------------------------------- the year before the page's first
def _since(monkeypatch, template, lines, columns):
    """own_issuer and the pack over a statement store that keeps `columns`, as financial_columns cuts them."""
    whole = table(template, columns, lines)

    def load(ticker, from_year=0, **kw):
        cols = [c for c in whole['columns'] if int(c['key'][:4]) >= from_year]
        keys = {c['key'] for c in cols}
        return {**whole, 'columns': cols, 'rows': [{**r, 'cells': {k: x for k, x in r['cells'].items() if k in keys}} for r in whole['rows']]}
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: {})
    monkeypatch.setattr(peer_pack, 'load_columns', load)
    monkeypatch.setattr(svc, '_market_row', lambda ticker: None)
    monkeypatch.setattr(svc.switches, 'unified', lambda: True)
    return svc.own_issuer('TEST')[0], peer_pack._issuer({'ticker': 'TEST'})


BALANCE = {'F1:400': [900, 1000, 1100], 'F1:480': [500, 600, 700], 'F1:770': [400, 400, 400], 'F2:270': [10, 20, 30]}


@pytest.mark.parametrize('template,lines,grown,why', [
    ('industry', {'F2:010': [200, 300, 330], **BALANCE}, 50.0, None),
    ('insurance', {'INSURANCE_PL:060': [200, 300, 330], 'INSURANCE_PL:320': [10, 20, 30]}, 50.0, None),
    ('industry', {'F2:010': [(200, GROSS), 300, 330], **BALANCE}, None, {'year': 2019, 'reason': GROSS, 'zero': False}),
    ('industry', {'F2:010': [0, 300, 330], **BALANCE}, None, {'year': 2019, 'reason': None, 'zero': True}),
    ('industry', {'F2:010': [None, 300, 330], **BALANCE}, None, None),
])
def test_2020_grows_from_2019_which_stays_off_the_page(monkeypatch, template, lines, grown, why):
    co, packed = _since(monkeypatch, template, lines, ('2019', '2020', '2021'))
    view = issuer_view.statement_view(co)
    assert view['grid']['keys'] == ['2020', '2021'] and view['hist'][1]['rg'] == pytest.approx(10)
    assert view['hist'][0]['rg'] == (None if grown is None else pytest.approx(grown))
    assert view.get('opening') == why
    # Averages of 2020 still know no 2019, and nothing of it is held or refused.
    if template == 'industry':
        assert view['hist'][0]['roe'] == pytest.approx(20 / 600 * 100) and view['hist'][0]['ebitda'] is None
    assert not view['held'] and '2019' not in json.dumps([packed['columns'], packed['lines'], packed['reasons'], packed['twelve']])
    assert packed['columns'] == ['2020', '2021']
    sent = peer_pack.with_audit({'issuers': {'TEST': packed}})['issuers']['TEST']
    assert 'opening' not in sent
    peer = svc.peer_issuer('TEST', packed, co.grid)
    assert svc.issuer_model.history(peer)[0]['rg'] == view['hist'][0]['rg'], 'the page and the comparison strike one figure'


def test_a_company_that_stopped_filing_in_2019_gets_no_page_from_it(monkeypatch):
    lines = {'F2:010': [200, 150], 'F2:270': [10, 5]}
    with pytest.raises(svc.NotFiled):
        _since(monkeypatch, 'industry', lines, ('2018', '2019-09-30'))
