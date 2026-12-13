"""Real filing cases for the deterministic company comparison contract."""
from copy import deepcopy
from datetime import date
import importlib

import pytest
from fastapi.testclient import TestClient

# These are reported NSBU values, in thousand UZS, already covered by the
# catalog's real-case tests. SQBN FY2024 is its known line-number/zero filing.
HMKB_2025 = dict(revenue=5_174_244_859, net_income=1_704_969_118,
                 total_assets=35_911_649_727, total_equity=6_704_709_904,
                 total_liabilities=29_206_939_823, gross_profit=3_956_102_734,
                 operating_expenses=1_890_152_285)
HMKB_2024 = dict(revenue=4_353_666_010, net_income=1_426_604_717,
                 total_assets=28_708_226_712, total_equity=5_161_403_031,
                 total_liabilities=23_546_823_681, gross_profit=3_168_483_582,
                 operating_expenses=1_413_924_153)
HMKB_Q3 = dict(revenue=4_645_444_343, net_income=1_480_422_343,
               total_assets=44_389_278_550, total_equity=8_185_132_247,
               total_liabilities=36_204_146_303, gross_profit=3_577_446_147,
               operating_expenses=1_819_867_178)
SQBN_BAD = dict(revenue=1, net_income=13, total_assets=0,
                total_equity=0, total_liabilities=0, gross_profit=14, operating_expenses=6)


@pytest.fixture
def source(monkeypatch):
    service = importlib.import_module('server.comparison.service')
    import catalogue.snapshots as snapshots
    import catalogue.ratios as ratios
    import catalogue.filings as filings
    import catalogue.organization as org
    import financial_ingestion.publication as publication
    from reporting import store
    records = {
        'HMKB': {'ticker': 'HMKB', 'name': 'Hamkorbank', 'type': 'stock', 'isin': 'UZHMKB', 'sector': 'finance'},
        'HMKBP': {'ticker': 'HMKBP', 'name': 'Hamkorbank', 'type': 'stock', 'isin': 'UZHMKBP', 'sector': 'finance', 'is_preferred': True},
        'SQBN': {'ticker': 'SQBN', 'name': 'SQB bank', 'type': 'stock', 'isin': 'UZSQBN', 'sector': 'finance'},
        'UZTL': {'ticker': 'UZTL', 'name': 'Uztelecom', 'type': 'stock', 'isin': 'UZUZTL', 'sector': 'telecom'},
        'BOND': {'ticker': 'BOND', 'name': 'Bond', 'type': 'bond'},
    }
    annual = {'HMKB': {'2025': HMKB_2025, '2024': HMKB_2024}, 'SQBN': {'2024': SQBN_BAD}, 'UZTL': {}}
    quarters = {'HMKB': {'2026Q3': HMKB_Q3}, 'SQBN': {}, 'UZTL': {}}
    monkeypatch.setattr(service, 'get_securities_map', lambda: deepcopy(records))
    monkeypatch.setattr(snapshots, 'get_financials_series', lambda t, form='NSBU': deepcopy(annual.get(t.replace('HMKBP', 'HMKB'), {})))
    monkeypatch.setattr(snapshots, 'get_financials_series_quarterly', lambda t, form='NSBU': deepcopy(quarters.get(t.replace('HMKBP', 'HMKB'), {})))
    monkeypatch.setattr(ratios, '_filed_periods', lambda t, form: {'2025', '2024', '2026Q3'})
    monkeypatch.setattr(org, 'filing_org_types', lambda ts: {t: 'bank' for t in ts if t != 'UZTL'})
    def reports(t):
        return [{'report_form': 'NSBU', 'year': int(p[:4]), 'quarter': int(p[-1]) if 'Q' in p else 0,
                 'pdf_url': 'https://openinfo.uz/ru/reports/to_pdf31438/', 'published_at': '2026-10-19', 'report_id': 31438}
                for p in [*annual.get(t, {}), *quarters.get(t, {})]]
    monkeypatch.setattr(filings, 'get_company_reports', reports)
    monkeypatch.setattr(filings, 'get_company_index', lambda t: {'org_id': t, 'tickers': ['HMKB', 'HMKBP'] if t in ['HMKB', 'HMKBP'] else [t]})
    monkeypatch.setattr(publication, 'snapshots', lambda t, scope=None: [])
    monkeypatch.setattr(store, 'latest_publication', lambda *args: None)
    monkeypatch.setattr(service, 'market_rows', lambda securities: {
        'HMKB': {**records['HMKB'], 'last_price': 100, 'last_trade_date': date.today().isoformat(), 'shares_outstanding': 1_000_000_000},
        'HMKBP': {**records['HMKBP'], 'last_price': 1000, 'last_trade_date': date.today().isoformat(), 'shares_outstanding': 10_000_000},
    })
    monkeypatch.setattr(service.market_store, 'get_all_trade_stats', lambda: {})
    return service, annual, quarters


