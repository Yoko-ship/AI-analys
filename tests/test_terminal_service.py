import asyncio
from datetime import date, timedelta
import pytest
from server.terminal import service, analytics, cbu


@pytest.mark.parametrize('ticker,name,kind,expected', [
    ('HMKB', 'Hamkorbank', 'bank', True),
    ('UZAL', 'O‘zagrolizing', 'financial', True),
    ('UZML', 'UzMED-lizing', 'financial', True),
    ('LEAS', 'Лизинг компанияси', 'financial', True),
    ('LEASE', 'Leasing company', 'financial', True),
    ('URTS', 'Respublika tovar-xom ashyo birjasi', 'financial', False),
    ('UTHK', 'Uz Tong Hong', 'industry', False),
    ('ALSK', 'Alskom sug‘urta kompaniyasi', 'insurance', False),
    ('FUND', 'Daromad Plus investment fund', 'fund', False),
    ('AGAT', 'AGAT CREDIT mikromoliya tashkiloti', 'financial', False),
])
def test_credit_metric_visibility_reaches_screener_and_issuer(monkeypatch, ticker, name, kind, expected):
    from server.currency import history
    company = {'ticker': ticker, 'company_name': name}
    monkeypatch.setattr(service, 'get_securities_map', lambda: {ticker: {'type': 'stock'}})
    monkeypatch.setattr(service.filings, 'list_companies_with_stats', lambda: [company])
    monkeypatch.setattr(service.organization, 'filing_org_types', lambda stocks: {})
    monkeypatch.setattr(service.company_imports, 'approved_metadata_map', lambda: {})
    monkeypatch.setattr(service, 'COMPANY_SECTORS', {ticker: 'finance' if kind == 'financial' else 'other'})
    monkeypatch.setattr(service.organization, 'organization_kind', lambda *a: kind)
    monkeypatch.setattr(service.filings, 'get_company_index', lambda *a: company)
    monkeypatch.setattr(service, 'market_context', lambda: {})
    monkeypatch.setattr(cbu, 'context', lambda: {'banks': {}})
    monkeypatch.setattr(history, 'cached_usd', lambda: {})
    monkeypatch.setattr(service.dividends, 'read_snapshot', lambda *a: [])
    monkeypatch.setattr(service.bank_ratios, 'enrich', lambda ticker, row, *a: row)
    async def financials(*args):
        return {'periods': [], 'series': {}}
    monkeypatch.setattr(service, 'financial_series', financials)
    row = asyncio.run(service.screener())['rows'][0]
    assert row['kind'] == kind
    assert row['credit_metrics_applicable'] is expected
    assert asyncio.run(service.issuer(ticker))['snapshot']['credit_metrics_applicable'] is expected


def test_hmkb_annual_bank_ratios_reach_screener_and_issuer(monkeypatch):
    import json
    from copy import deepcopy
    from pathlib import Path
    import issuer_financials
    import sector_report_service
    from server.currency import history
    record=json.loads((Path(__file__).parent/'fixtures/terminal_hmkb_bank_2025.json').read_text(encoding='utf-8'))
    monkeypatch.setattr(service,'universe',lambda:[{'ticker':'HMKB','kind':'bank'}])
    monkeypatch.setattr(service,'market_context',lambda:{})
    monkeypatch.setattr(cbu,'context',lambda:{'banks':{}})
    monkeypatch.setattr(history,'cached_usd',lambda:{})
    monkeypatch.setattr(service.organization,'organization_kind',lambda *a:'bank')
    monkeypatch.setattr(service.filings,'get_company_index',lambda *a:{})
    monkeypatch.setattr(service.dividends,'read_snapshot',lambda *a:[])
    monkeypatch.setattr(issuer_financials,'resolve_issuer',lambda *a:{'id':'7','ticker':'HMKB'})
    calls=[]
    def report(issuer,standard,period,scope,lang,**options):
        calls.append((standard,period,scope))
        assert options['persist'] is False
        assert options['source_reader'].__name__=='cached_report_excel_data'
        return deepcopy(record['report'])
    monkeypatch.setattr(sector_report_service,'sector_report',report)
    async def financials(*args):return deepcopy(record['financial_series']) if args[1]=='annual' else {'series':{}}
    monkeypatch.setattr(service,'financial_series',financials)
    row=asyncio.run(service.screener())['rows'][0]
    assert row['nim']==pytest.approx(7.54771480661079)
    assert row['cost_of_risk']==pytest.approx(2.7957533920595985)
    assert row['period']=='2025'
    assert row['de'] is None and row['metric_reasons']['de']['code']=='NOT_APPLICABLE'
    assert 'nim' not in row['metric_reasons']
    snap=asyncio.run(service.issuer('HMKB'))['snapshot']
    assert snap['nim']==row['nim'] and snap['cost_of_risk']==row['cost_of_risk']
    assert calls==[('nsbu','2025','separate')], 'both screens read one report'


