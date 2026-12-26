"""Current-period ratios: HMKB's reported 9M 2026 case and basis guards."""
import csv
import io
import json
from copy import deepcopy
from decimal import Decimal
from pathlib import Path

import pytest
from catalogue import switches
from financial_columns import ratios


@pytest.fixture(autouse=True)
def old_calculation(monkeypatch):
    """The scaled columns the owner's switch still brings back; the unified
    ones are in test_no_part_year_scaling.py."""
    monkeypatch.setattr(switches, 'unified', lambda: False)


@pytest.fixture
def abkz_rows():
    from financial_columns.observations import nsbu
    filings = Path('tests/fixtures/financial_columns/abkz_roce.json')
    return nsbu(json.loads(filings.read_text(encoding='utf-8')))


@pytest.mark.parametrize(('end', 'basis', 'expected'), [
    ('2026-09-30', 'ytd', '9.19'),
    ('2025-12-31', 'annual', '14.43'),
    ('2026-09-30', 'ttm', '11.36'),
    ('2025-12-31', 'ttm', '14.43'),
])
def test_abkz_roce_uses_reported_operating_profit_and_mean_capital(abkz_rows, end, basis, expected):
    result = ratios.calculate(abkz_rows, ticker='ABKZ', template='industry', end=end, basis=basis)
    cell = next(r for r in result if r['metric_id'] == 'roce')
    assert cell['value'] is not None
    assert Decimal(cell['value']).quantize(Decimal('.01')) == Decimal(expected)
    assert cell['annualized'] is False and cell['unit'] == 'percent'
    assert cell['basis'] == basis and cell['balance_basis'] == 'average_opening_closing'
    assert len(cell['components']) == 3
    assert all(part['source_url'] for cap in cell['components'][1:] for part in cap['components'])
    roic = next(r for r in result if r['metric_id'] == 'roic')
    assert roic['value'] is None and roic['reason'] == 'NOPAT_OR_INVESTED_CAPITAL_POLICY_MISSING'


@pytest.mark.parametrize(('opening_assets', 'operating_profit', 'template', 'value', 'reason'), [
    ('31454274', '100', 'industry', None, 'NON_POSITIVE_CAPITAL_EMPLOYED'),
    ('1', '100', 'industry', None, 'NON_POSITIVE_CAPITAL_EMPLOYED'),
    ('122461662', '-8607795', 'industry', '-9.19', None),
    ('122461662', '0', 'industry', '0.00', None),
    ('122461662', '100', 'bank', None, 'SECTOR_OR_ACCOUNTING_MODEL_NOT_APPLICABLE'),
    ('122461662', '100', 'insurance', None, 'SECTOR_OR_ACCOUNTING_MODEL_NOT_APPLICABLE'),
])
def test_roce_requires_applicable_sector_and_two_positive_capital_balances(
        abkz_rows, opening_assets, operating_profit, template, value, reason):
    for row in abkz_rows:
        if row['metric_id'] == 'total_assets' and row['period_end'] == '2025-12-31':
            row['value'] = opening_assets
        if row['metric_id'] == 'operating_income' and row['period_end'] == '2026-09-30':
            row['value'] = operating_profit
    result = ratios.calculate(abkz_rows, ticker='ABKZ', template=template, end='2026-09-30', basis='ytd')
    cell = next(r for r in result if r['metric_id'] == 'roce')
    assert cell['reason'] == reason
    assert (None if cell['value'] is None else str(Decimal(cell['value']).quantize(Decimal('.01')))) == value


def test_abkz_filing_ratios_and_csv_include_both_ytd_and_trailing_year(abkz_rows, monkeypatch, tmp_path):
    from financial_columns import service, exports
    from catalogue.storage import get_catalog_conn
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    conn = get_catalog_conn()
    with conn:
        conn.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('ABKZ','ABKZ','78')")
    conn.close()
    monkeypatch.setattr(service.source_store, 'read', lambda *args, **kw: [])
    monkeypatch.setattr(service.observations, 'nsbu', lambda docs: deepcopy(abkz_rows))
    payload = service.load('ABKZ', view='template', include_sources=False)
    row = next(r for r in payload['ratios'] if r['metric_id'] == 'roce')
    full = list(exports.records(payload))
    for key, expected in [('2025', '14.43'), ('2026-09-30', '9.19'), ('ttm:2026-09-30', '11.36')]:
        cell = row['cells'][key]
        assert Decimal(cell['value']).quantize(Decimal('.01')) == Decimal(expected)
        exported = next(r for r in full if r['metric_id'] == 'roce' and r['basis'] == cell['basis']
                        and r['period_end'] == cell['period_end'])
        assert exported['value'] == cell['value'] and exported['formula'] == cell['formula']


def test_kscm_roce_uses_the_filed_operating_line_and_discloses_reconciliation():
    from financial_columns import capital_returns, observations
    path = Path('tests/fixtures/financial_columns/kscm_roce.json')
    rows = observations.nsbu([json.loads(path.read_text(encoding='utf-8'))])
    observations.check(rows)
    end = '2026-09-30'
    reported = next(r for r in rows if r['metric_id'] == 'operating_income' and r['period_end'] == end)
    assert reported['reason'] == 'SOURCE_OPERATING_PROFIT_MISMATCH'
    cell = capital_returns.roce(rows, template='industry', end=end, basis='ytd')
    assert cell['quality'] == 'warn'
    assert Decimal(cell['value']).quantize(Decimal('.01')) == Decimal('1.73')
    assert cell['components'][0]['reconciliation_issues'] == reported['reconciliation_issues']
    assert reported['quality'] == 'blocked'
    reported.update(quality='blocked', reason='UNDER_REVIEW')
    assert capital_returns.roce(rows, template='industry', end=end, basis='ytd')['value'] is None


def test_filing_screener_can_show_roce_from_the_filing_without_an_analysis_card(monkeypatch):
    from server.terminal import service
    from financial_columns import source_store
    import issuer_financials
    docs = json.loads(Path('tests/fixtures/financial_columns/abkz_roce.json').read_text(encoding='utf8'))
    company = {'ticker': 'ABKZ', 'tickers': ['ABKZ'], 'name': 'ABKZ', 'org_id': '78'}
    monkeypatch.setattr(service, 'universe', lambda *, all_filings: [company] if all_filings else [])
    monkeypatch.setattr(source_store, 'read', lambda issuer_id, **kw: [docs[-1]] if kw['scope'] == 'separate' else [])
    monkeypatch.setattr('financial_columns.service.organization_kind', lambda *a, **kw: 'industry')
    monkeypatch.setattr('data_quality.held_public_periods', lambda *args: set())
    def unavailable(identifier):
        raise LookupError('analysis card unavailable')
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', unavailable)
    row = service.filing_metrics('separate', None, 'ABKZ', 0, 1)['rows'][0]
    assert row['period'] == '2026Q3' and row['metrics']['roce']['value'] == pytest.approx(9.19, abs=.005)
    group = service.filing_metrics('consolidated', '2026Q3', 'ABKZ', 0, 1)['rows'][0]
    assert group['metrics']['roce']['value'] is None