def test_real_hamkorbank_statement_is_scaled_once_and_source_linked(source):
    service, _, _ = source
    result = service.compare(['HMKB'], '2025', 'NSBU', 'separate')
    col = result['companies'][0]
    assert result['period'] == '2025'
    assert result['period_basis'] == 'annual'
    assert col['metrics']['net_profit']['value'] == HMKB_2025['net_income'] * 1000
    assert col['metrics']['interest_income']['value'] == HMKB_2025['revenue'] * 1000
    assert col['metrics']['revenue']['status'] == 'not_applicable'
    assert col['metrics']['net_profit']['source']['url'].startswith('https://openinfo.uz/')
    assert col['metrics']['net_profit']['change'] == pytest.approx((HMKB_2025['net_income'] / HMKB_2024['net_income'] - 1) * 100)
    assert col['metrics']['roe']['value'] == pytest.approx(HMKB_2025['net_income'] / ((HMKB_2024['total_equity'] + HMKB_2025['total_equity']) / 2) * 100)
    assert col['metrics']['roe']['formula']
    assert 'ranking' not in result and 'summary' not in result


def test_cumulative_nine_month_figures_are_not_discrete_quarters(source):
    service, _, _ = source
    result = service.compare(['HMKB'], '2026Q3', 'NSBU', 'separate')
    assert result['period_basis'] == 'cumulative_ytd'
    metrics = result['companies'][0]['metrics']
    assert metrics['net_profit']['value'] == 1_480_422_343_000
    assert metrics['roe']['value'] == pytest.approx(HMKB_Q3['net_income'] * 12 / 9 / ((HMKB_2025['total_equity'] + HMKB_Q3['total_equity']) / 2) * 100)
    assert metrics['roe']['annualised'] is True
    assert metrics['net_profit']['change'] is None


def test_exact_period_never_falls_back_and_junk_filings_never_become_figures(source):
    service, _, _ = source
    result = service.compare(['HMKB', 'SQBN'], '2024', 'NSBU', 'separate')
    assert result['companies'][0]['metrics']['net_profit']['value'] == HMKB_2024['net_income'] * 1000
    assert result['companies'][1]['metrics']['net_profit']['value'] is None
    assert result['companies'][1]['status'] == 'unavailable'
    missing = service.compare(['SQBN'], '2025', 'NSBU', 'separate')
    assert missing['companies'][0]['metrics']['assets']['value'] is None


@pytest.mark.parametrize('standard,scope', [('NSBU', 'consolidated'), ('IFRS', 'separate'), ('IFRS', 'consolidated')])
def test_standards_and_scopes_never_borrow_nsbu_figures(source, standard, scope):
    service, _, _ = source
    result = service.compare(['HMKB'], '2025', standard, scope)
    assert result['companies'][0]['metrics']['net_profit']['value'] is None


def test_latest_uses_one_shared_period_not_each_companys_latest(source):
    service, annual, _ = source
    annual['SQBN']['2025'] = {**HMKB_2025, 'net_income': 1_880_069_362}
    result = service.compare(['HMKB', 'SQBN'], 'latest', 'NSBU', 'separate')
    assert result['period'] == '2025'
    assert all(c['metrics']['net_profit']['period'] == '2025' for c in result['companies'])


def test_issuer_capitalisation_covers_both_share_classes(source):
    service, _, _ = source
    result = service.compare(['HMKB', 'HMKBP'], '2025', 'NSBU', 'separate')
    left, right = result['companies']
    assert left['metrics']['market_cap']['value'] == 110_000_000_000
    assert right['metrics']['market_cap']['value'] == left['metrics']['market_cap']['value']
    assert left['metrics']['pe']['value'] == right['metrics']['pe']['value']
    assert left['metrics']['pb']['value'] == pytest.approx(110_000_000_000 / (HMKB_2025['total_equity'] * 1000))
    assert left['metrics']['pb']['value'] == right['metrics']['pb']['value']
    assert left['metrics']['price']['value'] != right['metrics']['price']['value']