@pytest.mark.parametrize('case',['period','scope','standard','blocked','amount','quarantine'])
def test_bank_ratios_never_cross_context_or_override_quality_checks(monkeypatch,case):
    import json
    from pathlib import Path
    import issuer_financials,sector_report_service
    from server.terminal import bank_ratios
    record=json.loads((Path(__file__).parent/'fixtures/terminal_hmkb_bank_2025.json').read_text(encoding='utf-8'))
    report=record['report']
    row=analytics.snapshot(record['financial_series'],kind='bank')
    if case in {'period','scope','standard'}:report[case]={'period':'2026Q3','scope':'consolidated','standard':'ifrs'}[case]
    if case=='blocked':report['status']='quality_blocked'
    if case=='amount':row['assets']*=1000
    if case=='quarantine':row['issues']=[{'code':'VALUE_QUARANTINE'}]
    monkeypatch.setattr(issuer_financials,'resolve_issuer',lambda *a:{'id':'7','ticker':'HMKB'})
    monkeypatch.setattr(sector_report_service,'sector_report',lambda *a,**k:report)
    result=bank_ratios.enrich('HMKB',row,'NSBU','separate')
    assert result['nim'] is None and result['cost_of_risk'] is None
    assert result['metric_reasons']['nim']['code']=='UNDER_REVIEW'


def test_missing_cached_bank_detail_schedules_exact_annual_without_publishing_it(monkeypatch,tmp_path):
    import json
    from pathlib import Path
    import issuer_financials,sector_report_service
    from server.terminal import bank_ratios
    from reporting import store,worker
    monkeypatch.setenv('SECTOR_ANALYSIS_DB',str(tmp_path/'bank-jobs.sqlite3'))
    record=json.loads((Path(__file__).parent/'fixtures/terminal_hmkb_bank_2025.json').read_text(encoding='utf-8'))
    report={**record['report'],'source_refresh_failed':True,'ratios':[]}
    monkeypatch.setattr(issuer_financials,'resolve_issuer',lambda *a:{'id':'7','ticker':'HMKB'})
    calls=[]
    def read(issuer,standard,period,scope,lang,**options):
        calls.append((period,options))
        return report if options.get('source_reader') else record['report']
    monkeypatch.setattr(sector_report_service,'sector_report',read)
    for _ in range(2):
        row=bank_ratios.enrich('HMKB',analytics.snapshot(record['financial_series'],kind='bank'),'NSBU','separate')
        assert row['metric_reasons']['nim']['code']=='SOURCE_PENDING'
    assert len(store.due_jobs())==1
    assert worker.run_pending()==1
    assert calls[-1]==('2025',{'persist':False})
    assert store.due_jobs()==[]


def test_screener_passes_selected_year_to_all_cbu_comparisons(monkeypatch):
    seen=[]
    def context(year=None):
        seen.append(year)
        return {'banks':{'HMKB':{'main':{'date':f'{year}-12-01','assets_share_pct':4.2},
                                'npl':{'date':f'{year}-11-01','npl_pct':1.8}}},
                'sector_series':{'profitability':{'date':f'{year}-12-01'}}}
    monkeypatch.setattr(cbu,'context',context)
    monkeypatch.setattr(service,'universe',lambda:[{'ticker':'HMKB','kind':'bank'}])
    monkeypatch.setattr(service,'market_context',lambda:{})
    monkeypatch.setattr(service.dividends,'read_snapshot',lambda ticker:[])
    async def financials(*args):return {'periods':['2024','2025'],'series':{},'standard':'NSBU'}
    monkeypatch.setattr(service,'financial_series',financials)
    result=asyncio.run(service.screener(year=2024))
    assert seen==[2024]
    assert result['rows'][0]['cbu']['main']['date']=='2024-12-01'
    assert result['rows'][0]['npl']==1.8
    assert result['sector_series']['profitability']['date']=='2024-12-01'