def test_filing_screener_preserves_published_eps_from_a_different_reporting_basis(monkeypatch):
    from server.terminal import service
    import issuer_financials
    import sector_report_service
    from financial_columns import service as columns

    filing = {'standard': 'ifrs', 'scope': 'consolidated', 'period': '2025', 'value': 14.22,
              'unit': 'UZS_per_share', 'page': 48,
              'source_url': 'https://openinfo.uz/media/msfo/ba173c49-969f-48b2-8657-64d386332c52.pdf'}
    market = {'market_cap':14903392769460, 'excluded_classes':[], 'first_quote_date':'2026-11-20',
              'last_quote_date':'2026-11-20'}
    monkeypatch.setattr(service, 'market_context', lambda: {'HMKB':market})
    monkeypatch.setattr(service, 'universe', lambda **kw: [{'ticker': 'HMKB', 'org_id': '8'}])
    monkeypatch.setattr(columns, 'filing_roce', lambda *args: ('2026Q3', {'value': None}))
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda ticker: {'id': '8', 'ticker': ticker})
    monkeypatch.setattr(sector_report_service, 'sector_report', lambda *args, **kw: {})
    monkeypatch.setattr(sector_report_service, 'public_report', lambda report: {
        'standard': 'nsbu', 'scope': 'separate', 'period': '2026Q3', 'status': 'available',
        'financial_as_of':'2026-09-30', 'sources':[{'publication_date':'2026-10-19'}],
        'verified_facts':[{'metric_code':'total_equity', 'verification_status':'verified', 'period':'2026Q3',
                           'unit_normalized':'thousand UZS','value':8185132247}],
        'ratios': [{'metric_code': 'eps_basic', 'value': None, 'other_filing': filing}]})
    row = service.filing_metrics('separate', None, 'HMKB', 0, 1)['rows'][0]
    assert row['metrics']['eps_basic']['value'] is None
    assert row['metrics']['eps_basic']['other_filing'] == filing
    assert row['metrics']['issuer_price_to_book']['value'] == pytest.approx(14903392769460 / 8185132247000)
    assert row['metrics']['issuer_price_to_book']['market_as_of'] == '2026-11-20'
    for period, override in [('2026Q3', {}), (None, {'excluded_classes':['HMKBP']}),
                             (None, {'first_quote_date':'2026-09-29'})]:
        market.update(override)
        incomplete = service.filing_metrics('separate', period, 'HMKB', 0, 1)['rows'][0]
        assert incomplete['metrics'].get('issuer_price_to_book', {}).get('value') is None
        market.update(excluded_classes=[], first_quote_date='2026-11-20')


def test_agmkp_latest_filed_annual_stays_visible_beyond_newer_comparative_balances():
    from financial_columns.matrix import build
    def row(end, kind, role='PRIMARY'):
        return {'metric_id': 'operating_income' if kind == 'flow' else 'total_assets', 'period_end': end,
                'period_start': end[:4] + '-01-01' if kind == 'flow' else end, 'kind': kind,
                'raw_label': kind, 'source_form': 'F2' if kind == 'flow' else 'F1', 'role': role,
                'quality': 'valid', 'value': '1'}
    rows = [row('2023-12-31', 'flow'), row('2024-12-31', 'stock', 'COMPARATIVE'),
            row('2025-12-31', 'stock', 'COMPARATIVE'), row('2026-09-30','flow')]
    table = build(rows, mode='annual', recent=True, recent_ttm=True)
    assert [c['key'] for c in table['columns']] == ['2023','2026-09-30','ttm:2026-09-30']


def test_tgmq_missing_comparable_filing_takes_precedence_for_ttm():
    from financial_columns.capital_returns import LINES, roce
    # OpenInfo quarterly filing 19198 for issuer 737.
    current = []
    for metric, value in [('total_assets', '159716360'), ('current_liabilities', '186769961'),
                          ('operating_income', '-12510376')]:
        form, code = LINES[metric]
        current.append({'metric_id': metric, 'value': value, 'raw_label': metric, 'quality': 'valid',
                        'source_form': form, 'source_code': code, 'unit': 'UZS_thousand', 'standard': 'NSBU',
                        'kind': 'flow' if form == 'F2' else 'stock', 'period_end': '2026-09-30',
                        'period_start': '2026-01-01' if form == 'F2' else '2026-09-30'})
    cell = roce(current, template='industry', end='2026-09-30', basis='ttm')
    assert cell['value'] is None and cell['reason'] == 'ROCE_INPUTS_MISSING'


def test_acmt_latest_ratio_period_uses_filed_date_even_before_cells_are_imported(monkeypatch, tmp_path):
    from catalogue import filings
    from catalogue.storage import get_catalog_conn
    from financial_columns import service
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    conn = get_catalog_conn()
    with conn:
        conn.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('ACMT1B2','AGAT CREDIT mikromoliya','1058')")
    conn.close()
    quarterly = {'report_form':'NSBU', 'year':2026, 'quarter':3, 'period_type':'quarter',
                 'excel_url':'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=microfinance&report_id=66&lang=ru'}
    monkeypatch.setattr(filings, 'get_company_reports', lambda ticker: [quarterly])
    monkeypatch.setattr(service.source_store, 'read', lambda *args, **kw: [])
    company = {'ticker':'ACMT1B2', 'name':'AGAT CREDIT mikromoliya', 'org_id':'1058'}
    period, item = service.filing_roce(company, None, 'separate')
    assert period == '2026Q3' and item['reason_code'] == 'SECTOR_OR_ACCOUNTING_MODEL_NOT_APPLICABLE'
    table = service.load(company['ticker'], view='template', include_sources=False)
    roce = next(r for r in table['ratios'] if r['metric_id'] == 'roce')['cells']['2026-09-30']
    assert roce['value'] is None and roce['reason'] == item['reason_code']
    assert service.filing_roce(company, None, 'consolidated')[0] is None