def test_options_include_real_universe_and_dynamic_periods(source):
    service, annual, _ = source
    annual['HMKB']['2023'] = HMKB_2024
    result = service.options(['HMKB'], 'NSBU', 'separate')
    assert '2023' in result['periods']
    assert 'BOND' not in [c['ticker'] for c in result['companies']]
    assert set(c['ticker'] for c in result['companies']) >= {'HMKB', 'SQBN', 'UZTL'}


def test_public_http_comparison_validates_and_has_v2_alias(source, authenticated_reader):
    import api
    client = TestClient(api.app)
    for path in ['/api/company-comparison', '/api/v2/company-comparison']:
        response = client.get(path, params={'tickers': 'HMKB,SQBN', 'period': '2025'})
        assert response.status_code == 200
        assert response.json()['companies'][0]['metrics']['net_profit']['value'] == HMKB_2025['net_income'] * 1000
    for params in [{'tickers': 'HMKB,SQBN,UZTL,HMKBP,BOND'}, {'tickers': '../secret'}, {'tickers': 'HMKB', 'period': '9999Q9'}, {'tickers': 'HMKB', 'scope': 'anything'}]:
        assert client.get('/api/company-comparison', params=params).status_code == 422
    assert client.get('/api/company-comparison', params={'tickers': 'UNKNOWN'}).status_code == 404


def test_excel_is_generated_from_server_values_with_sources(source, authenticated_reader):
    import api
    from io import BytesIO
    from openpyxl import load_workbook
    response = TestClient(api.app).get('/api/company-comparison/export.xlsx?tickers=HMKB&period=2025')
    assert response.status_code == 200
    book = load_workbook(BytesIO(response.content))
    assert set(book.sheetnames) == {'Comparison', 'Context', 'Sources'}
    rows = list(book['Comparison'].values)
    assert any(row[0] == 'net_profit' and row[1] == 1_704_969_118_000 for row in rows)
    assert any('https://openinfo.uz/' in str(value) for row in book['Sources'].values for value in row)


def test_published_ifrs_scope_keeps_its_own_units_sources_and_bank_fields(source, monkeypatch):
    service, _, _ = source
    import financial_ingestion.publication as publication
    payload = {'classification': {'standard': 'MSFO', 'scope': 'consolidated',
               'period_start': '2025-01-01', 'period_end': '2025-12-31', 'document_year': 2025},
               'normalized_uzs': {'net_income': '1704969118000', 'total_assets': '35911649727000',
               'total_equity': '6704709904000', 'total_liabilities': '29206939823000',
               'loans_to_customers': '20000000000000', 'customer_deposits': '17000000000000'},
               'source': {'pdf_url': 'https://openinfo.uz/ifrs-source.pdf', 'file_hash': 'a' * 64, 'published_at': '2026-05-15'}}
    monkeypatch.setattr(publication, 'snapshots', lambda t, scope=None: [{'id': 'published-2025', 'created_at': '2026-10-20', 'payload': payload}] if scope == 'consolidated' else [])
    col = service.compare(['HMKB'], '2025', 'IFRS', 'consolidated')['companies'][0]
    assert col['metrics']['net_profit']['value'] == 1704969118000
    assert col['source']['url'] == 'https://openinfo.uz/ifrs-source.pdf'
    assert col['source']['publication_date'] == '2026-05-15'
    assert col['metrics']['loan_book']['value'] == 20000000000000
    assert col['metrics']['customer_funds']['value'] == 17000000000000
    assert service.compare(['HMKB'], '2025', 'IFRS', 'separate')['companies'][0]['metrics']['net_profit']['value'] is None


def test_verified_bank_lines_only_supplement_the_same_period_and_scope(source, monkeypatch):
    service, _, _ = source
    from reporting import store
    report = {'status': 'available', 'period': '2026Q3', 'scope': 'separate', 'verified_facts': [
        {'metric_code': 'loan_portfolio', 'value': 30_908_613_408, 'unit': 'thousand UZS',
         'verification_status': 'verified', 'period': '2026Q3', 'consolidation_scope': 'separate',
         'accounting_standard': 'NSBU', 'source_url': 'https://openinfo.uz/ru/reports/to_pdf31438/'}]}
    monkeypatch.setattr(store, 'latest_publication', lambda *a: report)
    assert service.compare(['HMKB'], '2026Q3')['companies'][0]['metrics']['loan_book']['value'] == 30_908_613_408_000
    assert service.compare(['HMKB'], '2025')['companies'][0]['metrics']['loan_book']['value'] is None
    report['scope'] = 'consolidated'
    assert service.compare(['HMKB'], '2026Q3')['companies'][0]['metrics']['loan_book']['value'] is None