@pytest.mark.parametrize(('ticker','mapped','npl','stamp'), [
    ('AGBA','AGBA',3.4,'2026-09-01'), ('TGBK','TNGB',4.934537978434132,'2026-10-01'),
])
def test_screener_joins_official_bank_data_without_changing_report_period(monkeypatch, ticker, mapped, npl, stamp):
    monkeypatch.setattr(service,'universe',lambda:[{'ticker':ticker,'kind':'bank','tickers':[ticker,mapped]}])
    monkeypatch.setattr(service,'market_context',lambda:{'AGBA':{'market_cap':200,'price':10}})
    monkeypatch.setattr(cbu,'context',lambda:{'banks':{mapped:{'npl':{'npl_pct':npl,'date':stamp,'source_url':'https://cbu.uz/npl'}}},'deposit':{'value':17.2,'period':'2026-08','source_url':'https://cbu.uz/rates'},'sector':{},'fsi':[]})
    async def financials(*args):return {'periods':['2025'],'series':{},'standard':'NSBU'}
    monkeypatch.setattr(service,'financial_series',financials)
    result=asyncio.run(service.screener())
    assert result['rows'][0]['npl']==npl
    assert result['rows'][0]['period']=='2025'
    assert result['rows'][0]['cbu']['npl']['date']==stamp
    assert result['deposit_rate']==17.2 and result['deposit']['period']=='2026-08'


def test_dividend_comparison_uses_recent_decision_and_never_sums_overlapping_periods():
    items=[{'ordinary_amount':100,'decision_date':'2024-06-01'}, {'ordinary_amount':20,'decision_date':'2026-06-01'}, {'ordinary_amount':10,'decision_date':'2026-03-01'}]
    result=analytics.dividend(items,100,today=date(2026,10,23))
    assert result['dy']==20 and result['basis']=='latest_decision'
    assert analytics.dividend(items[:1],100,today=date(2026,10,23))['dy'] is None
    assert analytics.dividend(items,0)['dy'] is None


def test_selected_latest_year_explains_missing_historical_dividend(monkeypatch):
    monkeypatch.setattr(service,'universe',lambda:[{'ticker':'UNVB','kind':'bank'}])
    monkeypatch.setattr(service,'market_context',lambda:{'UNVB':{'market_cap':100,'price':10}})
    monkeypatch.setattr(cbu,'context',lambda **kwargs:{'banks':{}})
    monkeypatch.setattr(service.dividends,'read_snapshot',lambda ticker:[{'ordinary_amount':2,'decision_date':date.today().isoformat()}])
    async def financials(*args):return {'periods':['2025'],'series':{'net_profit':{'values':{'2025':20}}}}
    monkeypatch.setattr(service,'financial_series',financials)
    current=asyncio.run(service.screener())['rows'][0]
    selected=asyncio.run(service.screener(year=2025))['rows'][0]
    assert current['dy']==20 and 'dy' not in current['metric_reasons']
    assert selected['ep']==20 and selected['dy'] is None
    assert selected['metric_reasons']['dy']['code']=='HISTORICAL_MARKET_UNAVAILABLE'


def test_screener_respects_catalog_visibility_and_newer_quotes(monkeypatch):
    import company_imports
    import catalogue.market_store as market
    monkeypatch.setattr(service,'get_securities_map',lambda:{'AGBA':{'type':'stock','isin':'UZ1'},'HMKB':{'type':'stock'}})
    monkeypatch.setattr(service.filings,'list_companies_with_stats',lambda:[{'ticker':'AGBA'},{'ticker':'HMKB'}])
    monkeypatch.setattr(service.organization,'filing_org_types',lambda stocks:{})
    monkeypatch.setattr(company_imports,'approved_metadata_map',lambda:{'AGBA':{'catalog_visible':0}})
    assert [r['ticker'] for r in service.universe()]==['HMKB']
    # Counted from today: a price of a fixed date grows too old to be used.
    ago=lambda days:(date.today()-timedelta(days=days)).isoformat()
    monkeypatch.setattr(market,'get_all_listings',lambda:{'AGBA':{'last_price':10,'last_trade_date':ago(31)}})
    monkeypatch.setattr(market,'get_all_quotes',lambda:{'UZ1':{'close_price':12,'trade_date':ago(1)}})
    assert service.market_context()['AGBA']['price']==12