@pytest.fixture
def hmkb_rows():
    # Captured source cells include the exact filing, row and original amount.
    payload=json.loads(Path('e2e/fixtures/hmkb-recent-reports.json').read_text())
    return [{'standard':payload['standard'],'scope':payload['scope'],
             'issuer_id':payload['issuer_id'],'unit':row.get('unit',payload['unit']),**cell}
            for row in payload['rows'] for cell in row['cells'].values()]


def calculate(rows, end='2026-09-30', basis='ytd', template='bank'):
    return {r['metric_id']:r for r in ratios.calculate(
        rows,ticker='HMKB',template=template,end=end,basis=basis)}


def test_hmkb_9m_current_ratios_use_year_opening_balances_and_reported_ytd(hmkb_rows):
    original=deepcopy(hmkb_rows)
    result=calculate(hmkb_rows)
    for metric,expected in {'roe':26.5133295211,'roa':4.9162481672,
                            'cir':1819867178/4249412165*100}.items():
        cell=result[metric]
        assert cell['quality']=='valid'
        assert float(cell['value'])==pytest.approx(expected)
        assert cell['period_start']=='2026-01-01'
        assert cell['period_end']=='2026-09-30'
        assert cell['basis']=='ytd'
        assert cell['annualized']==(metric!='cir')
        assert ('× 12 / 9' in cell['formula'])==(metric!='cir')
    assert [p['period_end'] for p in result['roe']['components']]==[
        '2026-09-30','2025-12-31','2026-09-30']
    assert result['roe']['components'][0]['raw_value']==1480422343
    assert 'report_id=1306' in result['roe']['components'][0]['source_url']
    # A published loan-loss charge is not a verified loan-only cost of risk.
    # NIM's base is the form-line earning-assets estimate at BOTH dates, never
    # total assets: lines 2 + 3 + gross loans (7а + 7б, tied to line 7 by 7в).
    nim=result['nim']
    opening=1254745710+2341731656+23274799997+690321249
    closing=1288812892+2259057543+30361825389+1056352067
    assert float(nim['value'])==pytest.approx(2323944970/((opening+closing)/2)*100*12/9)
    assert nim['quality']=='valid' and 'earning_assets_estimate' in nim['formula']
    assert [c['metric_id'] for c in nim['components'][1:]]==['earning_assets_estimate']*2
    assert all('(оценка)' in c['formula'] for c in nim['components'][1:])
    assert result['cost_of_risk']['value'] is None
    assert result['cost_of_risk']['reason']=='INPUTS_MISSING'
    assert hmkb_rows==original


def test_rv_uses_verified_earning_assets_and_loan_only_costs(hmkb_rows, monkeypatch):
    from server.terminal import bank_ratios

    # Model a filing with the additional lines the real HMKB fixture lacks.
    for metric, kind, when, value in [
        ('earning_assets', 'stock', '2025-12-31', 28_000_000_000),
        ('earning_assets', 'stock', '2026-09-30', 33_000_000_000),
        ('loan_credit_loss_cost', 'flow', '2026-09-30', 150_000_000),
    ]:
        anchor = next(row for row in hmkb_rows if row['metric_id'] == 'total_equity' and row['period_end'] == when)
        hmkb_rows.append({**anchor, 'kind': kind, 'metric_id': metric, 'value': str(value),
                          'period_start': when if kind == 'stock' else '2026-01-01'})
    monkeypatch.setattr('financial_columns.source_store.read', lambda *args, **kwargs: [])
    monkeypatch.setattr('financial_columns.observations.nsbu', lambda docs: deepcopy(hmkb_rows))
    row = {'standard': 'NSBU', 'scope': 'separate', 'nim': None, 'cost_of_risk': None}
    bank_ratios.enrich_interim({'ticker': 'HMKB'}, row, [], set(), '2026-09-30')
    assert row['nim'] == pytest.approx(2_323_944_970 / 30_500_000_000 * 100 * 12 / 9)
    assert row['cost_of_risk'] == pytest.approx(150_000_000 / ((23_274_799_997 + 30_361_825_389) / 2) * 100 * 12 / 9)
    # CIR reaches the screener under the report card's code, for its peer median.
    assert row['cost_to_income'] == pytest.approx(1819867178 / 4249412165 * 100)
    assert 'cir' not in row
    row.update(nim=None, cost_of_risk=None, cost_to_income=None)
    bank_ratios.enrich_interim({'ticker': 'HMKB'}, row, [], {'2025'}, '2026-09-30')
    assert row['nim'] is None and row['cost_of_risk'] is None and row['cost_to_income'] is None


@pytest.mark.parametrize('end,months',[('2026-03-31',3),('2026-06-30',6),('2026-09-30',9)])
def test_ytd_rate_annualization_depends_on_elapsed_months_only(hmkb_rows,end,months):
    # Synthetic period variants isolate the annualization policy.
    for row in hmkb_rows:
        if row['period_end']=='2026-09-30':
            row['period_end']=end
            if row['kind']=='stock':row['period_start']=end
    result=calculate(hmkb_rows,end=end)
    assert float(result['roe']['value'])==pytest.approx(
        1480422343/((6704709904+8185132247)/2)*100*12/months)
    assert f'× 12 / {months}' in result['roe']['formula']
    assert float(result['cir']['value'])==pytest.approx(1819867178/4249412165*100)
    assert not result['cir']['annualized']
    debt=result['liabilities_to_assets']
    assert float(debt['value'])==pytest.approx(36204146303/44389278550)
    assert not debt['annualized']
    assert debt['period_start']==end


@pytest.mark.parametrize('problem',['missing_opening','incompatible_scope','blocked_profit'])
def test_ytd_does_not_bypass_required_inputs_or_quality(hmkb_rows,problem):
    if problem=='missing_opening':
        hmkb_rows=[r for r in hmkb_rows if not (
            r['metric_id']=='total_equity' and r['period_end']=='2025-12-31')]
    else:
        profit=next(r for r in hmkb_rows if r['metric_id']=='net_income' and r['period_end']=='2026-09-30')
        profit.update({'scope':'consolidated'} if problem=='incompatible_scope' else {'quality':'blocked'})
    cell=calculate(hmkb_rows)['roe']
    assert cell['value'] is None
    assert cell['quality']==('missing' if problem=='missing_opening' else 'blocked')


def test_asof_stays_stock_only_and_quarter_cir_is_not_annualized(hmkb_rows):
    assert calculate(hmkb_rows,basis='as_of')['roe']['quality']=='not_applicable'
    # Explicit standalone flows, distinct from the captured YTD statements.
    for row in hmkb_rows:
        if row['period_end']=='2026-09-30' and row['kind']=='flow':
            row['period_start']='2026-07-01'
    cir=calculate(hmkb_rows,basis='quarter')['cir']
    assert float(cir['value'])==pytest.approx(1819867178/4249412165*100)
    assert cir['annualized'] is False