def test_nsbu_separate_filing_is_never_presented_as_a_consolidated_source(source):
    service, _, _ = source
    col = service.compare(['HMKB'], '2025', 'NSBU', 'consolidated')['companies'][0]
    assert col['source'] is None
    assert col['metrics']['net_profit']['source'] is None


def test_bank_period_comparison_uses_dated_cbu_publications_and_class_dividends(source, monkeypatch, tmp_path):
    from server.terminal import cbu
    import dividends
    service, _, _ = source
    monkeypatch.setenv('CBU_DATA_DB', str(tmp_path / 'cbu.db'))
    def publish(day, kind, **fields):
        link = 'https://cbu.uz/ru/statistics/bankstats/4784607/'
        cbu.save(kind, day, {'date': day, 'source_url': link, 'rows': [
            {'ticker': 'SQBN', **fields, 'date': day, 'source_url': link}]})
    publish('2026-10-01', 'structure', loans_bn=59319, deposits_bn=37651,
            company_deposits_bn=25068, household_deposits_bn=12583,
            company_loans_bn=48041, household_loans_bn=11278)
    publish('2026-10-01', 'npl', npl_pct=3.0)
    publish('2023-10-01', 'structure', loans_bn=40000)
    publish('2026-11-01', 'structure', loans_bn=99999)
    monkeypatch.setattr(dividends, 'read_snapshot', lambda t: [
        {'decision_date':'2026-09-20','ordinary_amount':0,'preferred_amount':5},
        {'decision_date':'2026-10-05','ordinary_amount':11,'preferred_amount':8}])
    columns = service.compare(['SQBN','HMKB','HMKBP'], '2026Q3')['companies']
    bank, common, pref = [c['metrics'] for c in columns]
    assert bank['cbu_deposits']['value'] == 37651e9
    assert bank['company_deposits']['value'] == 25068e9
    assert bank['household_loans']['value'] == 11278e9
    assert bank['npl']['value'] == 3
    assert bank['cbu_loans']['as_of'] == '2026-10-01'
    assert bank['loan_cagr']['value'] == pytest.approx(((59319/40000)**(1/3)-1)*100)
    assert common['cbu_deposits']['value'] is None
    assert common['average_equity']['value'] == (HMKB_2025['total_equity'] + HMKB_Q3['total_equity']) * 500
    assert common['dividend_dps']['value'] == 0
    assert pref['dividend_dps']['value'] == 5
    assert common['operating_expenses']['value'] == HMKB_Q3['operating_expenses']*1000
    assert common['bvps']['value'] == pytest.approx(HMKB_Q3['total_equity']*1000/1010000000)
    prior = service.compare(['SQBN'], '2024')['companies'][0]['metrics']
    assert prior['loan_cagr']['value'] is None and prior['dividend_dps']['value'] is None


def test_period_close_and_dividends_use_the_selected_periods_share_basis(source, monkeypatch):
    import corporate_actions
    import dividends
    from datetime import timedelta
    service, _, _ = source
    # Synthetic split between decisions, followed by a later split outside the comparison.
    actions = tuple(corporate_actions.ShareAction(stamp, ratio, 'split', 'fixture') for stamp,ratio in
                    [('2026-04-01', 2), ('2026-11-01', 3)])
    monkeypatch.setattr(corporate_actions, 'actions_for', lambda t: actions)
    monkeypatch.setattr(dividends, 'read_snapshot', lambda t: [
        {'decision_date':'2026-03-15', 'ordinary_amount':20}, {'decision_date':'2026-09-15', 'ordinary_amount':4}])
    def history(codes, days, as_of):
        assert as_of == date(2026, 9, 30)
        return {'UZHMKB': [{'trade_date':(as_of-timedelta(days=20-i)).strftime('%Y%m%d'),
                            'close_price':100+i, 'quantity':100} for i in range(21)]}
    monkeypatch.setattr(service.market_store, 'get_quote_history', history)
    cells = service.compare(['HMKB'], '2026Q3')['companies'][0]['metrics']
    assert cells['period_price']['value'] == 120
    assert cells['rsi14']['value'] == 100
    assert cells['sma20']['value'] == pytest.approx((120/110.5-1)*100)
    assert cells['dividend_dps']['value'] == pytest.approx(14)
    assert cells['dividend_yield']['value'] == pytest.approx(14/120*100)