def test_issuer_growth_uses_stored_official_inflation_and_fx(monkeypatch):
    from server.currency import history
    annual={'periods':['2020','2022','2025'],'series':{
        'net_profit':{'values':{'2022':100,'2025':133.1}},
        'total_equity':{'values':{'2020':100,'2022':100,'2025':100}},
        'net_revenue':{'values':{'2020':100,'2022':125,'2025':250}, 'label_ru':'Совокупные доходы'},
    }}
    async def financials(*args):return annual if args[1]=='annual' else {'series':{}}
    monkeypatch.setattr(service,'financial_series',financials)
    monkeypatch.setattr(service.organization,'organization_kind',lambda t:'bank')
    monkeypatch.setattr(service.filings,'get_company_index',lambda t:{})
    monkeypatch.setattr(cbu,'context',lambda:{'banks':{},'inflation':{'2023':10,'2024':10,'2025':10}})
    monkeypatch.setattr(history,'cached_usd',lambda:{'2022':10000,'2025':11000},raising=False)
    result=asyncio.run(service.issuer('AGBA'))
    growth=next(r for r in result['growth'] if r['field']=='net_profit' and r['years']==3)
    assert growth['real']==pytest.approx(0,abs=1e-10)
    assert growth['usd']<growth['nominal']
    assert {r['field'] for r in result['growth']} == {'net_profit', 'net_revenue', 'total_assets'}
    three, five = [r for r in result['growth'] if r['field']=='net_revenue']
    assert (three['years'], five['years']) == (3, 5)
    assert three['label_ru'] == 'Совокупные доходы'
    assert three['nominal'] == pytest.approx((2**(1/3)-1)*100)
    assert three['real'] == pytest.approx(((2/1.1**3)**(1/3)-1)*100)
    assert three['usd'] == pytest.approx(((2/1.1)**(1/3)-1)*100)
    assert five['nominal'] == pytest.approx((2.5**(1/5)-1)*100)
    assert five['real'] is five['usd'] is None


def test_issuer_dividend_and_earnings_yield_share_dated_deposit_context(monkeypatch):
    import dividends
    from server.currency import history
    async def financials(*args):return {'periods':['2025'],'series':{'net_profit':{'values':{'2025':20}}}}
    monkeypatch.setattr(service,'financial_series',financials)
    monkeypatch.setattr(service,'market_context',lambda:{'AGBA':{'market_cap':100,'price':10,'market_date':'2026-10-01'}})
    monkeypatch.setattr(service.organization,'organization_kind',lambda t:'bank')
    monkeypatch.setattr(service.filings,'get_company_index',lambda t:{})
    monkeypatch.setattr(cbu,'context',lambda:{'banks':{},'deposit':{'period':'2026-08','value':17.2}})
    monkeypatch.setattr(history,'cached_usd',lambda:{})
    monkeypatch.setattr(dividends,'read_snapshot',lambda ticker:[{'ordinary_amount':2,'decision_date':date.today().isoformat()}])
    result=asyncio.run(service.issuer('AGBA'))
    assert result['snapshot']['ep']==20 and result['snapshot']['dy']==20
    assert result['deposit']['period']=='2026-08'


def test_bank_comparison_exposes_dated_market_shares_and_structure():
    import json
    from pathlib import Path
    fixture=json.loads((Path(__file__).parent/'fixtures/cbu_terminal_202609.json').read_text())
    bank={kind:next(r for r in cbu.parse_bank_rows(fixture[kind]['rows'],kind,fixture[kind]['source_url'])['rows'] if r['ticker']=='AGBA') for kind in ('npl','main','structure')}
    result=service.bank_metrics(bank)
    assert result['cbu_assets_share_pct']==bank['main']['assets_share_pct']
    assert result['cbu_household_loans_bn']==bank['structure']['household_loans_bn']
    assert result['cbu_company_deposits_bn']==bank['structure']['company_deposits_bn']
    assert service.bank_metrics({})['cbu_assets_share_pct'] is None


