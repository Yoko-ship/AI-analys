"""The AI report and the catalogue state the same balance lines of a bank.

They read one filing apart: the catalogue by its form (`financial_columns`),
the report by its last amount column. Turonbank's nine months of 2026 stand in
two parts, one per column (Openinfo 1304), so the report took 7.4 trn of loans
for 15.0 and wrote that they had fallen by half.
"""
import json
import re
from copy import deepcopy
from pathlib import Path

import pytest

import issuer_financials as financials
import sector_report_service as service
from catalogue.storage import get_catalog_conn
from financial_columns import source_store

FORMS = Path('tests/fixtures/openinfo')
FILED = json.loads((FORMS / 'bank_report_balances.json').read_text(encoding='utf-8'))
LINES = {'loan_portfolio': 'NL', 'loan_reserves': 'RES', 'customer_funds': 'DEP', 'demand_deposits': 'DD', 'savings_deposits': 'SD',
         'term_deposits': 'TD', 'cash': 'CASH', 'central_bank_balances': 'CBU', 'due_from_banks': 'IB'}


def form(name):
    """A filing as the parser leaves it. Only balances were copied from Openinfo:
    the income statement under them is the blank's own (Ipoteka-bank's amounts)."""
    if name not in FILED:
        return json.loads((FORMS / f'{name}.json').read_text(encoding='utf-8'))
    filed = FILED[name]
    book = json.loads((FORMS / 'iptb_2026q3_complete_rows.json').read_text(encoding='utf-8'))
    amounts = iter(filed['rows'].values())
    for row in book['sheets'][0]['source_rows']:
        if row['row'] == 4:
            row['cells'][1] = filed['end']
        elif 36 <= row['row'] <= 91 and row['cells'][1] is not None:
            values = next(amounts)
            row['cells'][1:] = values
    assert next(amounts, None) is None
    return {**book, 'source_url': filed['url']}


def book(name):
    data = deepcopy(form(name))
    for sheet in data['sheets']:
        sheet['table_rows'] = [{'row': r['row'], 'label': r['cells'][0], 'source_cells': ['' if v is None else v for v in r['cells']],
                                'numeric_values': [v for v in r['cells'][1:] if isinstance(v, (int, float))]}
                               for r in sheet['source_rows'] if r['cells'][0] and any(isinstance(v, (int, float)) for v in r['cells'][1:])]
    return {'ok': True, 'income': data, 'balance': data}