def test_statutory_bank_detail_uses_filing_lines_and_period_end_share_disclosure(source, monkeypatch):
    import json
    from pathlib import Path
    from financial_columns import observations, share_disclosures
    service, _, _ = source
    matrix = json.loads((Path(__file__).parent / 'fixtures/financial_columns/hmkb_2025_matrix.json').read_text())
    rows = [r['cells']['2025'] for r in matrix['rows'] if r['metric_id'] in {'fee_income','credit_loss_expense'}]
    # A supplemental bank balance can name the earning assets explicitly.
    rows.append({**rows[0], 'source_form':'BANK_BS', 'metric_id':None, 'kind':'stock',
                 'raw_label':'Активы, приносящие процентный доход', 'value':'345', 'mapping_issue':None})
    monkeypatch.setattr(observations, 'nsbu', lambda docs: deepcopy(rows))
    monkeypatch.setattr(share_disclosures, 'read', lambda *args: {'ordinary_shares':'100000',
                                                                  'source_url':'https://openinfo.uz/disclosure'})
    cells = service.compare(['HMKB'], '2025')['companies'][0]['metrics']
    assert cells['fee_income']['value'] == 1170113393000
    assert cells['credit_loss_expense']['value'] == 591907626000
    assert cells['earning_assets']['value'] == 345000
    assert cells['shares']['value'] == 100000
    assert cells['shares']['as_of'] == '2025-12-31'


def test_bank_without_an_earning_assets_line_gets_the_form_line_estimate(source, monkeypatch):
    import json
    from pathlib import Path
    from financial_columns import observations, share_disclosures
    service, _, _ = source
    matrix = json.loads((Path(__file__).parent / 'fixtures/financial_columns/hmkb_2025_matrix.json').read_text())
    fee = next(r['cells']['2025'] for r in matrix['rows'] if r['metric_id'] == 'fee_income')
    lines = {'1': ('cash', '900'), '2': ('central_bank_balances', '1000'), '3': ('bank_balances', '500'),
             '7': ('loans_and_leases', '2000'), '7а': ('loans_gross', '2100'), '7в': ('loan_lease_allowance', '100')}
    rows = [fee] + [{**fee, 'source_form': 'BANK_BS', 'kind': 'stock', 'source_code': code, 'metric_id': metric,
                     'raw_label': metric, 'value': value, 'quality': 'valid', 'mapping_issue': None}
                    for code, (metric, value) in lines.items()]
    monkeypatch.setattr(observations, 'nsbu', lambda docs: deepcopy(rows))
    monkeypatch.setattr(share_disclosures, 'read', lambda *args: None)
    cell = service.compare(['HMKB'], '2025')['companies'][0]['metrics']['earning_assets']
    # Lines 2 + 3 + gross loans 7а (line 7 = 7а − 7в); cash is not interest-earning.
    assert cell['value'] == 3600000
    assert cell['status'] == 'derived' and '(оценка)' in cell['formula']