def test_issuer_overview_exposes_cbu_history_without_mixing_annual_periods(monkeypatch):
    from server.currency import history
    observations=[{'ticker':'HMKB','date':'2026-09-01','assets_rank':8,'assets_bn':43114.828277036795}]
    async def financials(*args):return {'periods':['2025'],'series':{},'standard':'NSBU'}
    monkeypatch.setattr(service,'financial_series',financials)
    monkeypatch.setattr(service,'market_context',lambda:{})
    monkeypatch.setattr(service.organization,'organization_kind',lambda t:'bank')
    monkeypatch.setattr(service.filings,'get_company_index',lambda t:{})
    monkeypatch.setattr(cbu,'context',lambda:{'banks':{'HMKB':{'main':observations[-1]}}})
    monkeypatch.setattr(cbu,'monthly_bank_history',lambda ticker:observations,raising=False)
    monkeypatch.setattr(history,'cached_usd',lambda:{})
    monkeypatch.setattr(service.dividends,'read_snapshot',lambda ticker:[])
    result=asyncio.run(service.issuer('HMKB'))
    assert result['snapshot']['period']=='2025'
    assert result['cbu_history']==observations


def test_market_context_excludes_confirmed_inactive_preferred_and_stale_dividend_price(monkeypatch):
    import catalogue.market_store as market
    from datetime import timedelta
    today=date.today().isoformat();stale=(date.today()-timedelta(days=365)).isoformat()
    securities={'UZAS':{'isin':'UZ7045570007','issuer_id':'669','share_type':'ordinary'},
                'UZASP':{'isin':'UZ704557K016','issuer_id':'669','is_preferred':True,'share_type':'preferred'},
                'ORFI':{'isin':'UZ7055870008','issuer_id':'16','share_type':'ordinary'}}
    listings={'UZAS':{'shares_outstanding':33198274,'last_price':178000,'last_trade_date':today},
              'UZASP':{'shares_outstanding':20000,'last_price':13000,'last_trade_date':stale},
              'ORFI':{'shares_outstanding':2867124015,'last_price':573.95,'last_trade_date':'2021-07-27'}}
    monkeypatch.setattr(service,'get_securities_map',lambda:securities)
    monkeypatch.setattr(market,'get_all_listings',lambda:listings)
    monkeypatch.setattr(market,'get_all_quotes',lambda:{})
    result=service.market_context()
    assert result['UZAS']['market_cap']==33198274*178000
    assert result['ORFI']['price'] is None
    assert result['ORFI']['market_date']=='2021-07-27'
    assert result['UZAS']['excluded_classes']==['UZASP']


def test_real_uzas_quote_supplies_missing_listing_shares_without_inventing_orfi_yield(monkeypatch):
    import json,public_contract
    from pathlib import Path
    import catalogue.market_store as market
    records=json.loads((Path(__file__).parent/'fixtures/terminal_market_inputs_20261023.json').read_text())
    rows={r['row']['ticker']:r['row'] for r in records}
    quotes={r['row']['isin']:r['quote'] for r in records if r['quote']}
    monkeypatch.setattr(service,'get_securities_map',lambda:rows)
    monkeypatch.setattr(market,'get_all_listings',lambda:rows)
    monkeypatch.setattr(market,'get_all_quotes',lambda:quotes)
    checked=public_contract.market_class_input
    monkeypatch.setattr(public_contract,'market_class_input',lambda row:checked(row,reference_date=date(2026,10,23)))
    result=service.market_context()
    assert result['UZAS']['market_cap']==pytest.approx(33198274*178000+20000*13000)
    assert result['UTGA']['market_cap']==pytest.approx(622631949*700000+3145123*21900)
    assert result['UVGT']['market_cap']==pytest.approx(2968227*89999)
    assert result['OCBK']['market_cap'] is None # June trade is stale
    assert result['ORFI']['price'] is None # 2021 quote cannot price a 2026 dividend