@pytest.mark.parametrize('freq',['annual','interim'])
def test_current_hmkb_ratios_reach_api_and_exports(hmkb_rows,monkeypatch,tmp_path,freq):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from server.company.financial_routes import router
    from catalogue.storage import get_catalog_conn
    from financial_columns import service
    monkeypatch.setenv('CATALOG_DB_PATH',str(tmp_path/'catalog.db'))
    c=get_catalog_conn()
    with c:
        c.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('HMKB','Hamkorbank','8')")
    c.close()
    monkeypatch.setattr(service.source_store,'read',lambda *a,**kw:[])
    monkeypatch.setattr(service.observations,'nsbu',lambda docs:deepcopy(hmkb_rows))
    app=FastAPI()
    app.include_router(router)
    query=f'view=template&freq={freq}'
    with TestClient(app) as client:
        response=client.get(f'/api/company/HMKB/financials/columns?{query}')
        exported=client.get(f'/api/company/HMKB/financials/columns.csv?{query}')
    assert response.status_code==exported.status_code==200
    assert 'no-store' in exported.headers.get('cache-control', '')
    payload=response.json()
    roe=next(r for r in payload['ratios'] if r['metric_id']=='roe')['cells']['2026-09-30']
    assert Decimal(roe['value']).quantize(Decimal('.01'))==Decimal('26.51')
    records=list(csv.DictReader(io.StringIO(exported.content.decode('utf-8-sig'))))
    exported_roe=next(r for r in records if r['metric_id']=='roe' and r['period_end']=='2026-09-30')
    assert exported_roe['value']==roe['value']
    assert exported_roe['period_start']=='2026-01-01'
    assert '× 12 / 9' in exported_roe['formula']


# EBIT is Form 2 line 100 (KSCM: Openinfo report 19053, where 240 + 180 gives
# 3 243 591). The TGMQ, UZGFP and BECM captures hold only lines 240 and 180,
# so they must not produce an EBIT from pretax + interest.
@pytest.mark.parametrize(('ticker', 'expected'), [('KSCM', 8234657), ('TGMQ', None),
                                                ('UZGFP', None), ('BECM', None),
                                                ('UZIR', 365426685)])
def test_catalog_ebit_uses_verified_income_lines_when_only_balance_is_blocked(monkeypatch, ticker, expected):
    from catalogue import filings
    from financial_columns import service as columns
    from server.terminal import service
    import sector_report_service
    import issuer_financials

    doc = json.loads(Path('tests/fixtures/financial_columns/filing_ebit.json').read_text())[ticker]
    period = doc['period_end'][:4] + 'Q3'
    company = {'ticker': ticker, 'org_id': doc['issuer_id']}
    report = {'period': period, 'financial_as_of': doc['period_end'], 'standard': 'nsbu', 'scope': 'separate',
              'status': 'quality_blocked', 'sources': [{'publication_date': doc['published_at']}], 'ratios': [],
              'data_quality': [{'severity': 'blocking', 'code': 'CAPITAL_COMPONENTS_MISMATCH'}]}
    if ticker == 'UZIR':
        report['data_quality'].append({'severity': 'blocking', 'code': 'BALANCE_IDENTITY_FAILED'})
    urls = {'excel_url': doc['rows'][0]['source_url'], 'published_at': doc['published_at']}
    monkeypatch.setattr(service, 'universe', lambda **kw: [company])
    monkeypatch.setattr(columns, 'organization_kind', lambda *a, **kw: 'industry')
    monkeypatch.setattr(columns.source_store, 'read', lambda *a, **kw: [doc])
    monkeypatch.setattr(filings, 'get_report_urls', lambda *a: urls)
    held = set()
    monkeypatch.setattr('data_quality.held_public_periods', lambda *a: held)
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda ticker: company)
    monkeypatch.setattr(sector_report_service, 'sector_report', lambda *a, **kw: report)
    monkeypatch.setattr(sector_report_service, 'public_report', lambda r: r)

    def metric():
        return service.filing_metrics('separate', period, ticker, 0, 1)['rows'][0]['metrics'].get('ebit', {})

    assert metric().get('value') == expected
    if expected is None:
        return
    assert metric()['unit'] == 'UZS_thousand'
    held.add(period)
    assert metric().get('value') is None
    held.clear()
    report['data_quality'].append({'severity': 'blocking', 'code': 'SOURCE_MAPPING_FAILED'})
    assert metric().get('value') is None
    report['data_quality'].pop()
    if ticker == 'UZIR':
        income = next(r for r in doc['rows'] if r['source_code'] == '110')['current']
        income['value'] = '49534890'
        assert metric().get('value') is None
        income['value'] = '49534889'
    urls['excel_url'] += '&revision=different'
    assert metric().get('value') is None


def test_catalog_shows_uznf_first_audited_eps_with_its_actual_period(monkeypatch):
    from server.terminal import service
    from financial_columns import service as columns
    import issuer_financials
    import sector_report_service

    company = {'ticker': 'UZNF', 'org_id': '1059'}
    url = 'https://openinfo.uz/media/int_report/c0227ba5-b817-4d90-a3b1-2b1f9a9da524.pdf'
    report = {'period': '2025', 'financial_as_of': '2025-12-31', 'standard': 'ifrs', 'scope': 'separate',
              'status': 'available', 'issuer': {'ticker': 'UZNF', 'id': '1059', 'organization_type': 'investment_fund_ifrs_annual'},
              'instrument': {'instrument_type': 'ordinary_share', 'valuation_as_of': '2026-11-23'},
              'sources': [{'url': url, 'publication_date': '2026-03-30'}],
              'verified_facts': [{'metric_code': 'net_income', 'period': '2025', 'unit_normalized': 'thousand UZS',
                                  'verification_status': 'verified', 'value': 1403150000}]}
    monkeypatch.setattr(service, 'universe', lambda **kw: [company])
    monkeypatch.setattr(columns, 'filing_roce', lambda *a: ('2025', {'value': None}))
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda t: company)
    monkeypatch.setattr(sector_report_service, 'sector_report', lambda *a, **kw: report)
    monkeypatch.setattr(sector_report_service, 'public_report', lambda r: r)
    def eps():
        return service.filing_metrics('separate', '2025', 'UZNF', 0, 1)['rows'][0]['metrics'].get('eps_basic', {})
    filing = eps().get('other_filing') or {}
    assert filing.get('value') == 0.1021
    assert (filing['period_start'], filing['period_end'], filing['page']) == ('2024-12-24', '2025-12-31', 61)
    report['verified_facts'][0]['value'] /= 1000
    assert not eps().get('other_filing')


