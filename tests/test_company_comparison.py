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
    assert col['metrics']['debt_to_equity']['value'] == pytest.approx(29206939823 / 6704709904)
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
    # The filed operating profit has the opposite sign to its components, which add up without it.
    assert cells['gross_profit']['value'] == pytest.approx(10_671_932_000)
    assert cells['period_expenses']['value'] == pytest.approx(20_764_072_000)
    assert cells['net_margin']['value'] == pytest.approx(450859 / 137152797 * 100)
    assert cells['current_ratio']['value'] == pytest.approx(514797382.6 / 304876645.4)
    assert cells['ps']['value'] == pytest.approx(100_000_000_000 / (137152797000 * 12 / 9))
    assert cells['debt_to_equity']['value'] == pytest.approx(304876645.4 / 475423899.6)
    assert cells['eps']['value'] == pytest.approx(0.450859)
    assert cells['bvps']['value'] == pytest.approx(475.4238996)
    assert (cells['bvps']['unit'], cells['bvps']['source']['url']) == ('UZS/share', cells['pb']['source']['url'])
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
        assert 'bvps' in excluded['metrics']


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


# ── a bank balance filed in the form's left column (SQBN, BRBN 9M 2026) ─────
# The contact's screenshot: SQBN showed «—» for liabilities, loans, earning
# assets and investments although its filing (Openinfo report 1303) has them.

def record_bank(name, ticker, year, quarter, edit=None):
    import json
    from pathlib import Path
    from financial_columns import source_store
    book = json.loads((Path(__file__).parent / f'fixtures/openinfo/{name}.json').read_text(encoding='utf-8'))
    if edit:
        edit(book)
    return source_store.record_nsbu(ticker=ticker, issuer_id=ticker, year=year, quarter=quarter, template='bank',
                                    data={'ok': True, 'income': book, 'balance': book},
                                    urls={'excel_url': book['source_url'], 'published_at': book['captured_at']})


@pytest.fixture
def filed(source, monkeypatch, tmp_path):
    service, annual, quarters = source
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    records = service.get_securities_map()
    for ticker in ('BRBN', 'AGBA', 'OCBK'):
        records[ticker] = {'ticker': ticker, 'name': ticker, 'type': 'stock', 'isin': 'UZ' + ticker, 'sector': 'finance'}
    monkeypatch.setattr(service, 'get_securities_map', lambda: deepcopy(records))
    # The statement cache as it stands for these banks: totals, no detail lines.
    quarters['SQBN'] = {'2026Q3': dict(revenue=12_000_000_000, net_income=1_700_000_000, total_assets=104_272_548_442, total_equity=13_052_479_941)}
    quarters['BRBN'] = {'2026Q3': dict(revenue=4_000_000_000, net_income=100_000_000, total_assets=40_981_055_277, total_equity=5_541_146_264)}
    quarters['AGBA'] = {'2026Q3': dict(revenue=9_000_000_000, net_income=900_000_000, total_assets=126_508_899_705, total_equity=19_000_000_000)}
    quarters['OCBK'] = {'2026Q3': dict(revenue=1_000_000_000, net_income=100_000_000, total_assets=14_620_711_000, total_equity=1_300_000_000)}
    return service, annual, quarters


@pytest.mark.parametrize('ticker, liabilities, investments, loans', [
    ('SQBN', 91_220_068_501, 1_545_016_990, 56_606_599_872),
    ('BRBN', 35_439_909_013, None, None),
])
def test_a_balance_filed_in_the_left_column_reaches_the_comparison(filed, ticker, liabilities, investments, loans):
    service, _, _ = filed
    record_bank(f'{ticker.lower()}_2025_bank_form', ticker, 2025, 0)
    record_bank(f'{ticker.lower()}_2026q3_bank_form', ticker, 2026, 3)
    cells = service.compare([ticker], '2026Q3')['companies'][0]['metrics']
    assert cells['total_liabilities']['value'] == liabilities * 1000
    assert 'report_id' in cells['total_liabilities']['source']['url']
    assert cells['earning_assets']['value'] > 0 and cells['earning_assets']['status'] == 'derived'
    assert cells['investments_net']['value'] > 0
    assert cells['loan_book']['value'] > 0
    if investments:
        assert cells['investments_net']['value'] == investments * 1000
        assert cells['investments_net']['status'] == 'reported'
        assert cells['loan_book']['value'] == loans * 1000
        assert cells['loan_book']['source']['url'] == cells['total_liabilities']['source']['url']
        assert cells['earning_assets']['value'] == pytest.approx(88_523_900_000_000, rel=1e-5)