@pytest.mark.parametrize('preferred_state', ['inactive', 'traded', 'catalog_trade', 'unknown'])
def test_uzal_market_context_checks_preferred_activity_without_losing_latest_quote(monkeypatch, preferred_state):
    import json
    from pathlib import Path
    import catalogue.market_store as market
    import public_contract
    records = json.loads((Path(__file__).parent / 'fixtures/terminal_uzal_uzml_20261102.json').read_text())
    if preferred_state == 'traded':
        records['quotes']['UZ701150K013'] = {'trade_date': '20261102', 'close_price': 2535}
    elif preferred_state == 'catalog_trade':
        # A registry row without a date cannot erase a known catalog trade.
        records['securities']['UZALP'].update(last_trade_date='2026-11-02', last_price=2535)
    elif preferred_state == 'unknown':
        # A catalog card alone does not prove inactivity; keep cap incomplete.
        del records['listings']['UZALP']
    monkeypatch.setattr(service, 'get_securities_map', lambda: records['securities'])
    monkeypatch.setattr(market, 'get_all_listings', lambda: records['listings'])
    monkeypatch.setattr(market, 'get_all_quotes', lambda: records['quotes'])
    checked = public_contract.market_class_input
    monkeypatch.setattr(public_contract, 'market_class_input', lambda row: checked(row, reference_date=date(2026, 11, 2)))
    result = service.market_context()
    if preferred_state == 'unknown':
        assert result['UZAL']['market_cap'] is None
        assert result['UZAL']['excluded_classes'] == []
    else:
        # A newer price-only quote still values the verified issued shares.
        expected = 401088086 * 4600
        if preferred_state in {'traded', 'catalog_trade'}:
            expected += 20000 * 2535
        assert result['UZAL']['market_cap'] == expected
        assert result['UZAL']['excluded_classes'] == (['UZALP'] if preferred_state == 'inactive' else [])
    assert result['UZML']['market_cap'] == 45000000000
    assert result['UZAL']['price'] == 4600


def test_infb_issuer_cap_requires_every_registered_equity_isin(monkeypatch):
    import catalogue.market_store as market

    today = date.today().isoformat()
    securities = {'INFB': {'isin': 'UZ7055560005', 'share_type': 'ordinary', 'name': 'Invest Finance Bank'}}
    listings = {'INFB': {'shares_outstanding': 1940000000, 'last_price': 1000, 'last_trade_date': today}}
    monkeypatch.setattr(service, 'get_securities_map', lambda: securities)
    monkeypatch.setattr(market, 'get_all_listings', lambda: listings)
    monkeypatch.setattr(market, 'get_all_quotes', lambda: {})
    result = service.market_context()['INFB']
    assert result['market_cap'] is None
    assert result['market_cap_reason'] == 'INCOMPLETE_MARKET_CAP'
    assert result['missing_classes'] == ['INFBP']
    assert result['price'] == 1000
    # A renamed preferred ticker with the same ISIN still completes the issuer.
    securities['PREF'] = {'isin': 'UZ7055561003', 'name': 'Invest Finance Bank', 'share_type': 'preferred'}
    listings['PREF'] = {'shares_outstanding': 300000000, 'last_price': 1200, 'last_trade_date': today}
    assert service.market_context()['INFB']['market_cap'] == 2300000000000