def test_eqqu_filing_screener_uses_equity_published_before_the_last_trade(monkeypatch):
    from server.terminal import service
    from financial_columns import service as columns
    import sector_report_service
    import issuer_financials

    company = {'ticker': 'EQQU', 'org_id': '553'}
    issuer = {'ticker': 'EQQU', 'id': '553'}
    quote = {'first_quote_date': '2026-10-06', 'last_quote_date': '2026-10-06',
             'excluded_classes': [], 'market_cap': 50986761000}
    def card(period, end, publication, equity):
        return {'issuer': issuer, 'scope': 'separate', 'standard': 'nsbu', 'period': period,
                'financial_as_of': end, 'status': 'available', 'ratios': [],
                'sources': [{'publication_date': publication}],
                'verified_facts': [{'metric_code':'total_equity', 'unit_normalized':'thousand UZS',
                                    'period':period, 'verification_status':'verified', 'value':equity}]}
    # Openinfo JSC filings 19107 and 18664. The October 6 close predates the Q3 publication.
    reports = {'2026Q3': card('2026Q3','2026-09-30','2026-10-28',135688717),
               '2026Q2': card('2026Q2','2026-06-30','2026-07-28',130483065)}
    index = [{'report_form':'NSBU','year':2026,'quarter':q,'published_at':r['sources'][0]['publication_date'],
              'excel_url':'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_id='+str(i)}
             for q, r, i in [(3,reports['2026Q3'],19107),(2,reports['2026Q2'],18664)]]
    monkeypatch.setattr(service.filings, 'get_company_reports', lambda t: index)
    monkeypatch.setattr(service, 'market_context', lambda: {'EQQU': quote})
    monkeypatch.setattr(service, 'universe', lambda **kw: [company])
    monkeypatch.setattr(columns, 'filing_roce', lambda *a: ('2026Q3', {'value': None}))
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda t: issuer)
    monkeypatch.setattr(sector_report_service, 'sector_report', lambda who, standard, period, *a, **kw: reports[period])
    monkeypatch.setattr(sector_report_service, 'public_report', lambda report: report)

    def cell():
        return service.filing_metrics('separate', None, 'EQQU', 0, 1)['rows'][0]['metrics'].get('issuer_price_to_book', {})
    actual = cell()
    assert actual.get('value') is None
    history = actual.get('last_verified') or {}
    assert history.get('value') == pytest.approx(50986761000 / 130483065000)
    assert history['period_end'] == '2026-06-30' and history['market_as_of'] == '2026-10-06'
    quote['excluded_classes'] = ['EQQU-P']
    assert not cell().get('last_verified')
    quote['excluded_classes'] = []
    reports['2026Q2']['sources'][0]['publication_date'] = '2026-10-07'
    assert not cell().get('last_verified')


def test_tnbn_held_nsbu_quarter_can_show_approved_annual_ifrs_ordinary_eps(monkeypatch):
    from server.terminal import service
    from financial_columns import service as columns
    from financial_ingestion import investor_eps
    import data_quality
    import issuer_financials
    import sector_report_service

    company = {'ticker': 'TNBN', 'org_id': '22'}
    issuer = {'ticker': 'TNBN', 'id': '22'}
    report = {'period': '2026Q3', 'financial_as_of': '2026-09-30', 'standard': 'nsbu', 'scope': 'separate',
              'issuer': issuer, 'status': 'quality_blocked', 'ratios': [],
              'instrument': {'instrument_type': 'ordinary_share', 'valuation_as_of': '2026-11-23'}}
    filing = {'value': 19, 'standard': 'ifrs', 'period': '2025', 'scope': 'consolidated', 'unit': 'UZS_per_share',
              'source_url': 'https://openinfo.uz/media/msfo/93a90ff4-a26f-4a61-b729-9dc699539692.pdf', 'page': 10}
    held = set()
    monkeypatch.setattr(service, 'universe', lambda **kw: [company])
    monkeypatch.setattr(columns, 'filing_roce', lambda *a: ('2026Q3', {'value': None}))
    monkeypatch.setattr(columns, 'filing_ebit', lambda *a: None)
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda t: issuer)
    monkeypatch.setattr(sector_report_service, 'sector_report', lambda *a, **kw: report)
    monkeypatch.setattr(sector_report_service, 'public_report', lambda r: r)
    def read(org, end, cutoff, scope):
        assert (str(org), end, cutoff, scope) == ('22', '2026-09-30', '2026-11-23', 'separate')
        return filing
    monkeypatch.setattr(investor_eps, 'official_eps', read)
    monkeypatch.setattr(data_quality, 'held_public_periods', lambda t, form: held if form == 'MSFO' else {'2026Q3'})
    def row():
        return service.filing_metrics('separate', '2026Q3', 'TNBN', 0, 1)['rows'][0]
    result = row()
    assert result['status'] == 'quality_blocked'
    assert result['metrics'].get('eps_basic') == {'value': None, 'other_filing': filing}
    held.add('2025')
    assert not row()['metrics'].get('eps_basic')
    held.clear()
    report['instrument']['instrument_type'] = 'preferred_share'
    assert not row()['metrics'].get('eps_basic')


def test_tgpg_latest_screener_roce_preserves_loss_and_dated_capital_basis(monkeypatch):
    from financial_columns import service
    import data_quality

    company = {'ticker': 'TGPG', 'org_id': '650'}
    docs = json.loads(Path('tests/fixtures/financial_columns/tgpg_roce.json').read_text())
    latest, previous = docs
    def read(org, *, standard, scope, period_end=None, latest=False):
        assert (org, standard, scope) == ('650', 'NSBU', 'separate')
        return [d for d in docs if d['period_end'] == (period_end or '2026-09-30')]
    monkeypatch.setattr(service.source_store, 'read', read)
    monkeypatch.setattr(service.source_store, 'prior_dates', lambda *a, **kw: [previous['period_end']])
    monkeypatch.setattr(service, '_latest_separate_end', lambda *a: latest['period_end'])
    monkeypatch.setattr(service, 'organization_kind', lambda *a, **kw: 'industry')
    holds = set()
    monkeypatch.setattr(data_quality, 'held_public_periods', lambda *a: holds)
    def load(end=None):
        return service.filing_roce(company, end, 'separate')[1]
    item = load()
    assert item['value'] is None and item['reason_code'] == 'NON_POSITIVE_CAPITAL_EMPLOYED'
    prior = item.get('last_verified') or {}
    assert prior.get('value') == pytest.approx(-125.81421846573018)
    assert (prior['period_start'], prior['period_end'], prior['basis']) == ('2026-01-01', '2026-06-30', 'ytd')
    assert 'report_id=18714' in prior['source_url']
    assert 'last_verified' not in load('2026-09-30')
    holds.add('2026Q2')
    assert 'last_verified' not in load()