def test_a_left_column_nothing_dates_or_equal_to_the_year_end_stays_a_gap(filed):
    service, _, _ = filed
    keys = ('total_liabilities', 'earning_assets', 'investments_net', 'loan_book', 'debt_to_equity')
    record_bank('sqbn_2026q3_bank_form', 'SQBN', 2026, 3)
    alone = service.compare(['SQBN'], '2026Q3')['companies'][0]['metrics']
    assert [alone[key]['value'] for key in keys] == [None] * 5
    # The year-end amounts repeated in the left column are an opening balance.
    from financial_columns import source_store
    record_bank('sqbn_2025_bank_form', 'SQBN', 2025, 0)
    annual = source_store.read('SQBN', standard='NSBU', scope='separate', period_end='2025-12-31')[0]
    closing = {r['raw_label']: r['current']['raw_value'] for r in annual['rows'] if r['source_form'] == 'BANK_BS'}

    def opening(book):
        for sheet in book['sheets']:
            for row in sheet['source_rows']:
                if row['cells'][0] in closing:
                    row['cells'][1] = closing[row['cells'][0]]
        book['source_url'] += '&opening'
    record_bank('sqbn_2026q3_bank_form', 'SQBN', 2026, 3, opening)
    repeated = service.compare(['SQBN'], '2026Q3')['companies'][0]['metrics']
    assert [repeated[key]['value'] for key in keys] == [None] * 5


def test_figures_the_filing_contradicts_stay_blank_and_unfilled_net_lines_come_from_their_parts(filed):
    service, _, _ = filed
    # Octobank 9M 2026: liabilities + equity miss the assets by 7%.
    record_bank('ocbk_2025_bank_form', 'OCBK', 2025, 0)
    record_bank('ocbk_2026q3_bank_form', 'OCBK', 2026, 3)
    # Agrobank 9M 2026: 5в and 7г at nought beside filled 5а and 7а.
    record_bank('agba_2025_bank_form', 'AGBA', 2025, 0)
    record_bank('agba_2026q3_bank_form', 'AGBA', 2026, 3)
    octo, agro = (c['metrics'] for c in service.compare(['OCBK', 'AGBA'], '2026Q3')['companies'])
    for key in ('total_liabilities', 'debt_to_equity', 'loan_book'):
        assert octo[key]['value'] is None, key
    from financial_columns import observations, source_store
    rows = observations.nsbu(source_store.read('AGBA', standard='NSBU', scope='separate', period_end='2026-09-30'))
    line = {r['source_code']: r['value'] for r in rows if r['source_form'] == 'BANK_BS' and r['role'] == 'PRIMARY'}
    assert line['5в'] is None and line['7г'] is None
    expected = float(line['5а']) - abs(float(line['5б'] or 0))
    assert agro['investments_net']['value'] == pytest.approx(expected * 1000)
    assert agro['investments_net']['status'] == 'derived' and '5а' in agro['investments_net']['formula']
    loans = float(line['7а']) + float(line['7б'] or 0) - abs(float(line['7в']))
    assert agro['loan_book']['value'] == pytest.approx(loans * 1000)
    assert agro['loan_book']['status'] == 'derived' and '7а' in agro['loan_book']['formula']


def test_annual_and_fourth_quarter_selections_keep_their_own_filing(filed, monkeypatch):
    service, annual, quarters = filed
    urls = {}

    def fourth(book):
        book['source_url'] = book['source_url'].replace('annual', 'quarter') + '&q4'
        urls[4] = {'excel_url': book['source_url'], 'published_at': book['captured_at']}
    record_bank('sqbn_2024_bank_form', 'SQBN', 2024, 0)
    record_bank('sqbn_2025_bank_form', 'SQBN', 2025, 0, lambda book: urls.update(
        {0: {'excel_url': book['source_url'], 'published_at': book['captured_at']}}))
    record_bank('sqbn_2025_bank_form', 'SQBN', 2025, 4, fourth)
    assert urls[0]['excel_url'] != urls[4]['excel_url']
    annual['SQBN'] = {'2025': deepcopy(HMKB_2025)}
    quarters['SQBN']['2025Q4'] = deepcopy(HMKB_2025)
    monkeypatch.setattr(service.filings, 'get_report_urls', lambda t, form, year, quarter: urls.get(quarter))
    for period, quarter in (('2025', 0), ('2025Q4', 4)):
        cell = service.compare(['SQBN'], period)['companies'][0]['metrics']['total_liabilities']
        assert cell['value'] and cell['source']['url'] == urls[quarter]['excel_url'], period


# ── EPS and D/E ─────────────────────────────────────────────────────────────