def test_industry_comparison_uses_exact_form_rows_and_security_history(source, monkeypatch):
    import json
    from datetime import timedelta
    from pathlib import Path
    from financial_columns import nsbu, source_store

    service, _, quarters = source
    fixture = Path(__file__).parent / 'fixtures/financial_columns/kscm_comparison_9m26.json'
    form = json.loads(fixture.read_text())
    doc = dict(template='industry', quality='valid', scope='separate', issuer_id='446',
               period_end='2026-09-30', source_version='19053', currency='UZS',
               unit_scale='1000', rows=nsbu.rows(form, template='industry'))
    monkeypatch.setattr(source_store, 'read', lambda issuer, **kw: [deepcopy(doc)]
                        if issuer == '446' and kw['period_end'] == doc['period_end'] else [])
    monkeypatch.setattr(service.filings, 'get_company_index', lambda t: {'org_id': '446'})
    monkeypatch.setattr(service.organization, 'filing_org_types', lambda ts: {})
    tickers = ['KSCM', 'UZTL', 'UZGF', 'UTGA', 'DORI', 'UQEQ', 'AGMK', 'LEASE', 'INSR']
    names = {'LEASE': 'Example Lizing', 'INSR': 'Example Insurance'}
    records = {t: dict(ticker=t, name=names.get(t, t), isin='UZ'+t,
                       sector='manufacturing' if t in names else 'other') for t in tickers}
    monkeypatch.setattr(service, 'get_securities_map', lambda: records)
    quarters['KSCM'] = {'2026Q3': dict(total_assets=780300544.9, total_equity=475423899.6,
                                        revenue=137152797, net_income=450859)}
    monkeypatch.setattr(service, 'market_rows', lambda securities: {
        'KSCM': {**records['KSCM'], 'last_price': 100, 'last_trade_date': date.today().isoformat(),
                 'shares_outstanding': 1_000_000_000}})
    options = {c['ticker']: c for c in service.options()['companies']}
    assert {t for t in tickers if options[t]['industry_comparison']} == set(tickers) - names.keys()

    def quotes(isins, days, as_of):
        assert isins == ['UZKSCM'] and as_of == date(2026, 9, 30)
        return {'UZKSCM': [dict(trade_date=(as_of-timedelta(days=20-i)).isoformat(),
                                close_price=100+i, quantity=10) for i in range(21)]}
    monkeypatch.setattr(service.market_store, 'get_quote_history', quotes)
    col, leasing, insurer = service.compare(['KSCM', 'LEASE', 'INSR'], '2026Q3')['companies']
    cells = col['metrics']
    expected = dict(long_term_investments=20025525.6, receivables=351537027.9, cash=624099.5,
                    share_capital=606296.4, retained_earnings=310618657.5, total_liabilities=304876645.4,
                    bank_borrowings_long=0, other_borrowings_long=0, bank_borrowings_short=0,
                    other_borrowings_short=38983124.8, cost_of_sales=126480865,
                    finance_income=14209482, interest_received=10104245,
                    finance_cost=5523966, interest_paid=2792732, profit_before_tax=450859)
    for key, thousands in expected.items():
        assert cells[key]['value'] == pytest.approx(thousands * 1000), key
        assert cells[key]['source']['url'] == form['source_url']
    # The filed operating profit has the opposite sign to its components.
    for key in ['gross_profit', 'period_expenses']:
        assert cells[key]['value'] is None
        assert cells[key]['reason'] == 'SOURCE_OPERATING_PROFIT_MISMATCH'
    assert cells['net_margin']['value'] == pytest.approx(450859 / 137152797 * 100)
    assert cells['current_ratio']['value'] == pytest.approx(514797382.6 / 304876645.4)
    assert cells['ps']['value'] == pytest.approx(100_000_000_000 / (137152797000 * 12 / 9))
    assert cells['ps']['estimate'] and 'annualized' in cells['ps']['formula']
    assert cells['rsi14']['value'] == 100 and cells['rsi14']['as_of'] == '2026-09-30'
    assert cells['sma200']['value'] is None
    # An approved catalog correction supersedes an earlier version of the same filing.
    quarters['KSCM']['2026Q3'].update(net_income=450860, _reviewed_correction_fields=['net_income'])
    corrected = service.compare(['KSCM'], '2026Q3')['companies'][0]['metrics']
    assert corrected['net_profit']['value'] == 450860000
    assert corrected['net_margin']['value'] == pytest.approx(450860 / 137152797 * 100)
    for excluded in [leasing, insurer]:
        assert not {'other_borrowings_short', 'current_ratio', 'ps', 'rsi14'} & excluded['metrics'].keys()


def test_industry_ifrs_uses_selected_scope_and_keeps_combined_borrowings_separate(source, monkeypatch):
    service, _, _ = source
    from financial_ingestion import publication
    link = 'https://openinfo.uz/industry-ifrs.pdf'
    def published(ticker, scope):
        if scope != 'consolidated':
            return []
        meta = dict(scope=scope, role='PRIMARY', period_start='2025-01-01', period_end='2025-12-31')
        source_row = dict(source_form='BS', metric_id='share_capital', raw_label='Share capital',
                          raw_value='702600', unit_scale='1000', currency='UZS', quality='valid',
                          period_end=meta['period_end'], period_start=meta['period_end'],
                          unit='UZS_thousand', kind='stock')
        return [dict(id='annual', org_id='1', payload=dict(classification=meta,
                     normalized_uzs={'total_assets': '1000000000', 'borrowings_short': '123000'},
                     source={'pdf_url': link}, source_rows=[source_row]))]
    monkeypatch.setattr(publication, 'snapshots', published)
    cells = service.compare(['UZTL'], '2025', 'IFRS', 'consolidated')['companies'][0]['metrics']
    assert cells['share_capital']['value'] == 702600000
    assert cells['share_capital']['source']['url'] == link
    assert cells['bank_borrowings_short']['value'] is None
    assert cells['other_borrowings_short']['value'] is None
    separate = service.compare(['UZTL'], '2025', 'IFRS', 'separate')['companies'][0]['metrics']
    assert separate['share_capital']['value'] is None