class Bank:
    """One bank: its forms in the catalogue, its workbooks, its stored totals."""

    def __init__(self, monkeypatch, tmp_path, ticker, filings, workbooks=True):
        monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
        self.patch, self.ticker, self.filings, self.workbooks = monkeypatch, ticker, filings, workbooks
        conn = get_catalog_conn()
        with conn:
            conn.execute('INSERT INTO catalog_companies (ticker, company_name, org_id) VALUES (?,?,?)', (ticker, f'{ticker} tijorat banki', '77'))
        conn.close()
        for period, name in filings.items():
            year, quarter = financials.period_key(period)
            source = form(name)
            source_store.record_nsbu(ticker=ticker, issuer_id='77', year=year, quarter=quarter if 'Q' in period else 0, template='bank',
                                     data={'ok': True, 'income': source, 'balance': source},
                                     urls={'excel_url': source['source_url'], 'published_at': (FILED.get(name) or source).get('published_at') or source['captured_at']})

    def page(self, day):
        """The catalogue's own lines of that day, thousands of sum."""
        from server.catalog import issuer_model as m, issuer_twelve, peer_pack
        table = peer_pack.load_columns(self.ticker, view='full', freq='quarter', form='NSBU', scope='separate',
                                       include_sources=False, include_ratios=False, from_year=2015)
        co, _ = issuer_twelve._quarters(self.ticker, 'bank', 'bank', table)
        i = co.grid['keys'].index(day)
        held = m.bank_checked(co)[i]
        return {**{code: co.g(code, i) for code in LINES.values()}, **{code: held[code] for code in ('NL', 'RES', 'DEP', 'A', 'L', 'E')}}

    def report(self, period, *, reviewed=(), stored=None, lang='ru', **changes):
        def totals(day):
            try:
                row = self.page(day)
            except ValueError:
                return {}
            return {} if row['A'] is None else {'total_assets': row['A'] * 1000, 'total_liabilities': row['L'] * 1000, 'total_equity': row['E'] * 1000}
        year = financials.period_key(period)[0]
        history = {p: {'date': financials.period_end(p), 'total_assets': got['total_assets']}
                   for p in self.filings if (got := totals(financials.period_end(p)))}
        snapshot = {'organization_type': 'bank', 'standard': 'nsbu', 'scope': 'separate', 'period': period,
                    'period_basis': 'cumulative_ytd' if 'Q' in period else 'annual', 'previous_comparable_period': None,
                    'current_values': {**totals(financials.period_end(period)), 'revenue': 9447836814, 'net_income': 2072293767, **(stored or {})},
                    'previous_values': {}, 'opening_values': totals(f'{year - 1}-12-31'), 'balance_history': history,
                    'comparison_sources': {}, 'reviewed_correction_fields': list(reviewed),
                    'source': {'url': 'https://openinfo.uz/ru/reports/1/'},
                    'quality': {'traceable': True, 'verification_status': 'verified', 'data_quality': []}, **changes}
        workbooks = {financials.period_key(p) if 'Q' in p else (int(p), 0): book(name) for p, name in self.filings.items()} if self.workbooks else {}
        self.seen = {}
        make = service.financial_analysis_sector_report.make_report

        def made(snap, *args, **kwargs):
            self.seen = deepcopy(snap)
            return make(snap, *args, **kwargs)
        for name, value in {'classify_organization': lambda *_: 'bank', 'financial_snapshot': lambda *_, **__: deepcopy(snapshot),
                            'report_rows': lambda *_: [{'period': p, 'excel_url': form(n)['source_url']} for p, n in self.filings.items()],
                            'fetch_report_excel_data': lambda t, f, y, q, **_: deepcopy(workbooks.get((y, q), {'ok': False})),
                            'quote_and_trade': lambda *_: ({}, {})}.items():
            self.patch.setattr(financials, name, value)
        self.patch.setattr(service.financial_analysis_sector_report, 'make_report', made)
        self.patch.setattr(service, '_REPORT_CACHE', {})
        issuer = {'id': '77', 'ticker': self.ticker, 'name': 'Bank', 'sector': 'bank', 'oked_code': '64190'}
        report = service.sector_report(issuer, 'nsbu', period, 'separate', lang, persist=False)
        self.patch.setattr(service.financial_analysis_sector_report, 'make_report', make)
        return report


@pytest.fixture
def bank(monkeypatch, tmp_path):
    return lambda *args, **kwargs: Bank(monkeypatch, tmp_path, *args, **kwargs)


def facts(report):
    return {fact['metric_code']: fact for fact in report['verified_facts']}


def words(report):
    """Every sentence of the report, without its figures' data."""
    def walk(node):
        if isinstance(node, str):
            yield node
        elif isinstance(node, dict):
            for value in node.values():
                yield from walk(value)
        elif isinstance(node, list):
            for value in node:
                yield from walk(value)
    return '\n'.join(walk({k: v for k, v in report.items() if k != 'verified_facts'}))


TNBN = {'2025': 'TNBN 2025', '2026Q3': 'TNBN 2026Q3'}


def test_a_balance_filed_in_two_parts_is_read_as_their_sum(bank):
    report = bank('TNBN', TNBN).report('2026Q3')
    got = facts(report)
    assert {k: got[k]['value'] for k in ('loan_portfolio', 'customer_funds', 'central_bank_balances', 'due_from_banks', 'cash', 'loan_reserves')} == {
        'loan_portfolio': 15027096523, 'customer_funds': 8974262611, 'central_bank_balances': 631640176,
        'due_from_banks': 1250473328, 'cash': 432170340, 'loan_reserves': 93702209}
    assert got['share_capital']['value'] == 2236659424, 'the capital stands in the left part alone'
    assert got['loan_portfolio']['previous'] == 14199732129 and got['loan_portfolio']['previous_date'] == '2025-12-31'
    assert round(got['loan_portfolio']['change_pct'], 1) == 5.8 and round(got['customer_funds']['change_pct'], 1) == 8.9
    text = words(report)
    assert not re.search(r'(?<![\d,.])48\s*%', text) and '4,8 раза' not in text