def test_eps_and_debt_to_equity_for_banks_on_every_share_class(filed, monkeypatch):
    service, _, _ = filed
    left, right = (c['metrics'] for c in service.compare(['HMKB', 'HMKBP'], '2026Q3')['companies'])
    assert left['eps']['value'] == pytest.approx(1_480_422_343_000 / 1_010_000_000)
    assert left['eps']['value'] == right['eps']['value']
    assert left['eps']['unit'] == 'UZS/share' and left['eps']['period'] == '2026Q3' and left['eps']['formula']
    assert left['debt_to_equity']['value'] == pytest.approx(36_204_146_303 / 8_185_132_247)
    record_bank('sqbn_2025_bank_form', 'SQBN', 2025, 0)
    record_bank('sqbn_2026q3_bank_form', 'SQBN', 2026, 3)
    sqb = service.compare(['SQBN'], '2026Q3')['companies'][0]['metrics']
    assert sqb['debt_to_equity']['value'] == pytest.approx(91_220_068_501 / 13_052_479_941)
    assert sqb['eps']['value'] is None   # no class of it is in the registry here
    rows = service.market_rows({})
    monkeypatch.setattr(service, 'market_rows', lambda securities: {**rows, 'HMKBP': {**rows['HMKBP'], 'shares_outstanding': None}})
    assert service.compare(['HMKB'], '2026Q3')['companies'][0]['metrics']['eps']['value'] is None


def test_a_loss_gives_a_negative_eps_and_negative_equity_no_debt_to_equity(source):
    service, _, quarters = source
    quarters['HMKB']['2026Q3'] = {**HMKB_Q3, 'net_income': -101_000, 'total_equity': -1_000_000, 'total_liabilities': 45_389_278_550}
    cells = service.compare(['HMKB'], '2026Q3')['companies'][0]['metrics']
    assert cells['eps']['value'] == pytest.approx(-0.1)
    assert cells['debt_to_equity']['value'] is None
    # Liabilities that do not add up with the shown assets and equity give no ratio.
    quarters['HMKB']['2026Q3'] = {**HMKB_Q3, 'total_liabilities': 26_204_146_303}
    assert service.compare(['HMKB'], '2026Q3')['companies'][0]['metrics']['debt_to_equity']['value'] is None


def test_exports_carry_eps_and_debt_to_equity(source, authenticated_reader):
    import api
    from io import BytesIO
    from openpyxl import load_workbook
    response = TestClient(api.app).get('/api/company-comparison/export.xlsx?tickers=HMKB&period=2026Q3')
    rows = {row[0]: row[1] for row in load_workbook(BytesIO(response.content))['Comparison'].values}
    assert rows['eps'] == pytest.approx(1_480_422_343_000 / 1_010_000_000)
    assert rows['debt_to_equity'] == pytest.approx(36_204_146_303 / 8_185_132_247)


def test_new_rows_raise_no_alert_on_saved_comparisons():
    from server.comparison import updates
    assert not {'eps', 'debt_to_equity', 'total_liabilities'} & set(updates.TRACKED)


def test_a_year_before_the_issuer_pages_grid_reads_its_own_balance():
    # HMKB's comparison goes back to 2016; the issuer page's grid starts in 2020.
    from server.comparison import banks
    end = date(2018, 12, 31)
    rows = [{'source_form': 'BANK_BS', 'role': 'PRIMARY', 'period_end': end.isoformat(), 'quality': 'valid',
             'source_code': code, 'value': value, 'source_url': 'https://openinfo.uz/2018'}
            for code, value in {'14': '1000', '25': '800', '30': '200', '7а': '600', '7в': '50', '5а': '90', '5б': '-10'}.items()]
    assert banks.filing_balance('HMKB', end, rows) == (550_000, 80_000, 'https://openinfo.uz/2018')


def test_a_class_without_a_record_of_its_own_reads_its_issuers(source):
    """BECMP: the record is kept under BECM only, and the comparison lost P/E."""
    service, _, _ = source
    base = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}
    records = {'HMKB': {'end': '2026-09-30', 'base': base, 'metrics': {'roe': {'value': 26.63, 'status': 'ok', 'marks': []}}}}
    item = {'pe': {'value': 7.52, 'mark': 'ok', 'marks': [], 'period': base}}
    cells = service.compare(['HMKBP'], '2026Q3', own=(records, {'HMKBP': item}))['companies'][0]['metrics']
    assert (cells['roe']['value'], cells['pe']['value']) == (26.63, 7.52)


def test_the_column_says_why_debt_to_equity_is_gone_where_the_filings_differ(source):
    """UTYK, YRFS 2024: D/E is worked out after the lines are refused, and said «Нет данных»."""
    service, _, _ = source
    day, lines = '2026-09-30', ['total_assets', 'total_liabilities']
    record = {'end': day, 'base': None, 'metrics': {}, 'refused_lines': {day: lines}, 'disputed': {day: lines}}
    cells = service.compare(['HMKB'], '2026Q3', own=({'HMKB': record}, {}))['companies'][0]['metrics']
    assert [(cells[k]['value'], cells[k]['mark'], cells[k]['refuted']) for k in ('total_liabilities', 'debt_to_equity')] == [(None, 'report_error', 'filings')] * 2
    sound = service.compare(['HMKB'], '2026Q3', own=({'HMKB': {**record, 'refused_lines': {}, 'disputed': {}}}, {}))['companies'][0]['metrics']
    assert sound['debt_to_equity']['value'] == pytest.approx(36_204_146_303 / 8_185_132_247) and 'refuted' not in sound['debt_to_equity']