def test_uzngp_latest_ebit_keeps_zero_placeholder_empty_and_dates_the_verified_filing(monkeypatch):
    from catalogue import filings
    import data_quality
    from financial_columns import service as columns
    from server.terminal import service
    import issuer_financials
    import sector_report_service

    docs = json.loads(Path('tests/fixtures/financial_columns/filing_ebit.json').read_text())
    issuer = {'ticker': 'UZNGP', 'id': '735', 'organization_type': 'non_financial'}
    company = {'ticker': 'UZNGP', 'org_id': '735'}
    def doc_for(end):
        return docs['UZNGP_2020' if end == '2020-12-31' else 'UZNGP']
    def report(who, standard, period, scope, *args, **kwargs):
        end = period + '-12-31'
        old = period == '2020'
        return {'issuer': issuer, 'status': 'stale' if old else 'quality_blocked', 'standard': standard,
                'scope': scope, 'period': period, 'financial_as_of': end, 'ratios': [],
                'verified_facts': [{'metric_code': 'net_income', 'period': period, 'unit_normalized': 'thousand UZS',
                                    'verification_status': 'verified', 'value': 3424982201}] if old else [],
                'data_quality': [] if old else [{'severity': 'blocking', 'code': 'BALANCE_IDENTITY_FAILED'}],
                'sources': [{'publication_date': doc_for(end)['published_at']}]}
    monkeypatch.setattr(columns, 'filing_roce', lambda *args: ('2025', {'value': None}))
    monkeypatch.setattr(columns, 'organization_kind', lambda *a, **kw: 'industry')
    monkeypatch.setattr(service, 'universe', lambda **kw: [company])
    monkeypatch.setattr(service, 'market_context', lambda: {})
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda t: issuer)
    monkeypatch.setattr(issuer_financials, 'report_rows', lambda *a: [])
    monkeypatch.setattr(sector_report_service, 'sector_report', report)
    monkeypatch.setattr(sector_report_service, 'public_report', lambda r: r)
    monkeypatch.setattr(columns.source_store, 'read', lambda org, **kw: [doc_for(kw['period_end'])])
    monkeypatch.setattr(columns.source_store, 'prior_dates', lambda *a, **kw: ['2020-12-31'])
    monkeypatch.setattr(filings, 'get_report_urls', lambda *a: {'excel_url': docs['UZNGP']['rows'][0]['source_url'],
                                                               'published_at': docs['UZNGP']['published_at']})
    held = set()
    monkeypatch.setattr(data_quality, 'held_public_periods', lambda *a: held)
    def metric(period=None):
        return service.filing_metrics('separate', period, 'UZNGP', 0, 1)['rows'][0]['metrics'].get('ebit', {})
    latest = metric()
    assert latest.get('value') is None
    previous = latest.get('last_verified') or {}
    assert previous.get('value') == 3374551670
    assert (previous['period_start'], previous['period_end']) == ('2020-01-01', '2020-12-31')
    assert 'report_id=3748' in previous['source_url']
    assert not metric('2025').get('last_verified')
    assert metric('2025').get('value') is None
    held.add('2020')
    assert not metric().get('last_verified')


def test_uznf_interim_book_and_closing_eps_use_registered_converted_shares(tmp_path, monkeypatch):
    from financial_ingestion import documents, store
    from financial_columns import service as columns
    from server.terminal import service
    import issuer_financials
    import sector_report_service

    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'fund.db'))
    url = 'https://openinfo.uz/media/msfo/5af7c625-ee50-43c4-bb6a-d008089057fb.pdf'
    filed = '2026-10-30T11:50:44.703337'
    sha = '7d03f68068be4d186782c13cf505e16fee5e0b1f00c751eef6c340a247cbb0ca'
    meta = {'period_type': 'quarterly', 'organization_id': 1059, 'id': 3340, 'pdf_url': url,
            'published_at': filed, 'status': 'approved', 'report_form': 'MSFO'}
    with store.transaction() as conn:
        src = documents.register(conn, org_id='1059', ticker='UZNF', category='MSFO', url=url, metadata=meta, processor='test')
        conn.execute('INSERT INTO ingest_artifacts VALUES (?,?,?,?,?)',(sha,'fund.pdf',1,'application/pdf',filed))
        conn.execute('INSERT INTO ingest_versions VALUES (?,?,?,?,?)',('v',src,sha,store.encoded(meta),filed))
        conn.execute('UPDATE ingest_sources SET latest_version=? WHERE id=?',('v',src))
    issuer = {'id': '1059', 'ticker': 'UZNF', 'organization_type': 'investment_fund_ifrs_annual'}
    company = {'ticker': 'UZNF', 'org_id': '1059'}
    annual = {'issuer': issuer, 'scope': 'separate', 'standard': 'ifrs', 'period': '2025', 'sources': []}
    quote = {'isin': 'UZ7058980010', 'share_type': 'ordinary', 'price': 6.68, 'market_date': '2026-11-20',
             'market_cap': 33762473707928.36, 'excluded_classes': [], 'missing_classes': []}
    monkeypatch.setattr(columns, 'filing_roce', lambda *a: ('2025', {'value': None}))
    monkeypatch.setattr(service, 'universe', lambda **kw: [company])
    monkeypatch.setattr(service, 'market_context', lambda: {'UZNF':quote})
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda t: issuer)
    monkeypatch.setattr(sector_report_service, 'sector_report', lambda *a, **kw: annual)
    monkeypatch.setattr(sector_report_service, 'public_report', lambda r:r)
    held = set()
    monkeypatch.setattr('data_quality.held_public_periods', lambda *args: held)
    def read(period=None):
        return service.filing_metrics('separate', period, 'UZNF', 0, 1)['rows'][0]['metrics']
    m = read()
    def other(key):
        return m.get(key, {}).get('other_filing', {})
    book = other('book_value_per_share')
    assert book.get('value') == pytest.approx(31549411 * 10**6 / 5054262531127)
    assert book['source_url'] == url and book['period_end'] == '2026-09-30' and book['page'] == 3
    assert book['audited'] is False and book['unit'] == 'UZS_per_share'
    estimate = other('eps_closing_estimate')
    assert estimate.get('value') == pytest.approx(1936551 * 10**6 / 5054262531127)
    assert estimate['page'] == 2 and estimate['period_start'] == '2026-01-01'
    assert 'eps_basic' not in m
    for key in ('issuer_price_to_book', 'price_to_book'):
        assert other(key)['value'] == pytest.approx(6.68 / book['value'])
        assert other(key)['market_as_of'] == quote['market_date']
    assert read('2026Q3')['book_value_per_share']['other_filing']['period_end'] == '2026-09-30'
    assert 'book_value_per_share' not in read('2025')
    quote['market_date'] = '2026-10-29'
    assert 'price_to_book' not in read() and 'book_value_per_share' in read()
    quote['market_date'] = '2026-11-20'
    quote['market_cap'] /= 5
    assert 'price_to_book' not in read()
    held.add('2026Q3')
    assert 'book_value_per_share' not in read()
    held.clear()
    with store.transaction() as conn:
        conn.execute('UPDATE ingest_sources SET metadata_json=? WHERE id=?',(store.encoded({**meta,'status':'withdrawn'}),src))
    assert 'book_value_per_share' not in read()