def test_gross_loans_repeated_on_the_leasing_line_are_counted_once(bank):
    """TNBN, nine months of 2025 (Openinfo 1174): 7б repeats 7а."""
    got = facts(bank('TNBN', {'2025Q3': 'TNBN 2025Q3'}).report('2025Q3'))
    assert got['loan_portfolio']['value'] == 13617699013 and got['loan_reserves']['value'] == 155612818


def test_assets_in_one_column_and_liabilities_in_the_other_leave_no_false_zero(bank):
    """UNVB, nine months of 2026 (Openinfo 1309): the two sides of one date stand in a column each."""
    report = bank('UNVB', {'2026Q3': 'UNVB 2026Q3'}).report('2026Q3')
    got = facts(report)
    assert {k: got[k]['value'] for k in ('loan_portfolio', 'central_bank_balances', 'due_from_banks', 'loan_reserves', 'customer_funds', 'cash')} == {
        'loan_portfolio': 2722191087, 'central_bank_balances': 593395087, 'due_from_banks': 26124450,
        'loan_reserves': 45401334, 'customer_funds': 3560220845, 'cash': 459344736}
    assert not any(item['code'] == 'KEY_LINE_MISSING' for item in report['data_quality'])


@pytest.mark.parametrize('ticker, name, loans', [('AGBA', 'agba_2026q3_bank_form', 92306365468), ('INFB', 'INFB 2026Q3', 12803569714)])
def test_an_empty_net_line_still_gives_the_loans(bank, ticker, name, loans):
    assert facts(bank(ticker, {'2026Q3': name}).report('2026Q3'))['loan_portfolio']['value'] == loans


@pytest.mark.parametrize('ticker, name', [('IPTB', 'iptb_2026q3_complete_rows'), ('SQBN', 'sqbn_2026q3_bank_form'), ('ORFI', 'orfi_2026q3_bank_form')])
def test_a_form_both_read_alike_keeps_its_figures(monkeypatch, bank, ticker, name):
    """An opening and a closing column, or the closing one alone on the left."""
    one = bank(ticker, {'2026Q3': name})
    after = facts(one.report('2026Q3'))
    monkeypatch.setattr('server.metrics.bank_lines.balances', lambda *_, **__: {})
    before = facts(one.report('2026Q3'))
    assert {k: (v['value'], v['previous']) for k, v in after.items()} == {k: (v['value'], v['previous']) for k, v in before.items()}


def test_a_stored_form_stands_in_for_a_workbook_that_is_not_at_hand(bank):
    got = facts(bank('TNBN', TNBN, workbooks=False).report('2026Q3'))
    assert (got['loan_portfolio']['value'], got['customer_funds']['value']) == (15027096523, 8974262611)
    assert got['loan_portfolio']['previous'] == 14199732129


def test_a_reviewed_correction_beats_the_checked_line(bank):
    got = facts(bank('TNBN', TNBN).report('2026Q3', reviewed=['loan_portfolio'], stored={'loan_portfolio': 15000000000}))
    assert got['loan_portfolio']['value'] == 15000000000 and got['customer_funds']['value'] == 8974262611


def test_a_line_the_catalogue_withholds_is_absent_and_not_nought(monkeypatch, bank):
    from server.metrics import bank_lines
    read = bank_lines.balances
    monkeypatch.setattr(bank_lines, 'balances', lambda *a, **k: {day: {**row, **{f: {**row[f], 'value': None} for f in ('loan_portfolio', 'loan_reserves')}} for day, row in read(*a, **k).items()})
    one = bank('TNBN', TNBN)
    report = one.report('2026Q3')
    assert not {'loan_portfolio', 'loan_reserves'} & set(facts(report))
    assert not {'loan_portfolio', 'loan_reserves'} & set(one.seen['opening_values'])
    missing = next(item for item in report['data_quality'] if item['code'] == 'KEY_LINE_MISSING')
    assert missing['lines'] == ['loan_portfolio']


def test_a_balance_the_catalogue_refuses_gives_no_lines(bank):
    """OCBK, nine months of 2026 (Openinfo 1308): its line 30 is not the sum of its parts."""
    from server.metrics import bank_lines
    one = bank('OCBK', {'2026Q3': 'ocbk_2026q3_bank_form'})
    assert one.page('2026-09-30')['A'] is None
    assert '2026-09-30' not in bank_lines.balances('OCBK', from_year=2025)