@pytest.mark.parametrize('ticker,org,parent,category,slug,sha,scope,net,opening,closing,page', [
    ('GRBK', '11', 450, 'Audition', '1b29a626-15a2-49d3-abab-b3623cd946c8', 'bca5c31544118b21163e33af5636566d180eddfce561a12ff68b4c6caec3bfec', 'consolidated', 38860780,1923539769,4280790466,9),
    ('OCBK', '27', 431, 'Audition', '545b4703-e05b-44d6-ac1e-a53d7b504523', 'e68a3b08643485bc2c4ef22319dd8fd985f9b2a16df029a6e22398be908118a8', 'separate', 52656371,3554473332,12195319951,8),
    ('SQBN', '30', 419, 'MSFO', '3db4e8ef-1933-4b9a-add1-62ec2dcd1581', 'c58f129faedc14810b23be4e58c738ceeec966330d56ba87e92b3f6d287c7d34', 'consolidated',3996898,84800168,97184401,14),
])
def test_bank_ratios_can_show_independent_audited_annual(monkeypatch,tmp_path,ticker,org,parent,category,slug,sha,scope,net,opening,closing,page):
    from financial_ingestion import store, disclosures, documents
    from server.terminal import bank_ratios
    import sector_report_service, issuer_financials
    monkeypatch.setenv('CATALOG_DB_PATH',str(tmp_path/'catalog.db'))
    monkeypatch.setenv('FINANCIAL_ARTIFACT_DIR',str(tmp_path))
    monkeypatch.setattr(issuer_financials,'resolve_issuer',lambda t:{'ticker':t,'id':org})
    monkeypatch.setattr(sector_report_service,'sector_report',lambda *a,**k:{'status':'quality_blocked'})
    field,folder=('audition_result_report','audit_conclusion') if category=='Audition' else ('int_report','int_report')
    url=f'https://openinfo.uz/media/{folder}/{slug}.pdf'
    api_path=f'/reports/bank/annual/{parent}/'
    # Metadata recorded by disclosure discovery on the approved parent filing.
    parent_sha={'GRBK':'4549607e38506e5d4b337f702213101e55cba4e220faeb2ada2149816548c77d',
                'OCBK':'949a663a3a538f483824fffd67df1244f032a40a95be437d3b192ffaf3949050',
                'SQBN':'61f1f101a37a144ff28935c46f08e4186bd346191654878ba813a8cfbdeddce5'}[ticker]
    meta={'attachment_field':field,'disclosure_id':str(parent),'disclosure_sha256':parent_sha,
          'source_api_url':'https://new-api.openinfo.uz/api/v2'+api_path,'report_form':category}
    def read(period='2025'):
        row=dict(kind='bank',period=period,assets=100,net_profit=1)
        return bank_ratios.enrich(ticker,row,'NSBU','separate')
    with store.transaction() as c:
        disclosures.remember(c,ticker=ticker,org_id=org,report_id=parent,org_type='bank')
        c.execute('UPDATE ingest_disclosures SET attachments_json=? WHERE org_id=?',
                  (store.encoded([dict(url=url,category=category,metadata=meta)]),org))
        source=documents.register(c,org_id=org,ticker=ticker,url=url,category=category,processor='test',metadata=meta)
    assert not read().get('other_filing_metrics')
    monkeypatch.setattr(documents,'archive',lambda payload:(sha,'example.pdf'))
    documents.fetch_job(store.claim(stages=('FETCH',),source_id=source),'test',fetch=lambda _:b'%PDF-audited')
    row=read()
    assert row['nim'] is None and row['cost_of_risk'] is None
    ref=row.get('other_filing_metrics',{}).get('nim') or {}
    assert ref.get('value')==pytest.approx(net*200/(opening+closing))
    assert (ref['standard'],ref['scope'],ref['period'],ref['unit'],ref['source_url'],ref['page'])==('ifrs',scope,'2025','percent',url,page)
    loss=row['other_filing_metrics'].get('cost_of_risk')
    if ticker=='SQBN':
        from financial_ingestion.investor_eps import official_eps
        assert official_eps(org,'2025-12-31','2026-07-01','consolidated') is None
        eps=official_eps(org,'2025-12-31','2026-07-02','consolidated') or {}
        assert (eps.get('value'),eps.get('scope'),eps.get('page'),eps.get('source_url'))==(6.35,'consolidated',79,url)
        assert loss['value']==pytest.approx(1116391*200/(66757912+66475832))
    else:
        assert loss is None
    if ticker=='OCBK':
        from financial_ingestion.investor_eps import official_eps
        eps=official_eps(org,'2025-12-31','2026-07-03','separate') or {}
        assert (eps.get('value'),eps.get('scope'),eps.get('page'),eps.get('source_url'))==(312,'separate',8,url)
    assert not read('2024').get('other_filing_metrics')
    with store.transaction() as c:
        c.execute("UPDATE ingest_disclosures SET attachments_json='[]' WHERE org_id=?", (org,))
    assert not read().get('other_filing_metrics')