@pytest.mark.parametrize('period', ['2025Q4', '2025'])
def test_uzas_year_end_filing_request_retains_the_selected_document(monkeypatch, period):
    from server.terminal import service
    from financial_columns import source_store
    import sector_report_service

    company = {'ticker': 'UZAS', 'tickers': ['UZAS'], 'name': 'UZAS', 'org_id': '669'}
    monkeypatch.setattr(service, 'universe', lambda **kw: [company])
    monkeypatch.setattr('issuer_financials.resolve_issuer', lambda t: {**company, 'id': '669'})
    monkeypatch.setattr('financial_columns.service.organization_kind', lambda *a, **kw: 'insurance')
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [])
    monkeypatch.setattr('catalogue.filings.get_report_urls', lambda t, f, year, q: {
        'excel_url': f'https://new-api.openinfo.uz/api/v2/reports/insurance/{"quarter/699" if q else "annual"}/'})
    seen = []
    def report(issuer, standard, selected, scope, lang, **opts):
        seen.append(selected)
        return {'standard': standard, 'scope': scope, 'period': selected, 'status': 'stale', 'ratios': []}
    monkeypatch.setattr(sector_report_service, 'sector_report', report)
    monkeypatch.setattr(sector_report_service, 'public_report', lambda result: result)
    row = service.filing_metrics('separate', period, 'UZAS', 0, 1)['rows'][0]
    assert seen == [period]
    assert row['period'] == period and row['status'] == 'stale'
    assert row['metrics']['roce']['reason_code'] == 'SECTOR_OR_ACCOUNTING_MODEL_NOT_APPLICABLE'


def test_year_end_returns_use_each_filings_own_source_version(monkeypatch, tmp_path):
    from financial_columns import source_store, service
    from catalogue import filings
    import sqlite3
    docs = json.loads(Path('tests/fixtures/financial_columns/abkz_roce.json').read_text())
    annual = next(d for d in docs if d['period_end'] == '2025-12-31')
    quarter = deepcopy(annual)
    ay, q4 = 'https://example.test/annual/1', 'https://example.test/quarter/4'
    for doc, url, version in [(annual, ay, 'annual'), (quarter, q4, 'quarter')]:
        doc.update(source_forms=[{'source_url': url}], source_version=version)
        for row in doc['rows']:
            row['source_url'] = url
    for row in quarter['rows']:
        if row.get('metric_id') == 'operating_income':
            row['current']['value'] = str(Decimal(row['current']['value']) * 2)
            row['current']['raw_value'] = [2 * n for n in row['current']['raw_value']]
    def conn():
        c = sqlite3.connect(tmp_path / 'forms.db')
        c.row_factory = sqlite3.Row
        return c
    monkeypatch.setattr(source_store, 'get_catalog_conn', conn)
    company = {'ticker': 'ABKZ', 'name': 'ABKZ', 'org_id': annual['issuer_id']}
    end = annual['period_end']
    with conn() as c:
        source_store._schema(c)
        for doc in [quarter, annual]:
            c.execute('INSERT INTO financial_form_versions VALUES (?,?,?,?,?,?,?)',
                      (doc['source_version'], company['org_id'], 'NSBU', 'separate', end, json.dumps(doc), '2026-01-31'))
        c.execute('INSERT INTO financial_form_heads VALUES (?,?,?,?,?)',
                  (company['org_id'], 'NSBU', 'separate', end, 'annual'))
    monkeypatch.setattr(filings, 'get_report_urls', lambda t, f, year, q: {'excel_url': q4 if q else ay})
    monkeypatch.setattr(service, 'organization_kind', lambda *a, **kw: 'industry')
    monkeypatch.setattr('data_quality.held_public_periods', lambda *a: set())
    year_period, year = service.filing_roce(company, end, 'separate', '2025')
    quarter_period, quarter_cell = service.filing_roce(company, end, 'separate', '2025Q4')
    assert (year_period, year['basis']) == ('2025', 'annual')
    assert (quarter_period, quarter_cell['basis']) == ('2025Q4', 'ytd')
    assert year['value'] == pytest.approx(14.43, abs=.005)
    assert quarter_cell['value'] == pytest.approx(year['value'] * 2)