@pytest.mark.parametrize('ticker, filings, period', [
    ('TNBN', TNBN, '2026Q3'), ('TNBN', {'2025Q3': 'TNBN 2025Q3'}, '2025Q3'), ('UNVB', {'2026Q3': 'UNVB 2026Q3'}, '2026Q3'),
    ('INFB', {'2026Q3': 'INFB 2026Q3'}, '2026Q3'), ('AGBA', {'2025': 'agba_2025_bank_form', '2026Q3': 'agba_2026q3_bank_form'}, '2026Q3'),
    ('BRBN', {'2025': 'brbn_2025_bank_form', '2026Q3': 'brbn_2026q3_bank_form'}, '2026Q3'), ('IPTB', {'2026Q3': 'iptb_2026q3_complete_rows'}, '2026Q3'),
    ('SQBN', {'2025': 'sqbn_2025_bank_form', '2026Q3': 'sqbn_2026q3_bank_form'}, '2026Q3'),
    ('ORFI', {'2025': 'orfi_2025_bank_form', '2026Q3': 'orfi_2026q3_bank_form'}, '2026Q3'),
    ('TNBN', {'2025': 'TNBN 2025'}, '2025'), ('AGBA', {'2023': 'agba_2023_bank_form'}, '2023'), ('TRSB', {'2025': 'trsb_2025_bank_form'}, '2025'),
    ('BRBN', {'2024': 'brbn_2024_bank_form', '2025': 'brbn_2025_bank_form'}, '2025'), ('SQBN', {'2025': 'sqbn_2025_bank_form'}, '2025')])
def test_the_report_states_the_catalogues_lines(bank, ticker, filings, period):
    one = bank(ticker, filings)
    report = one.report(period)
    page, got, compared = one.page(financials.period_end(period)), facts(report), 0
    assert page['A'] is not None and report['status'] in {'available', 'stale'}
    for field, code in LINES.items():
        if field in got:
            assert got[field]['value'] == pytest.approx(page[code] * 1000, abs=0.01), field
            compared += 1
            if got[field]['previous'] is not None:
                assert got[field]['previous'] == pytest.approx(one.page(got[field]['previous_date'])[code] * 1000, abs=0.01), field
        elif page[code]:
            pytest.fail(f'{field}: the catalogue shows {page[code]}, the report nothing')
    assert compared >= 6


def test_the_line_of_the_form_is_named(bank):
    one = bank('TNBN', TNBN)
    one.report('2026Q3')
    assert one.seen['field_sources']['loan_portfolio']['source_line_id'] == 'BANK_BS:7г'
    assert one.seen['field_sources']['customer_funds']['source_line_id'] == 'BANK_BS:15+16+17'
    one = bank('AGBA', {'2026Q3': 'agba_2026q3_bank_form'})
    one.report('2026Q3')
    assert one.seen['field_sources']['loan_portfolio']['source_line_id'] == 'BANK_BS:7а+7б-7в'


def test_the_lines_are_read_once_and_nothing_is_written(monkeypatch, bank):
    from server.metrics import bank_lines
    one, calls = bank('TNBN', TNBN), []
    load = bank_lines.load
    one.report('2026Q3')
    monkeypatch.setattr(bank_lines, 'load', lambda *a, **k: calls.append(k) or load(*a, **k))
    monkeypatch.setattr(one, 'page', lambda day: {'A': 22525366.462, 'L': 19798354.289, 'E': 2727012.173} if day == '2026-09-30' else
                        {'A': 21767899.109, 'L': 19675758.850, 'E': 2092140.259})
    conn = get_catalog_conn()
    before = list(conn.iterdump()) if hasattr(conn, 'iterdump') else None
    one.report('2026Q3')
    assert len(calls) == 1
    if before is not None:
        assert list(conn.iterdump()) == before
    conn.close()


@pytest.mark.parametrize('org', ['microfinance_bank', 'microfinance', 'insurance', 'non_financial'])
def test_other_companies_are_not_asked_for_bank_lines(monkeypatch, org):
    monkeypatch.setattr('server.metrics.bank_lines.balances', lambda *_, **__: pytest.fail('read'))
    snapshot = {'current_values': {'total_assets': 1}, 'opening_values': {}}
    service.lay_checked_bank_lines({'id': '1', 'ticker': 'X'}, snapshot, 'nsbu', 'separate', org)
    assert snapshot == {'current_values': {'total_assets': 1}, 'opening_values': {}}