@pytest.mark.parametrize('case', ['confirmed', 'conflict', 'one_filing', 'held'])
def test_biok_annual_ratios_use_corroborated_opening_form1(case):
    from financial_columns.observations import check

    rows = []
    start, end = '2024-12-31', '2025-12-31'
    fields = [('400', 'total_assets'), ('480', 'total_equity'), ('770', 'total_liabilities'),
              ('780', 'total_equity_liabilities')]
    for report, role, date, amounts in [
        (5494, 'PRIMARY', start, [94799303, 111178602, 26207266, 137385868]),
        (17697, 'COMPARATIVE', start, [137385868, 111178602, 26207266, 137385868]),
        (5983, 'COMPARATIVE', start, [137385868, 111178602, 26207266, 137385868]),
        (5983, 'PRIMARY', end, [128528451, 118581051, 9947400, 128528451]),
    ]:
        if report == 17697 and case == 'one_filing':
            continue
        if report == 17697 and case == 'conflict':
            amounts = [137385900, 111178634, 26207266, 137385900]
        url = ('https://new-api.openinfo.uz/api/v2/reports/export-excel/?org_type=jsc'
               f'&report_type={"quarter" if report == 17697 else "annual"}&report_id={report}')
        for (code, metric), value in zip(fields, amounts):
            rows.append(dict(source_code=code, metric_id=metric, kind='stock', value=str(value),
                             role=role, standard='NSBU', scope='separate', issuer_id='396',
                             currency='UZS', unit='UZS_thousand', unit_scale='1000', source_form='F1',
                             period_end=date, period_start=date, quality='valid', raw_label=metric,
                             source_version=str(report), source_url=url))
    for code, metric, value in [('010','revenue','225437116'), ('270','net_income','13241045')]:
        rows.append({**rows[-1], 'source_form':'F2', 'source_code':code, 'metric_id':metric,
                     'value':value, 'kind':'flow', 'period_start':'2025-01-01', 'raw_label':metric})
    check(rows)
    if case == 'held':
        for row in rows:
            if row['source_version'] == '5494':
                row.update(quality='blocked', reason='UNDER_REVIEW')
    results = {r['metric_id']:r for r in ratios.calculate(rows, ticker='BIOK', template='industry',
                                                          end=end, basis='annual')}
    for metric, numerator, denominator, closing in [('roa',1324104500,137385868,128528451),
                                                    ('roe',1324104500,111178602,118581051),
                                                    ('asset_turnover',225437116,137385868,128528451)]:
        result = results[metric]
        if case == 'confirmed':
            assert float(result['value']) == pytest.approx(numerator / ((denominator + closing) / 2))
            assert result['components'][1]['source_version'] == '5983'
        else:
            assert result['value'] is None


def _biok_2024_rows(case):
    """BIOK's 2024 filing repeats the prior year's asset side; later filings print the right one."""
    from financial_columns.observations import check

    rows = []
    opening, at, following = '2023-12-31', '2024-12-31', '2025-12-31'
    fields = [('400', 'total_assets'), ('480', 'total_equity'), ('770', 'total_liabilities'),
              ('780', 'total_equity_liabilities')]
    correct = [137385868, 111178602, 26207266, 137385868]
    for report, kind, role, date, amounts in [
        (4957, 'annual', 'PRIMARY', opening, [94799303, 93730989, 1068314, 94799303]),
        (5494, 'annual', 'COMPARATIVE', opening, [79299588, 93730989, 1068314, 94799303]),
        (5494, 'annual', 'PRIMARY', at, [94799303, 111178602, 26207266, 137385868]),
        (16816, 'quarter', 'COMPARATIVE', at, correct),
        (5983, 'annual', 'COMPARATIVE', at, correct),
        (5983, 'annual', 'PRIMARY', following, [128528451, 118581051, 9947400, 128528451]),
    ]:
        if (case, report) in {('one_filing', 16816), ('no_next_annual', 5983)}:
            continue
        if (case, report) == ('conflict', 16816):
            amounts = [137385900, 111178634, 26207266, 137385900]
        if (case, report, date) == ('funding_mismatch', 5494, at):
            amounts = [94799303, 111178602, 26207266, 137999999]
        url = ('https://new-api.openinfo.uz/api/v2/reports/export-excel/?org_type=jsc'
               f'&report_type={kind}&report_id={report}')
        for (code, metric), value in zip(fields, amounts):
            rows.append(dict(source_code=code, metric_id=metric, kind='stock', value=str(value),
                             role=role, standard='NSBU', scope='separate', issuer_id='396',
                             currency='UZS', unit='UZS_thousand', unit_scale='1000', source_form='F1',
                             period_end=date, period_start=date, quality='valid', raw_label=metric,
                             source_version=str(report), source_url=url))
    filed = next(r for r in rows if r['source_version'] == '5494' and r['period_end'] == at)
    for code, metric, value in [('010', 'revenue', '238093340'), ('270', 'net_income', '31978705')]:
        rows.append({**filed, 'source_form': 'F2', 'source_code': code, 'metric_id': metric,
                     'value': value, 'kind': 'flow', 'period_start': '2024-01-01', 'raw_label': metric})
    check(rows)
    if case == 'held':
        for row in rows:
            if row['source_version'] == '5494':
                row.update(quality='blocked', reason='UNDER_REVIEW')
    return rows


@pytest.mark.parametrize('case', ['confirmed', 'conflict', 'one_filing', 'no_next_annual', 'funding_mismatch', 'held'])
def test_biok_year_with_a_misfiled_closing_balance_uses_the_corroborated_one(case):
    rows = _biok_2024_rows(case)
    results = {r['metric_id']: r for r in ratios.calculate(rows, ticker='BIOK', template='industry',
                                                           end='2024-12-31', basis='annual')}
    expected = {'roe': 31.2125, 'roa': 27.5458, 'asset_turnover': 2.0509,
                'liabilities_to_assets': 0.19076, 'liabilities_to_equity': 0.23572}
    for metric, value in expected.items():
        if case == 'confirmed':
            assert float(results[metric]['value']) == pytest.approx(value, abs=1e-3)
            assert results[metric]['components'][-1]['source_version'] == '5983'
        else:
            assert results[metric]['value'] is None


def test_confirmed_year_end_opens_interim_ratios_and_leaves_filed_rows_blocked():
    rows = _biok_2024_rows('confirmed')
    filed = next(r for r in rows if r['source_version'] == '5494' and r['period_end'] == '2024-12-31')
    for metric, value in [('total_assets', '138999125'), ('total_equity', '114650987')]:
        rows.append({**filed, 'metric_id': metric, 'raw_label': metric, 'value': value, 'quality': 'valid', 'reason': None,
                     'reconciliation_issues': [], 'source_version': '16816', 'period_start': '2025-03-31', 'period_end': '2025-03-31'})
    rows.append({**rows[-1], 'source_form': 'F2', 'source_code': '270', 'metric_id': 'net_income', 'raw_label': 'net_income',
                 'value': '3520000', 'kind': 'flow', 'period_start': '2025-01-01'})
    roe = next(r for r in ratios.calculate(rows, ticker='BIOK', template='industry', end='2025-03-31', basis='ytd')
               if r['metric_id'] == 'roe')
    assert float(roe['value']) == pytest.approx(3520000 / ((111178602 + 114650987) / 2) * 100 * 4)
    # Only the calculation uses the later filings; the source table still shows the filing's own contradiction.
    assert filed['quality'] == 'blocked' and filed['reason'] == 'SOURCE_BALANCE_MISMATCH'
