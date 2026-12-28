"""Public investor indicators retain the filing's context and share basis."""
from copy import deepcopy
import json
from pathlib import Path

import pytest

import sector_report_service as service
from financial_columns import source_store


@pytest.fixture(autouse=True)
def old_calculation(monkeypatch):
    """The annual-pace P/E exists only while the old calculation is on."""
    from catalogue import switches
    monkeypatch.setattr(switches, 'unified', lambda: False)


REPORT = json.loads((Path(__file__).parent / 'fixtures/sector_ui_report.json').read_text())
NEW = {'operating_margin', 'interest_debt_to_equity', 'price_to_book', 'eps_basic'}


@pytest.fixture
def report(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [])
    return deepcopy(REPORT)


def metrics(report):
    return {r['metric_code']: r for r in service.public_report(report)['ratios']}


@pytest.mark.parametrize(('preferred_capital', 'ordinary_only', 'valid'), [
    ('0', True, True), ('0', False, False), ('584000', True, False), ('584000', False, True),
])
def test_davr_bank_disclosed_ordinary_shares_match_filed_class_capital(
        tmp_path, monkeypatch, preferred_capital, ordinary_only, valid):
    from financial_columns import share_disclosures
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'davr-shares.db'))
    basis = dict(issuer_id='26', ticker='DRBK', isin='UZ7050240009',
                 period_start='2026-01-01', period_end='2026-09-30', scope='separate',
                 source_url='https://new-api.openinfo.uz/api/v2/reports/bank/quarter/1336/',
                 source_standard='NSBU', unit='shares', ordinary_shares='100000000',
                 ordinary_only_at_end=ordinary_only,
                 class_capital_thousand={'ordinary_share_capital': '500000000',
                                         'preferred_share_capital': preferred_capital},
                 source_lines={'ordinary_shares': '100 million voting shares at full quorum.',
                               'ordinary_only_at_end': 'The quarterly filing identifies each class.',
                               'class_capital_thousand': 'Separate bank balance sheet, rows 26a and 26b.'})
    if valid:
        share_disclosures.record(basis, actor='test', reason='Reviewed class composition')
        stored = share_disclosures.read('26', 'DRBK', '2026-09-30', 'separate')
        assert stored['class_capital_thousand'] == basis['class_capital_thousand']
    elif ordinary_only:
        share_disclosures.record(basis, actor='test', reason='Conflicting class composition')
        assert share_disclosures.read('26', 'DRBK', '2026-09-30', 'separate') is None
    else:
        with pytest.raises(ValueError, match='class capital'):
            share_disclosures.record(basis, actor='test', reason='Inconsistent class evidence')


def test_hmkb_published_ifrs_eps_appears_in_bank_report_only_for_its_scope(report, monkeypatch):
    from financial_analysis import report_investor_metrics as subject
    report.update(standard='ifrs', scope='consolidated', period='2025', financial_as_of='2025-12-31')
    report['issuer'].update(id='8', ticker='HMKB', name='Hamkorbank', organization_type='bank')
    report['verified_facts'] = [dict(metric_code='net_income', value=1786756000, period='2025',
        unit_normalized='thousand UZS', verification_status='verified')]
    base = dict(issuer_id='8', standard='MSFO', scope='consolidated', period_start='2025-01-01',
                period_end='2025-12-31', quality='valid', role='PRIMARY', source_version='published',
                source_url='https://openinfo.uz/media/msfo/ba173c49-969f-48b2-8657-64d386332c52.pdf')
    monkeypatch.setattr(subject, '_load', lambda r: [dict(base, metric_id='net_income', value='1786756000',unit='UZS_thousand'),
        dict(base, metric_id='eps_basic', value='14.22', unit='UZS_per_share')])
    out = metrics(report)
    assert out['eps_basic']['value'] == 14.22
    assert out['book_value_per_share']['missing_inputs'] == ['common_equity','ordinary_shares']
    assert 'operating_margin' not in out and 'ebit' not in out
    report['scope'] = 'separate'
    assert metrics(report).get('eps_basic', {}).get('value') is None


@pytest.mark.parametrize('published,shown,source_unit', [
    ('2026-05-07',True,'UZS_per_share'), ('2027-05-07',False,None), ('',False,None),
    ('2026-05-07',False,'USD_per_share')])
def test_hmkb_separate_report_links_other_published_basis_without_substituting_eps(report, monkeypatch, published, shown, source_unit):
    from financial_ingestion import investor_eps, publication
    from financial_analysis import report_investor_metrics as subject
    import issuer_financials
    report.update(scope='separate',standard='nsbu',period='2026Q3',financial_as_of='2026-09-30')
    report['issuer'].update(id='8',ticker='HMKB',organization_type='bank',name='Hamkorbank')
    report['instrument']={'instrument_type':'ordinary_share','valuation_as_of':'2026-11-20'}
    url='https://openinfo.uz/media/msfo/ba173c49-969f-48b2-8657-64d386332c52.pdf'
    snapshot={'org_id':'8','scope':'consolidated','period_end':'2025-12-31','payload':{
        'classification':{'role':'PRIMARY'}, 'source':{'pdf_url':url,'source_published_at':published},
        'source_rows':[{'metric_id':'eps_basic'}]}}
    monkeypatch.setattr(publication,'snapshots',lambda ticker,scope: [snapshot] if scope=='consolidated' else [])
    monkeypatch.setattr(issuer_financials,'resolve_issuer',lambda ticker: report['issuer'])
    monkeypatch.setattr(subject,'_metrics_at',lambda *a:[{'metric_code':'eps_basic','value':14.22,'unit':'UZS_per_share',
        'verification_status':'verified','components':[{'metric_id':'eps_basic','source_url':url,'page':48}]}])
    direct = {'standard':'ifrs','scope':'consolidated','period':'2025','value':14.22,'unit':source_unit,
              'source_url':url,'page':48} if source_unit else None
    monkeypatch.setattr(investor_eps,'official_eps',lambda *args: direct)
    eps=metrics(report)['eps_basic']
    assert eps['value'] is None and not eps.get('last_verified')
    if shown:
        assert eps['other_filing']=={'standard':'ifrs','scope':'consolidated','period':'2025','value':14.22,
                                     'unit':'UZS_per_share','source_url':url,'page':48}
    else:
        assert not eps.get('other_filing')


def test_verified_older_eps_survives_a_newer_filing_without_usable_eps(report, monkeypatch):
    from financial_ingestion import investor_eps, publication
    from financial_analysis import report_investor_metrics as subject
    import issuer_financials
    report.update(standard='nsbu', scope='separate', period='2027Q3', financial_as_of='2027-09-30')
    report['instrument'] = {'valuation_as_of':'2027-11-20'}
    report['issuer'].update(id='8',ticker='HMKB')
    old = {'standard':'ifrs','scope':'consolidated','period':'2025','value':14.22,'unit':'UZS_per_share',
           'source_url':'https://openinfo.uz/media/msfo/ba173c49-969f-48b2-8657-64d386332c52.pdf','page':48}
    snapshot = {'org_id':'8','period_end':'2026-12-31','payload':{
        'classification':{'role':'PRIMARY'}, 'source':{'source_published_at':'2027-05-07',
        'pdf_url':'https://openinfo.uz/media/msfo/newer-example.pdf'},
        'source_rows':[{'metric_id':'eps_basic'}]}}
    monkeypatch.setattr(publication,'snapshots',lambda ticker,scope: [snapshot] if scope=='consolidated' else [])
    monkeypatch.setattr(investor_eps,'official_eps',lambda *args: old)
    monkeypatch.setattr(issuer_financials,'resolve_issuer',lambda ticker: report['issuer'])
    monkeypatch.setattr(subject,'_metrics_at',lambda *args: [])
    assert subject._published_ifrs_eps(report) == old


@pytest.mark.parametrize('treasury', [0, 100])
def test_abkz_charter_and_filing_verify_september_book_value(report, monkeypatch, treasury):
    report.update(period='2026Q3', financial_as_of='2026-09-30')
    report['issuer'].update(id='78', ticker='ABKZ', name='Andijon biokimyo zavodi')
    report['verified_facts'] = [dict(metric_code=k, value=v, period='2026Q3',
                                     unit_normalized='thousand UZS', verification_status='verified')
                                for k,v in [('total_assets',136766523), ('total_equity',94790492), ('net_income',6317281)]]
    rows = source_rows(report, share_capital=24070520, treasury_shares=treasury)
    inject(monkeypatch, [{**r, 'period_end':'2026-09-30', 'period_start':'2026-09-30'} for r in rows])
    out = metrics(report)
    book = out['book_value_per_share']
    assert book['name_ru'] == 'Балансовая стоимость на акцию, сум'
    if treasury:
        assert book['value'] is None
        assert 'eps_closing_estimate' not in out
        return
    assert book['value'] == pytest.approx(16051.42049847)
    assert out.get('eps_closing_estimate', {}).get('value') == pytest.approx(6317281 * 1000 / 5905427)
    assert book['denominator_value'] == 5905427
    assert book['share_disclosure_url'].startswith('https://www.uzse.uz/')
    assert out['eps_basic']['value'] is None


@pytest.mark.parametrize('ticker,org,isin,assets,capital,equity,shares,close,end,quote_date,profit', [
    ('JASM','246','UZ7012450001',89023233,1633137,28727827,1633137,29900,'2026-09-30','2026-11-20', 686490.00),
    ('URTS','717','UZ7043200003',11634794983,236119023,655186849,374792100,12800,'2026-09-30','2026-11-20', 341732031.00),
    ('UQEQ','310','UZ7042540003',272964704,12020645,125703243,2404129,75000,'2026-09-30','2026-11-20', 37926448.00),
    ('METQ','733','UZ7035230000',328182245,7348680,73082687,2041300,46000,'2026-09-30','2026-11-20', 18818212.00),
    ('NGQS', '220', 'UZ7042650000', 68735128, 1381950, 26628768, 2763900, 40000.0, '2026-09-30', '2026-11-20', 572969.00),
    ('ORGS', '611', 'UZ7023070004', 6091071, 666680, 4445874, 666680, 15344.0, '2026-09-30', '2026-11-20', -122789.00),
    ('UTYK', '528', 'UZ7051720009', 368765363, 3366271, 259556509, 3366271, 430000.0, '2026-09-30', '2026-11-19', 72466876.00),
    ('UZML', '576', 'UZ7055630006', 1528542.65, 2044500, 1201672.4, 1500000, 36000.0, '2026-09-30', '2026-11-12', -375875.10),
    ('UZPN', '150', 'UZ7005950009', 40248388, 718029, 33317900, 8447400, 20260.82, '2026-09-30', '2026-11-20', 2004655.00),
    ('TMYS', '888', 'UZ7057480012', 336941260.26, 85300000, 137842877.24, 85300000, 1500, '2026-09-30', '2026-11-20', 22900976.18),
    ('BTRL', '540', 'UZ7052610001', 15287949, 4453008, 12482897, 4453008, 10000, '2026-09-30', '2026-11-20', 840680),
    ('CBSK', '633', 'UZ7038380000', 225240792, 87879167, 185183885.97, 87879167190, 4.08, '2026-09-30', '2026-11-20', 33451374),
    ('EQQU', '553', 'UZ7007130006', 514944889, 814485, 135688717, 162897, 313000, '2026-09-30', '2026-10-06', 23388158.38),
    ('TGPG', '650', 'UZ7036730008', 4544259.92, 1362078.73, -644511.21, 541582, 75000, '2026-09-30', '2026-11-20', -7065101.05),
    ('UVGT', '731', 'UZ7051840005', 58029303, 2968227, 6458051, 2968227, 85999, '2026-09-30', '2026-11-20', 903729),
    ('OHDN', '379', 'UZ7023190000', 321754324, 1925938, 72770980, 6419794, 7010, '2026-09-30', '2026-11-20', 2229913),
    ('MXUS', '522', 'UZ7012480008', 14213281, 3148983, 12111110, 6297967, None, '2025-09-30', None, None),
])
def test_september_ordinary_book_value_and_price(report, monkeypatch, ticker, org, isin, assets, capital, equity, shares, close, end, quote_date, profit):
    period = end[:4] + 'Q3'
    report.update(period=period, financial_as_of=end)
    report['issuer'].update(id=org, ticker=ticker)
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period=period, unit_normalized='thousand UZS',
             verification_status='verified')
        for key, value in [('total_assets', assets), ('total_equity', equity), ('net_income', profit)] if value is not None
    ]
    rows = source_rows(report, share_capital=capital, treasury_shares=0)
    inject(monkeypatch, [{**r, 'period_start':end, 'period_end':end} for r in rows])
    report['instrument'] = {'instrument_type':'ordinary_share', 'isin':isin,
                            'ticker':ticker, 'last_price':close, 'market_as_of':quote_date,
                            'valuation_as_of':'2026-11-20', 'freshness':{'status':'fresh'}}
    out = metrics(report)
    book = equity * 1000 / shares
    assert out['book_value_per_share']['value'] == pytest.approx(book)
    assert out['price_to_book']['value'] == (pytest.approx(close / book) if close is not None and book > 0 else None)
    assert out['eps_basic']['value'] is None
    estimate = out.get('eps_closing_estimate', {})
    if end == '2026-09-30':
        assert estimate.get('value') == pytest.approx(profit * 1000 / shares)
        assert estimate['calculation_status'] == 'approximate'
    else:
        assert estimate.get('value') is None


def test_odmp_q3_eps_restates_the_four_for_one_bonus_issue(report, monkeypatch):
    report.update(period='2026Q3', financial_as_of='2026-09-30', scope='separate', standard='nsbu')
    report['issuer'].update(id='538', ticker='ODMP')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS',
             verification_status='verified')
        for key, value in [('total_assets', 15659261.18), ('total_equity', 13088674.11), ('net_income', -288401.40)]
    ]
    rows = source_rows(report, share_capital=3159520, treasury_shares=0)
    inject(monkeypatch, [{**r, 'period_start':'2026-09-30', 'period_end':'2026-09-30'} for r in rows])
    result = metrics(report)
    restated = 1263808 * (1 + 4)
    assert result['eps_basic']['value'] == pytest.approx(-288401400 / restated)
    assert result['book_value_per_share']['value'] == pytest.approx(13088674110 / restated)
    assert 'eps_closing_estimate' not in result


@pytest.mark.parametrize('ticker,org,assets,equity,profit,shares,capital', [
    ('UTYK', '528', 320913944, 222803659, 118876555, 3366271, {'share_capital':3366271, 'treasury_shares':0}),
    ('BTRL', '540', 20968863, 12305816, 1311727, 4453008, {'share_capital': 4453008, 'treasury_shares': 0}),
    ('CBSK', '633', 202075369, 184642814, 41719485, 87879167190, {'share_capital': 87879167, 'treasury_shares': 0}),
    ('TGPG', '650', 8312319.05, 6670433.53, 611457.53, 541582, {'share_capital': 1362078.73, 'treasury_shares': 0}),
    ('UVGT', '731', 43923520, 6013212, 1604155.03, 2968227, {'share_capital': 2968227, 'treasury_shares': 0}),
    ('OHDN', '379', 207936734, 65041662, 4306516, 6419794, {'share_capital':1925938, 'treasury_shares':0}),
    ('TGBK', '815', 7100122903, 1358068453, 54856400, 229800000, {}),
])
def test_annual_eps_uses_the_verified_weighted_ordinary_share_count(report, monkeypatch, ticker, org, assets, equity, profit, shares, capital):
    report.update(period='2025', financial_as_of='2025-12-31', scope='separate', standard='nsbu')
    report['issuer'].update(id=org, ticker=ticker)
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2025', unit_normalized='thousand UZS',
             verification_status='verified')
        for key, value in [('total_assets', assets), ('total_equity', equity), ('net_income', profit)]
    ]
    rows = source_rows(report, **capital)
    inject(monkeypatch, [{**r, 'period_start':'2025-12-31', 'period_end':'2025-12-31'} for r in rows])
    annual = metrics(report)
    assert annual['eps_basic']['value'] == pytest.approx(profit * 1000 / shares)
    assert 'eps_closing_estimate' not in annual


@pytest.mark.parametrize('ordinary_capital,preferred_capital,expected', [
    (542157347, 21600, True), (602399453, 21600, False), (542157347, 20000, False),
])
def test_ipky_q3_values_ordinary_shares_after_cancellation(report, monkeypatch, ordinary_capital, preferred_capital, expected):
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='28', ticker='IPKY', organization_type='bank')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS',
             verification_status='verified')
        for key, value in [('total_assets', 40078085831), ('total_equity', 4758374715), ('net_income', 821796398)]
    ]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7039920002', last_price=344,
                                market_as_of='2026-11-20', freshness={'status':'fresh'})
    rows = source_rows(report, share_capital=542178947, ordinary_share_capital=ordinary_capital,
                       preferred_share_capital=preferred_capital)
    inject(monkeypatch, [{**row, 'period_start':end, 'period_end':end} for row in rows])
    result = metrics(report)
    book = (4758374715 * 1000 - 2160000 * 10) / 54215734738
    assert result['book_value_per_share']['value'] == (pytest.approx(book) if expected else None)
    assert result['price_to_book']['value'] == (pytest.approx(344 / book) if expected else None)
    assert result['eps_basic']['value'] is None
    assert result.get('eps_closing_estimate', {}).get('value') is None
    if expected:
        parts = result['book_value_per_share']['components']
        assert {'preferred_equity_claim', 'ordinary_share_capital', 'preferred_share_capital'} <= {
            c.get('metric_id') for c in parts}


@pytest.mark.parametrize('ordinary_capital,preferred_capital,expected', [
    (5688010260, 1073250, True), (4977010260, 1073250, False), (5688010260, 1000000, False),
])
def test_brbn_q3_book_value_uses_balance_share_count_with_charter_note(report, monkeypatch, ordinary_capital, preferred_capital, expected):
    # The 30.09.2026 balance, the 03.09.2026 vote and the exchange registry give
    # 47,698,199,248 ordinary shares; a charter registered 14.08.2026 says
    # 41,744,320,841. The reviewed count is used and the conflict is shown.
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='23', ticker='BRBN', organization_type='bank')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS',
             verification_status='verified')
        for key, value in [('total_assets', 40981055277), ('total_equity', 5541146264), ('net_income', 259579809)]
    ]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7018790004', last_price=84.06,
                                market_as_of='2026-12-07', freshness={'status': 'fresh'})
    rows = source_rows(report, share_capital=5689083510, ordinary_share_capital=ordinary_capital,
                       preferred_share_capital=preferred_capital)
    inject(monkeypatch, [{**row, 'period_start': end, 'period_end': end} for row in rows])
    result = metrics(report)
    book = (5541146264 * 1000 - 9000000 * 119.25) / 47698199248
    bvps = result['book_value_per_share']
    assert bvps['value'] == (pytest.approx(book) if expected else None)
    assert result['price_to_book']['value'] == (pytest.approx(84.06 / book) if expected else None)
    assert result['eps_basic']['value'] is None
    assert result.get('pe_annualized', {}).get('value') is None
    if expected:
        assert round(bvps['value'], 2) == 116.15
        assert {'preferred_equity_claim', 'ordinary_share_capital', 'preferred_share_capital'} <= {
            c.get('metric_id') for c in bvps['components']}
        for row in (bvps, result['price_to_book']):
            assert '41 744 320 841' in row['note_ru'] and '41 744 320 841' in row['note_en'] and row['note_uz']
    else:
        assert 'note_ru' not in bvps


def test_share_disclosure_count_caveat_needs_all_languages_and_evidence():
    from financial_columns import share_disclosures
    base = {'issuer_id': '1', 'ticker': 'TEST', 'period_start': '2026-09-30', 'period_end': '2026-09-30',
            'scope': 'separate', 'source_url': 'https://openinfo.uz/x', 'source_standard': 'NSBU', 'unit': 'shares',
            'ordinary_shares': '100', 'source_lines': {'ordinary_shares': 'count', 'count_caveat': 'conflict'}}
    ok = share_disclosures._validate({**base, 'count_caveat': {'ru': 'а', 'uz': 'b', 'en': 'c'}})
    assert ok['count_caveat'] == {'ru': 'а', 'uz': 'b', 'en': 'c'}
    for bad in ({'ru': 'а', 'uz': 'b'}, {'ru': 'а', 'uz': 'b', 'en': ' '}, 'text'):
        with pytest.raises(ValueError):
            share_disclosures._validate({**base, 'count_caveat': bad})
    with pytest.raises(ValueError):
        share_disclosures._validate({**base, 'count_caveat': {'ru': 'а', 'uz': 'b', 'en': 'c'},
                                     'source_lines': {'ordinary_shares': 'count'}})


def exchange_registry(monkeypatch, **classes):
    from catalogue import market_store
    monkeypatch.setattr(market_store, '_share_registry', lambda: {k: dict(v) for k, v in classes.items()})


def exchange_report(report, *, ticker='ZZTQ', org='9001', end='2026-09-30', organization_type='non_financial'):
    period = end[:4] + 'Q3'
    report.update(period=period, financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id=org, ticker=ticker, organization_type=organization_type)
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period=period, unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 900000), ('total_equity', 600000), ('net_income', 45000)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7099990001', ticker=ticker,
                                last_price=1500, market_as_of='2026-11-20', freshness={'status': 'fresh'})
    return report


@pytest.mark.parametrize('case', ['match', 'capital_mismatch', 'treasury', 'count_before_report',
                                  'share_action', 'other_isin', 'no_entry'])
def test_exchange_count_fills_per_share_ratios_only_when_it_matches_filed_capital(report, monkeypatch, case):
    # Without a reviewed disclosure, an exchange count is used only when
    # shares × par equals the capital the issuer itself filed on that date.
    from types import SimpleNamespace
    import corporate_actions
    exchange_report(report)
    entry = dict(isin='UZ7099990001', shares=400000, par=1000, as_of='2026-10-07',
                 source='https://www.uzse.uz/isu_infos/UZ7099990001/detail?locale=ru')
    capital, treasury = 400000, 0
    if case == 'capital_mismatch':
        capital = 420000
    elif case == 'treasury':
        treasury = 50
    elif case == 'count_before_report':
        entry['as_of'] = '2026-09-29'
    elif case == 'other_isin':
        entry['isin'] = 'UZ7099980002'
    elif case == 'share_action':
        action = SimpleNamespace(ex_date='2026-10-01', ratio=2, kind='split', source='https://openinfo.uz/x')
        monkeypatch.setattr(corporate_actions, 'actions_for', lambda t: (action,) if t == 'ZZTQ' else ())
    exchange_registry(monkeypatch, **({} if case == 'no_entry' else {'ZZTQ': entry}))
    rows = source_rows(report, share_capital=capital, treasury_shares=treasury)
    inject(monkeypatch, [{**r, 'period_start': '2026-09-30', 'period_end': '2026-09-30'} for r in rows])
    out = metrics(report)
    book = out['book_value_per_share']
    if case == 'match':
        assert book['value'] == pytest.approx(600000 * 1000 / 400000)
        assert out['price_to_book']['value'] == pytest.approx(1500 / 1500)
        assert book['share_disclosure_url'] == entry['source']
        # A count at the reporting date says nothing about the classes earlier
        # in the period, so no earnings figure rests on it alone.
        assert 'eps_closing_estimate' not in out
        assert out['eps_basic']['value'] is None
        assert out['eps_basic']['closing_share_count_verified'] is True
    else:
        assert book['value'] is None
        assert 'ordinary_shares' in book['missing_inputs']
        assert out['price_to_book']['value'] is None
        assert 'eps_closing_estimate' not in out


@pytest.mark.parametrize('opening_capital,eps', [(400000, True), (380000, False)])
def test_exchange_count_is_the_weighted_average_only_when_capital_held_all_year(report, monkeypatch, opening_capital, eps):
    exchange_report(report)
    exchange_registry(monkeypatch, ZZTQ=dict(isin='UZ7099990001', shares=400000, par=1000, as_of='2026-10-07',
                                             source='uzse isu_infos detail'))
    rows = [{**r, 'period_start': '2026-09-30', 'period_end': '2026-09-30'}
            for r in source_rows(report, share_capital=400000, treasury_shares=0)]
    rows += [{**r, 'period_start': '2025-12-31', 'period_end': '2025-12-31', 'role': 'COMPARATIVE'}
             for r in source_rows(report, share_capital=opening_capital, treasury_shares=0) if r['metric_id'] in
             {'share_capital', 'treasury_shares'}]
    inject(monkeypatch, rows)
    out = metrics(report)
    assert out['book_value_per_share']['value'] == pytest.approx(1500)
    assert out['book_value_per_share']['share_disclosure_url'] == 'https://www.uzse.uz/isu_infos/UZ7099990001/detail?locale=ru'
    assert out['eps_basic']['value'] == (pytest.approx(45000 * 1000 / 400000) if eps else None)


@pytest.mark.parametrize('case', ['two_classes', 'class_mismatch', 'single_class'])
def test_bank_exchange_counts_reconcile_class_capital_and_preferred_still_needs_terms(report, monkeypatch, case):
    exchange_report(report, ticker='ZZBK', org='9002', organization_type='bank')
    ordinary = dict(isin='UZ7099990001', shares=4000000, par=100, as_of='2026-10-07', source='uzse isu_infos detail')
    preferred = dict(isin='UZ709999K011', shares=50000, par=100, as_of='2026-10-07', source='uzse isu_infos detail')
    classes = {'ZZBK': ordinary} if case == 'single_class' else {'ZZBK': ordinary, 'ZZBKP': preferred}
    exchange_registry(monkeypatch, **classes)
    lines = dict(share_capital=405000, ordinary_share_capital=400000, preferred_share_capital=5000)
    if case == 'class_mismatch':
        lines.update(ordinary_share_capital=390000, preferred_share_capital=15000)
    if case == 'single_class':
        lines.update(share_capital=400000, preferred_share_capital=0)
    rows = source_rows(report, **lines)
    inject(monkeypatch, [{**r, 'period_start': '2026-09-30', 'period_end': '2026-09-30'} for r in rows])
    out = metrics(report)
    book = out['book_value_per_share']
    if case == 'single_class':
        assert book['value'] == pytest.approx(600000 * 1000 / 4000000)
        assert {'ordinary_share_capital', 'preferred_share_capital'} <= {c.get('metric_id') for c in book['components']}
        return
    # A preferred class's claim on equity is not assumed from the count alone.
    assert book['value'] is None
    assert book['missing_inputs'] == (['common_equity'] if case == 'two_classes' else ['common_equity', 'ordinary_shares'])


def test_tgmq_q3_uses_exchange_count_matching_line_410_all_year(report, monkeypatch):
    # Openinfo report 19198 (Q3 2026): line 410 is 615 769 thousand UZS at the
    # start and end of the year, line 440 is 0; the exchange lists 615 769
    # shares at par 1 000. Equity is negative, so P/B does not apply.
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='737', ticker='TGMQ', organization_type='non_financial', sector='construction')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 159716360), ('total_equity', -27053601), ('net_income', -12508126)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7035630001', ticker='TGMQ',
                                last_price=20000, market_as_of='2026-11-20', freshness={'status': 'stale'})
    rows = [{**r, 'period_start': end, 'period_end': end}
            for r in source_rows(report, share_capital=615769, treasury_shares=0)]
    rows += [{**r, 'period_start': '2025-12-31', 'period_end': '2025-12-31', 'role': 'COMPARATIVE'}
             for r in source_rows(report, share_capital=615769, treasury_shares=0)
             if r['metric_id'] in {'share_capital', 'treasury_shares'}]
    inject(monkeypatch, rows)
    out = metrics(report)
    assert out['book_value_per_share']['value'] == pytest.approx(-27053601000 / 615769)
    assert out['price_to_book']['value'] is None
    assert out['price_to_book']['calculation_status'] == 'not_applicable'
    assert out['eps_basic']['value'] == pytest.approx(-12508126000 / 615769)


def test_reviewed_share_disclosure_is_never_replaced_by_an_exchange_count(report, monkeypatch):
    from financial_analysis import report_investor_metrics as subject
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='23', ticker='BRBN', organization_type='bank')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 40981055277), ('total_equity', 5541146264), ('net_income', 259579809)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7018790004', last_price=84.06,
                                market_as_of='2026-12-07', freshness={'status': 'fresh'})
    calls = []
    monkeypatch.setattr(subject, 'derived_basis', lambda *a, **kw: calls.append(a) or None, raising=False)
    rows = source_rows(report, share_capital=5689083510, ordinary_share_capital=5688010260, preferred_share_capital=1073250)
    inject(monkeypatch, [{**row, 'period_start': end, 'period_end': end} for row in rows])
    out = metrics(report)
    assert round(out['book_value_per_share']['value'], 2) == 116.15
    assert calls == []


def exchange_listings(monkeypatch, **rows):
    from catalogue import market_store
    monkeypatch.setattr(market_store, 'get_all_listings', lambda: {k: dict(v) for k, v in rows.items()})


UNAVAILABLE = {'six_times': 'CAPITAL_GAP', 'count_before_report': 'COUNT_BEFORE_REPORT',
               'share_action': 'SHARE_ACTION_AFTER_REPORT', 'treasury': 'OWN_SHARES', 'no_count': 'NO_EXCHANGE_COUNT',
               'preferred_without_count': 'COUNT_INCOMPLETE'}


@pytest.mark.parametrize('case', ['near_match', 'exact_match', 'small_treasury', 'six_times', 'count_before_report',
                                  'share_action', 'treasury', 'preferred_without_count', 'preferred_instrument', 'no_count'])
def test_unconfirmed_share_count_gives_marked_estimates_beside_empty_confirmed_values(report, monkeypatch, case):
    # A listed share count that is close to, but not proven by, the filed
    # capital gives estimates. The confirmed value stays empty, so nothing
    # that reads confirmed values (screener, history) ever sees an estimate.
    from types import SimpleNamespace
    import corporate_actions
    exchange_report(report)
    exchange_registry(monkeypatch)
    listing = dict(ticker='ZZTQ', isin='UZ7099990001', shares_outstanding=400000, nominal=1000,
                   updated_at='2026-11-20 08:00:00')
    capital, treasury = {'exact_match': 400000, 'six_times': 2400000}.get(case, 408000), 0
    if case == 'count_before_report':
        listing['updated_at'] = '2026-09-29 08:00:00'
    elif case == 'share_action':
        action = SimpleNamespace(ex_date='2026-10-01', ratio=2, kind='split', source='https://openinfo.uz/x')
        monkeypatch.setattr(corporate_actions, 'actions_for', lambda t: (action,) if t == 'ZZTQ' else ())
    elif case == 'treasury':
        # 2.5 % of the registered capital held back: too much to ignore.
        treasury = 10000
    elif case == 'small_treasury':
        treasury = 50
    elif case == 'preferred_instrument':
        report['instrument']['instrument_type'] = 'preferred_share'
    listings = {} if case == 'no_count' else {'ZZTQ': listing}
    if case == 'preferred_without_count':
        # A company's preferred class can only be valued from its listed count.
        listings['ZZTQP'] = dict(ticker='ZZTQP', isin='UZ709999K011', shares_outstanding=None, nominal=1000,
                                 updated_at='2026-11-20 08:00:00')
    exchange_listings(monkeypatch, **listings)
    rows = source_rows(report, share_capital=capital, treasury_shares=treasury)
    inject(monkeypatch, [{**r, 'period_start': '2026-09-30', 'period_end': '2026-09-30'} for r in rows])
    out = metrics(report)
    codes = ('book_value_per_share', 'price_to_book', 'eps_basic', 'pe_annualized')
    for code in codes:
        assert out[code]['value'] is None
    if case not in {'near_match', 'exact_match', 'small_treasury'}:
        for code in codes:
            assert 'estimate' not in out[code]
        # The reason an estimate is missing is recorded for review.
        for code in ('book_value_per_share', 'eps_basic'):
            assert out[code].get('estimate_unavailable') == UNAVAILABLE.get(case)
        return
    assert 'estimate_unavailable' not in out['book_value_per_share']
    book, pb, eps, pe = (out[code]['estimate'] for code in codes)
    assert book['value'] == pytest.approx(600000 * 1000 / 400000)
    assert pb['value'] == pytest.approx(1500 / 1500)
    assert eps['value'] == pytest.approx(45000 * 1000 / 400000)
    assert pe['value'] == pytest.approx(1500 / (45000 * 1000 / 400000 * 12 / 9))
    assert book['source_url'] == 'https://www.uzse.uz/isu_infos/UZ7099990001/detail?locale=ru'
    assert '400 000' in book['note_ru'] and '20.11.2026' in book['note_ru'] and book['note_uz'] and book['note_en']
    assert ('2,0 %' in book['note_ru']) is (case != 'exact_match')
    assert 'конец периода' in eps['note_ru']
    assert ('строка 440' in book['note_ru'] and 'строка 440' in eps['note_ru']) is (case == 'small_treasury')
    assert 'eps_closing_estimate' not in out


@pytest.mark.parametrize('filed_preferred', [True, False])
def test_bank_estimate_without_a_listed_preferred_count_uses_the_filed_preferred_line(report, monkeypatch, filed_preferred):
    # ORFI 2026Q3: 2 867 124 015 ordinary shares × 1 250 match line 26а, but the
    # exchange gives no count for the preferred line. A bank files its preferred
    # capital (26б), so that count is not needed.
    exchange_report(report, ticker='ZZBK', org='9002', organization_type='bank')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 19150047900), ('total_equity', 4614200455), ('net_income', 724634804)]]
    exchange_registry(monkeypatch)
    exchange_listings(monkeypatch,
                      ZZBK=dict(ticker='ZZBK', isin='UZ7099990001', shares_outstanding=2867124015, nominal=1250,
                                updated_at='2026-11-20 08:00:00'),
                      ZZBKP=dict(ticker='ZZBKP', isin='UZ709999K011', shares_outstanding=None, nominal=1250,
                                 updated_at='2026-11-20 08:00:00'))
    lines = dict(share_capital=3584405019, ordinary_share_capital=3583905019)
    if filed_preferred:
        lines['preferred_share_capital'] = 500000
    rows = source_rows(report, **lines)
    inject(monkeypatch, [{**r, 'period_start': '2026-09-30', 'period_end': '2026-09-30'} for r in rows])
    out = metrics(report)
    book, eps = out['book_value_per_share'], out['eps_basic']
    assert book['value'] is None and eps['value'] is None
    if not filed_preferred:
        assert 'estimate' not in book and book['estimate_unavailable'] == 'COUNT_INCOMPLETE'
        return
    assert book['estimate']['value'] == pytest.approx((4614200455 - 500000) * 1000 / 2867124015)
    assert 'номинал' in book['estimate']['note_ru']
    assert eps['estimate']['value'] == pytest.approx(724634804000 / 2867124015)


def test_small_own_share_holding_still_gives_an_estimate_and_says_so(report, monkeypatch):
    # UZMK 2026Q3: 593 644 242 ordinary and 151 548 393 preferred shares × 5 000
    # equal line 410 exactly; line 440 holds 985 246 of own shares (0.03 %).
    exchange_report(report)
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 9000000000), ('total_equity', 6631086040.37), ('net_income', 45000)]]
    exchange_registry(monkeypatch,
                      ZZTQ=dict(isin='UZ7099990001', shares=593644242, par=5000, as_of='2026-10-06', source='uzse isu_infos detail'),
                      ZZTQP=dict(isin='UZ709999K011', shares=151548393, par=5000, as_of='2026-10-06', source='uzse isu_infos detail'))
    exchange_listings(monkeypatch)
    rows = source_rows(report, share_capital=3725963175, treasury_shares=985246)
    inject(monkeypatch, [{**r, 'period_start': '2026-09-30', 'period_end': '2026-09-30'} for r in rows])
    book = metrics(report)['book_value_per_share']
    assert book['value'] is None
    assert book['estimate']['value'] == pytest.approx((6631086040.37 - 151548393 * 5) * 1000 / 593644242, rel=1e-9)
    assert '985 246' in book['estimate']['note_ru'] and 'строка 440' in book['estimate']['note_ru']


@pytest.mark.parametrize('ordinary_line', [400000, 300000])
def q3_report(report, *, ticker, org, organization_type, isin, facts, price, quoted):
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id=org, ticker=ticker, organization_type=organization_type)
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in facts.items()]
    report['instrument'] = dict(instrument_type='ordinary_share', isin=isin, ticker=ticker,
                                last_price=price, market_as_of=quoted, freshness={'status': 'stale'})
    return report


@pytest.mark.parametrize('ticker', ['ORFI', 'TKDM', 'OCBK'])
def test_reviewed_exchange_counts_fill_rarely_traded_issuers_q3(report, monkeypatch, ticker):
    # The stored listing rows of these rarely traded issuers carry no usable
    # count, so their counts come from the reviewed registry: the uzse.uz
    # security cards read 2026-12-10 against the Q3 2026 Openinfo.uz filings.
    #   ORFI  2 867 124 015 × 1 250 = 26а 3 583 905 019; ORFIP 400 000 × 1 250 = 26б 500 000
    #   TKDM  9 795 927 × 300 + TKDMP 61 480 × 300 = line 410 2 957 222, line 440 0
    #   OCBK  500 000 000 × 1 000 = 26а 500 000 000
    exchange_listings(monkeypatch)
    end = '2026-09-30'
    if ticker == 'ORFI':
        q3_report(report, ticker='ORFI', org='16', organization_type='bank', isin='UZ7055870008', price=573.95,
                  quoted='2021-07-27', facts={'total_assets': 19150047900, 'total_equity': 4614200455,
                                              'net_income': 724634804})
        lines = dict(share_capital=3584405019, ordinary_share_capital=3583905019, preferred_share_capital=500000)
        claim, count, equity, profit = 500000, 2867124015, 4614200455, 724634804
    elif ticker == 'TKDM':
        q3_report(report, ticker='TKDM', org='726', organization_type='non_financial', isin='UZ7026980001', price=2990,
                  quoted='2026-09-11', facts={'total_assets': 595356367, 'total_equity': 137459095,
                                              'net_income': -14659090})
        lines = dict(share_capital=2957222, treasury_shares=0)
        claim, count, equity, profit = 61480 * 300 / 1000, 9795927, 137459095, -14659090
    else:
        q3_report(report, ticker='OCBK', org='27', organization_type='bank', isin='UZ7048610008', price=47000,
                  quoted='2026-06-03', facts={'total_assets': 14620710893, 'total_equity': 1297786162,
                                              'net_income': 266360000})
        lines = dict(share_capital=500000000, ordinary_share_capital=500000000, preferred_share_capital=0)
        claim, count, equity, profit = 0, 500000000, 1297786162, 266360000
    inject(monkeypatch, [{**r, 'period_start': end, 'period_end': end} for r in source_rows(report, **lines)])
    out = metrics(report)
    book, eps = out['book_value_per_share'], out['eps_basic']
    assert 'estimate_unavailable' not in book and 'estimate_unavailable' not in eps
    shown = lambda row: row['value'] if row['value'] is not None else row['estimate']['value']
    assert shown(book) == pytest.approx((equity - claim) * 1000 / count, rel=1e-9)
    assert shown(eps) == pytest.approx(profit * 1000 / count, rel=1e-9)
    # Every price predates 30.09.2026: nothing confirmed is valued at it. The
    # last trade within a year before the reporting date gives a dated
    # estimate; ORFI's 2021 trade gives none.
    for code in ('price_to_book', 'pe_annualized'):
        assert out[code]['value'] is None
    if ticker == 'ORFI':
        assert 'estimate' not in out['price_to_book'] and 'estimate' not in out['pe_annualized']
        return
    price, day = (2990, '11.09.2026') if ticker == 'TKDM' else (47000, '03.06.2026')
    market = out['price_to_book']['estimate']
    assert market['value'] == pytest.approx(price / ((equity - claim) * 1000 / count), rel=1e-9)
    assert day in market['note_ru'] and day in market['note_en']
    if profit < 0:
        assert 'estimate' not in out['pe_annualized']
    else:
        assert out['pe_annualized']['estimate']['value'] == pytest.approx(
            price / (profit * 1000 / count * 12 / 9), rel=1e-9)


@pytest.mark.parametrize('case', ['within_year', 'year_and_a_day', 'never_traded', 'split_after_trade',
                                  'capital_changed', 'other_isin'])
def test_last_trade_before_the_reporting_date_gives_only_a_dated_estimate(report, monkeypatch, case):
    # OCBK 2026Q3: book value is confirmed (500 000 000 shares = line 26а), the
    # last trade was 03.06.2026 at 47 000, before 30.09.2026. Up to a year
    # before the reporting date such a trade values the shares as a marked
    # estimate; older, missing, split or re-capitalised quotes value nothing.
    from types import SimpleNamespace
    import corporate_actions
    from financial_analysis import report_investor_metrics as subject
    exchange_listings(monkeypatch)
    end = '2026-09-30'
    quoted = {'year_and_a_day': '2025-09-29', 'never_traded': None}.get(case, '2026-06-03')
    q3_report(report, ticker='OCBK', org='27', organization_type='bank', isin='UZ7048610008',
              price=None if case == 'never_traded' else 47000, quoted=quoted,
              facts={'total_assets': 14620710893, 'total_equity': 1297786162, 'net_income': 266360000})
    report['instrument']['freshness'] = ({'status': 'never_traded'} if case == 'never_traded'
                                         else {'status': 'very_stale', 'days_since_trade': 190})
    report['instrument']['valuation_as_of'] = '2026-12-10'
    if case == 'other_isin':
        report['instrument']['quote_isin'] = 'UZ7048610099'
    if case == 'split_after_trade':
        action = SimpleNamespace(ex_date='2026-07-01', ratio=2, kind='split', source='https://openinfo.uz/x')
        monkeypatch.setattr(corporate_actions, 'actions_for', lambda t: (action,) if t == 'OCBK' else ())
    if case == 'capital_changed':
        original = subject.calculate
        monkeypatch.setattr(subject, 'calculate', lambda r, rows, basis=None: original(
            r, rows, {**basis, 'capital_changes': [{'date': '2026-08-01'}]} if basis else basis))
    lines = dict(share_capital=500000000, ordinary_share_capital=500000000, preferred_share_capital=0)
    inject(monkeypatch, [{**r, 'period_start': end, 'period_end': end} for r in source_rows(report, **lines)])
    out = metrics(report)
    book = 1297786162 * 1000 / 500000000
    assert out['book_value_per_share']['value'] == pytest.approx(book)
    market, pace = out['price_to_book'], out['pe_annualized']
    assert market['value'] is None and pace['value'] is None
    if case != 'within_year':
        assert 'estimate' not in market and 'estimate' not in pace
        return
    assert market['estimate']['value'] == pytest.approx(47000 / book)
    assert market['estimate']['market_as_of'] == '2026-06-03'
    assert 'последней сделки 03.06.2026' in market['estimate']['note_ru']
    assert 'last trade on 03.06.2026' in market['estimate']['note_en']
    assert '03.06.2026' in market['estimate']['note_uz']
    assert pace['estimate']['value'] == pytest.approx(47000 / (266360000 * 1000 / 500000000 * 12 / 9))
    assert '03.06.2026' in pace['estimate']['note_ru']


@pytest.mark.parametrize('case', ['miqe', 'uzas', 'fresh_quote', 'old_trade', 'negative_equity'])
def test_confirmed_book_value_is_priced_at_the_last_trade_before_the_report(report, monkeypatch, case):
    # MIQE 2026Q3: book value per share is confirmed, the last trade was
    # 11.09.2026 at 2 401, before 30.09.2026. The confirmed count needs no
    # preferred line, so P/BV is that price over the confirmed book value, as
    # a dated estimate; the 30.06 P/BV stays as the older confirmed value.
    # UZAS: insurance, preferred class valued by reviewed terms, no bank 26б line.
    from financial_columns import share_disclosures
    from financial_analysis import report_investor_metrics as subject
    exchange_listings(monkeypatch)
    end = '2026-09-30'
    equity = -5000000 if case == 'negative_equity' else 6000000
    quoted = {'fresh_quote': '2026-11-20', 'old_trade': '2021-07-27'}.get(case, '2026-09-11')
    price = 178000 if case == 'uzas' else 2401
    q3_report(report, ticker='UZAS' if case == 'uzas' else 'MIQE', org='669' if case == 'uzas' else '540',
              organization_type='insurance' if case == 'uzas' else 'non_financial', isin='UZ7099990001',
              price=price, quoted=quoted, facts={'total_assets': 9000000, 'total_equity': equity, 'net_income': 450000})
    report['instrument'].update(valuation_as_of='2026-12-10',
                                freshness={'status': 'fresh' if case == 'fresh_quote' else 'stale'})
    basis = dict(issuer_id=report['issuer']['id'], ticker=report['issuer']['ticker'], isin='UZ7099990001',
                 period_start='2026-01-01', period_end=end, scope='separate', verification_status='verified',
                 source_url='https://openinfo.uz/x', source_standard='NSBU', unit='shares', ordinary_shares='3000000')
    if case == 'uzas':
        basis['preferred_liquidation'] = {'outstanding_shares': '20000', 'uzs_per_share': '3280'}
    else:
        basis['ordinary_only_at_end'] = True
    monkeypatch.setattr(share_disclosures, 'read', lambda *a, **kw: dict(basis))
    original = subject._include_history

    def with_older(report, metrics):
        original(report, metrics)
        for row in metrics:
            if row['metric_code'] == 'price_to_book':
                row['last_verified'] = {'value': 1.22, 'raw_result': '1.22', 'period_end': '2026-06-30'}
    monkeypatch.setattr(subject, '_include_history', with_older)
    inject(monkeypatch, [{**r, 'period_start': end, 'period_end': end}
                         for r in source_rows(report, share_capital=300000, treasury_shares=0)])
    out = metrics(report)
    book, market = out['book_value_per_share'], out['price_to_book']
    claim = 20000 * 3280 / 1000 if case == 'uzas' else 0
    bvps = (equity - claim) * 1000 / 3000000
    assert book['value'] == pytest.approx(bvps)
    if case == 'fresh_quote':
        assert market['value'] == pytest.approx(price / bvps) and 'estimate' not in market
        return
    assert market['value'] is None
    if case in ('old_trade', 'negative_equity'):
        assert 'estimate' not in market
        return
    estimate = market['estimate']
    assert estimate['value'] == pytest.approx(price / bvps)
    assert estimate['market_as_of'] == '2026-09-11'
    for lang in ('ru', 'uz', 'en'):
        assert '11.09.2026' in estimate[f'note_{lang}']
    assert 'обычных акций' not in estimate['note_ru']
    assert market['last_verified']['period_end'] == '2026-06-30'


NEGLIGIBLE_DAYS = ('one_share', 'one_share_no_turnover', 'three_shares', 'sane_one_share', 'small_turnover')


@pytest.mark.parametrize('case', ['one_share', 'one_share_no_turnover', 'three_shares', 'sane_one_share',
                                  'small_turnover', 'real_volume', 'ocbk_ten_shares', 'tkdm_seventy_shares',
                                  'otngk_fifty_nine_shares', 'unknown_day', 'fresh_quote'])
def test_a_negligible_trade_before_the_report_values_nothing(report, monkeypatch, case):
    # UZAS 2026Q3: the only trade on 11.09.2026 was 1 share × 178 000 UZS
    # (uzse.uz trade results, STK G1). Priced at it, P/BV came out ≈ 42,9 and
    # the annual-pace P/E ≈ 1 204. A trade that small says nothing about the
    # company, so it does not value the shares even as an estimate.
    # A handful of shares never counts (UZAS 3 for 538 000, SANE 1 for 21 043),
    # but the real small deals of OCBK (10 shares, 470 000 UZS on 03.06.2026),
    # TKDM (70, 205 100) and OTNGK (59, 354 000) do, as dated estimates.
    from catalogue import market_store
    from financial_columns import share_disclosures
    exchange_listings(monkeypatch)
    end = '2026-09-30'
    quoted = '2026-11-20' if case == 'fresh_quote' else '2026-09-11'
    q3_report(report, ticker='UZAS', org='669', organization_type='insurance', isin='UZ7045570007', price=178000,
              quoted=quoted, facts={'total_assets': 540773599, 'total_equity': 137918154, 'net_income': 3682521})
    report['instrument'].update(valuation_as_of='2026-12-10',
                                freshness={'status': 'fresh' if case == 'fresh_quote' else 'stale'})
    basis = dict(issuer_id='669', ticker='UZAS', isin='UZ7045570007', period_start='2026-01-01', period_end=end,
                 scope='separate', verification_status='verified', source_url='https://openinfo.uz/x',
                 source_standard='NSBU', unit='shares', ordinary_shares='33198274',
                 preferred_liquidation={'outstanding_shares': '20000', 'uzs_per_share': '3280'})
    monkeypatch.setattr(share_disclosures, 'read', lambda *a, **kw: dict(basis))
    days = {'one_share': {'quantity': 1, 'turnover': 178000}, 'one_share_no_turnover': {'quantity': 1, 'turnover': None},
            'three_shares': {'quantity': 3, 'turnover': 538000}, 'sane_one_share': {'quantity': 1, 'turnover': 21043},
            'small_turnover': {'quantity': 500, 'turnover': 90000},
            'real_volume': {'quantity': 40, 'turnover': 7120000}, 'ocbk_ten_shares': {'quantity': 10, 'turnover': 470000},
            'tkdm_seventy_shares': {'quantity': 70, 'turnover': 205100},
            'otngk_fifty_nine_shares': {'quantity': 59, 'turnover': 354000}, 'unknown_day': None,
            'fresh_quote': {'quantity': 1, 'turnover': 178000}}
    asked = []
    monkeypatch.setattr(market_store, 'trade_day', lambda isin, day: asked.append((isin, day)) or days[case],
                        raising=False)
    inject(monkeypatch, [{**r, 'period_start': end, 'period_end': end}
                         for r in source_rows(report, share_capital=108955938.7, treasury_shares=0)])
    out = metrics(report)
    bvps = (137918154 - 20000 * 3280 / 1000) * 1000 / 33198274
    market, pace, eps = out['price_to_book'], out['pe_annualized'], out['eps_basic']
    assert out['book_value_per_share']['value'] == pytest.approx(bvps)
    assert eps['value'] is not None or eps['estimate']['value'] is not None
    if case == 'fresh_quote':
        # A trade after the reporting date is the quote itself; its size is not checked here.
        assert market['value'] == pytest.approx(178000 / bvps)
        assert asked == []
        return
    assert market['value'] is None and pace['value'] is None
    if case in NEGLIGIBLE_DAYS:
        assert asked == [('UZ7045570007', '2026-09-11')]
        assert 'estimate' not in market and 'estimate' not in pace
        assert market['prior_trade_skipped']['reason'] == 'NEGLIGIBLE_TRADE'
        assert market['prior_trade_skipped']['market_as_of'] == '2026-09-11'
        return
    assert 'prior_trade_skipped' not in market
    assert market['estimate']['value'] == pytest.approx(178000 / bvps)
    assert '11.09.2026' in market['estimate']['note_ru'] and '11.09.2026' in pace['estimate']['note_ru']


@pytest.mark.parametrize('filed_before_trade', [True, False])
def test_abkz_trade_of_may_2025_prices_the_unchanged_share_base(report, monkeypatch, filed_before_trade):
    # ABKZ 2026Q3: 5 905 427 shares at 4 076 UZS = line 410 24 070 520 thousand
    # UZS on 31.03.2025 and on 30.09.2026; last trade 20.05.2025 at 6 100
    # (uzse.uz, UZ7047650005). Without the 31.03.2025 filing on record the
    # capital at the trade is unproven and the trade prices nothing.
    from financial_columns import share_disclosures
    from financial_analysis import report_investor_metrics as subject
    exchange_listings(monkeypatch)
    end, count, equity, profit = '2026-09-30', 5905427, 94791302, 6317279
    q3_report(report, ticker='ABKZ', org='78', organization_type='non_financial', isin='UZ7047650005', price=6100,
              quoted='2025-05-20', facts={'total_assets': 120000000, 'total_equity': equity, 'net_income': profit})
    report['instrument'].update(valuation_as_of='2026-12-11', freshness={'status': 'very_stale', 'days_since_trade': 570})
    basis = dict(issuer_id='78', ticker='ABKZ', isin='UZ7047650005', period_start='2026-01-01', period_end=end,
                 scope='separate', verification_status='verified', source_url='https://openinfo.uz/x',
                 source_standard='NSBU', unit='shares', ordinary_shares=str(count), ordinary_only_at_end=True)
    monkeypatch.setattr(share_disclosures, 'read', lambda *a, **kw: dict(basis))
    original_load = subject._load

    def load(r):
        day = r['financial_as_of']
        if day == end:
            return original_load(r)
        return [dict(metric_id='share_capital', value='24070520', unit='UZS_thousand', standard='NSBU', scope='separate',
                     issuer_id='78', period_end=day, role='PRIMARY', quality='valid', source_version='filing-2025q1')
                ] if filed_before_trade and day == '2025-03-31' else []
    monkeypatch.setattr(subject, '_load', load)
    inject(monkeypatch, [{**r, 'period_start': end, 'period_end': end}
                         for r in source_rows(report, share_capital=24070520, treasury_shares=0)])
    out = metrics(report)
    bvps = equity * 1000 / count
    market, pace = out['price_to_book'], out['pe_annualized']
    assert out['book_value_per_share']['value'] == pytest.approx(bvps)
    assert market['value'] is None and pace['value'] is None
    if not filed_before_trade:
        assert 'estimate' not in market and 'estimate' not in pace
        assert market['prior_trade_skipped']['reason'] == 'CAPITAL_AT_TRADE_UNVERIFIED'
        return
    assert market['estimate']['value'] == pytest.approx(6100 / bvps)
    assert market['estimate']['value'] == pytest.approx(0.380, abs=0.001)
    assert pace['estimate']['value'] == pytest.approx(6100 / (profit * 1000 / count * 12 / 9))
    assert pace['estimate']['value'] == pytest.approx(4.277, abs=0.002)
    for row in (market, pace):
        assert 'цена последней сделки 20.05.2025, баланс на 30.09.2026' in row['estimate']['note_ru']


STALE_TRADE_SKIPS = {'capital_grew': 'CAPITAL_CHANGED_SINCE_TRADE', 'no_filing_at_trade': 'CAPITAL_AT_TRADE_UNVERIFIED',
                     'split_after_trade': 'CAPITAL_CHANGED_SINCE_TRADE', 'one_share': 'NEGLIGIBLE_TRADE',
                     'never_traded': 'NO_TRADES'}


@pytest.mark.parametrize('case', ['same_capital', 'capital_grew', 'no_filing_at_trade', 'split_after_trade',
                                  'one_share', 'after_report_very_stale', 'after_report_capital_changed',
                                  'never_traded', 'no_isin'])
def test_a_stale_trade_values_the_shares_only_while_the_share_base_is_unchanged(report, monkeypatch, case):
    # DRBK 2026Q3: last trade 31.10.2019 at 5 000, but line 26а was 100 000 000
    # thousand UZS on 30.09.2019 and 500 000 000 on 30.09.2026: that price was
    # for a bank with a fifth of today's capital. ORFI (27.07.2021) likewise.
    # Such a trade values nothing; one made while the filed capital was the
    # same as today does, as a dated estimate naming both dates. YGSY's
    # 11.09.2026 trade, after its 30.06.2025 balance, is more than 90 days old
    # and so no current quote, but it still values that balance the same way.
    from types import SimpleNamespace
    import corporate_actions
    from catalogue import market_store
    from financial_analysis import report_investor_metrics as subject
    exchange_listings(monkeypatch)
    end = '2026-09-30'
    after = case.startswith('after_report')
    unquoted = case in ('never_traded', 'no_isin')
    quoted = None if unquoted else '2026-10-15' if after else '2019-10-31'
    # no_isin: ABKZ's record carries no ISIN, so its 20.05.2025 trade on the
    # exchange is unknown here; nothing may claim that it never traded.
    q3_report(report, ticker='OCBK', org='27', organization_type='bank', isin=None if case == 'no_isin' else 'UZ7048610008',
              price=None if unquoted else 5000, quoted=quoted,
              facts={'total_assets': 14620710893, 'total_equity': 1297786162, 'net_income': 266360000})
    report['instrument']['freshness'] = ({'status': 'never_traded'} if unquoted
                                         else {'status': 'very_stale', 'days_since_trade': 56 if after else 2597})
    report['instrument']['valuation_as_of'] = '2026-12-10'
    if case == 'split_after_trade':
        action = SimpleNamespace(ex_date='2023-07-01', ratio=2, kind='split', source='https://openinfo.uz/x')
        monkeypatch.setattr(corporate_actions, 'actions_for', lambda t: (action,) if t == 'OCBK' else ())
    if case == 'after_report_capital_changed':
        original_calculate = subject.calculate
        monkeypatch.setattr(subject, 'calculate', lambda r, rows, basis=None: original_calculate(
            r, rows, {**basis, 'capital_changes': [{'date': '2026-10-01'}]} if basis else basis))
    monkeypatch.setattr(market_store, 'trade_day', lambda isin, day: (
        {'quantity': 1, 'turnover': 5000} if case == 'one_share' else {'quantity': 400, 'turnover': 2000000}),
        raising=False)
    then = {'capital_grew': 100000000, 'no_filing_at_trade': None}.get(case, 500000000)
    original_load = subject._load

    def load(r):
        day = r['financial_as_of']
        if day == end:
            return original_load(r)
        # Only the 30.09.2019 filing is on record before the trade.
        return [dict(metric_id='share_capital', value=str(then), unit='UZS_thousand', standard='NSBU', scope='separate',
                     issuer_id='27', period_end=day, role='PRIMARY', quality='valid', source_version='filing-2019')
                ] if then is not None and day == '2019-09-30' else []
    monkeypatch.setattr(subject, '_load', load)
    lines = dict(share_capital=500000000, ordinary_share_capital=500000000, preferred_share_capital=0)
    inject(monkeypatch, [{**r, 'period_start': end, 'period_end': end} for r in source_rows(report, **lines)])
    out = metrics(report)
    book = 1297786162 * 1000 / 500000000
    assert out['book_value_per_share']['value'] == pytest.approx(book)
    market, pace = out['price_to_book'], out['pe_annualized']
    assert market['value'] is None and pace['value'] is None
    if case in STALE_TRADE_SKIPS or case in ('after_report_capital_changed', 'no_isin'):
        assert 'estimate' not in market and 'estimate' not in pace
        if case == 'no_isin':
            assert 'prior_trade_skipped' not in market and 'prior_trade_skipped' not in pace
        if case in STALE_TRADE_SKIPS:
            for row in (market, pace):
                assert row['prior_trade_skipped']['reason'] == STALE_TRADE_SKIPS[case]
                assert row['prior_trade_skipped'].get('market_as_of') == quoted
        if case == 'capital_grew':
            skipped = market['prior_trade_skipped']
            assert (skipped['capital_then_as_of'], skipped['capital_then_thousand'], skipped['capital_now_thousand']) == (
                '2019-09-30', '100000000', '500000000')
        return
    day = '15.10.2026' if after else '31.10.2019'
    assert market['estimate']['value'] == pytest.approx(5000 / book)
    assert market['estimate']['market_as_of'] == quoted
    assert pace['estimate']['value'] == pytest.approx(5000 / (266360000 * 1000 / 500000000 * 12 / 9))
    for row in (market, pace):
        assert f'цена последней сделки {day}, баланс на 30.09.2026' in row['estimate']['note_ru']
        assert f'oxirgi bitim narxi {day}, balans 30.09.2026 holatiga' in row['estimate']['note_uz']
        assert f'price of the last trade on {day}, balance sheet as of 30.09.2026' in row['estimate']['note_en']
        assert 'до отчётной даты' not in row['estimate']['note_ru']
        assert 'prior_trade_skipped' not in row


@pytest.mark.parametrize('case', ['blank_440', 'components_miss_480', 'blocked_component', 'filed_440'])
def test_becm_blank_own_shares_line_counts_as_zero_only_when_the_form_adds_up(report, monkeypatch, case):
    # BECM 2026Q2 (openinfo audit xlsx of 31.07.2026, TDSheet rows 87–94): line
    # 440 is blank, as are 420, 460 and 470, and 410 684 828 + 430 164 726 013,7
    # + 450 394 771 629,7 = 480 560 182 471,4 exactly. The blank was read as an
    # unknown holding of own shares, which withheld every per-share estimate.
    end = '2026-06-30'
    report.update(period='2026Q2', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='382', ticker='BECM', organization_type='non_financial')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q2', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 687756133.2), ('total_equity', 560182471.4), ('net_income', -14732265.8)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7028450003', ticker='BECM',
                                last_price=14500, market_as_of='2026-12-10', freshness={'status': 'fresh'})
    exchange_registry(monkeypatch)
    exchange_listings(monkeypatch,
                      BECM=dict(ticker='BECM', isin='UZ7028450003', shares_outstanding=6718200, nominal=100,
                                updated_at='2026-12-10 08:00:00'),
                      BECMP=dict(ticker='BECMP', isin='UZ702845K011', shares_outstanding=130080, nominal=100,
                                 updated_at='2026-12-10 08:00:00'))
    retained = 394771629.7 + (500 if case == 'components_miss_480' else 0)
    rows = source_rows(report, share_capital=684828, share_premium=0, reserve_capital=164726013.7,
                       treasury_shares=50000 if case == 'filed_440' else 0, retained_earnings=retained,
                       target_receipts=0, future_expense_reserves=0)
    blank = {'share_premium', 'target_receipts', 'future_expense_reserves'} | ({'treasury_shares'} if case != 'filed_440' else set())
    for row in rows:
        if row['metric_id'] in blank:
            row.update(value=None, quality='missing')
        if case == 'blocked_component' and row['metric_id'] == 'target_receipts':
            row.update(quality='blocked', reason='AMOUNT_UNRESOLVED')
    inject(monkeypatch, [{**r, 'period_start': end, 'period_end': end} for r in rows])
    out = metrics(report)
    book, market, eps, pace = (out[code] for code in ('book_value_per_share', 'price_to_book', 'eps_basic', 'pe_annualized'))
    assert book['value'] is None and eps['value'] is None
    if case != 'blank_440':
        # Not proven zero (the parts miss 480, or a part is unreadable), or a
        # filed holding of 50 000 thousand UZS (7,3 % of 410): still withheld.
        assert 'estimate' not in book
        assert book.get('estimate_unavailable') == 'OWN_SHARES'
        return
    assert 'estimate_unavailable' not in book
    bvps = (560182471.4 - 130080 * 100 / 1000) * 1000 / 6718200
    assert book['estimate']['value'] == pytest.approx(bvps)
    assert '6 718 200' in book['estimate']['note_ru'] and '13 008' in book['estimate']['note_ru']
    assert 'строка 440' not in book['estimate']['note_ru']
    assert market['estimate']['value'] == pytest.approx(14500 / bvps)
    assert eps['estimate']['value'] < 0
    assert pace['value'] is None and 'estimate' not in pace


@pytest.mark.parametrize('ordinary_line', [400000, 300000])
def test_bank_estimate_takes_preferred_capital_at_par_and_says_so(report, monkeypatch, ordinary_line):
    exchange_report(report, ticker='ZZBK', org='9002', organization_type='bank')
    exchange_registry(monkeypatch,
                      ZZBK=dict(isin='UZ7099990001', shares=4000000, par=100, as_of='2026-10-07', source='uzse isu_infos detail'),
                      ZZBKP=dict(isin='UZ709999K011', shares=50000, par=100, as_of='2026-10-07', source='uzse isu_infos detail'))
    exchange_listings(monkeypatch)
    rows = source_rows(report, share_capital=ordinary_line + 5000, ordinary_share_capital=ordinary_line,
                       preferred_share_capital=5000)
    inject(monkeypatch, [{**r, 'period_start': '2026-09-30', 'period_end': '2026-09-30'} for r in rows])
    out = metrics(report)
    book, eps = out['book_value_per_share'], out['eps_basic']
    assert book['value'] is None and eps['value'] is None
    if ordinary_line != 400000:
        # 25% apart from the listed count: no estimate at all.
        assert 'estimate' not in book and 'estimate' not in eps
        return
    assert book['estimate']['value'] == pytest.approx((600000 - 5000) * 1000 / 4000000)
    assert 'номинал' in book['estimate']['note_ru']
    assert eps['estimate']['value'] == pytest.approx(45000 * 1000 / 4000000)
    assert 'не вычтен' in eps['estimate']['note_ru']


def test_brbn_keeps_confirmed_book_value_and_gets_an_estimated_eps(report, monkeypatch):
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='23', ticker='BRBN', organization_type='bank')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 40981055277), ('total_equity', 5541146264), ('net_income', 259579809)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7018790004', last_price=84.06,
                                market_as_of='2026-12-07', freshness={'status': 'fresh'})
    exchange_listings(monkeypatch)
    rows = source_rows(report, share_capital=5689083510, ordinary_share_capital=5688010260, preferred_share_capital=1073250)
    inject(monkeypatch, [{**row, 'period_start': end, 'period_end': end} for row in rows])
    out = metrics(report)
    assert round(out['book_value_per_share']['value'], 2) == 116.15
    assert 'estimate' not in out['book_value_per_share'] and 'estimate' not in out['price_to_book']
    assert '41 744 320 841' in out['book_value_per_share']['note_ru']
    eps = 259579809000 / 47698199248
    assert out['eps_basic']['value'] is None
    assert out['eps_basic']['estimate']['value'] == pytest.approx(eps)
    assert round(out['eps_basic']['estimate']['value'], 2) == 5.44
    assert 'не вычтен' in out['eps_basic']['estimate']['note_ru']
    assert out['pe_annualized']['value'] is None
    assert out['pe_annualized']['estimate']['value'] == pytest.approx(84.06 / (eps * 12 / 9))


@pytest.mark.parametrize('case', ['match', 'with_ifrs_link', 'assets_differ', 'header_date', 'unbalanced', 'right_column_used'])
def test_brbn_left_column_bank_balance_is_used_only_when_the_pdf_totals_match(report, monkeypatch, case):
    # Openinfo bank quarter report 1331 (BRBN, 30.09.2026) files every balance
    # line in the left cell and 0.00 in the right one. The layout alone cannot
    # date the left cell, but the filing's own PDF totals, already verified for
    # 2026Q3, can: assets and equity must equal it to the unit.
    from financial_analysis import report_investor_metrics as subject
    from financial_columns import nsbu
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='23', ticker='BRBN', organization_type='bank')
    assets = 40981055277 + (1000 if case == 'assets_differ' else 0)
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', assets), ('total_equity', 5541146264), ('net_income', 259579809)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7018790004', last_price=84.06,
                                market_as_of='2026-12-07', freshness={'status': 'fresh'})
    exchange_listings(monkeypatch)
    url = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=bank&report_id=1331&lang=ru'
    lines = [
        [4, ['Дата отчетности:', '2025-12-31' if case == 'header_date' else end]],
        [33, ['Бухгалтерский баланс - форма № 1']],
        [34, ['Категории', '(тыс.сум.)', None]],
        [36, ['1. Кассовая наличность и другие платежные документы', 1234567890, 0]],
        [65, ['14. Итого активов', 40981055277, 0]],
        [78, ['25. Итого обязательств', 35439909013, 0]],
        [80, ['26. Уставный капитал', 5689083510, 0]],
        [81, ['а. Акции - Обыкновенные', 5688010260, 0]],
        [82, ['б. Акции - Привилегированные', 1073250, 0]],
        [90, ['30. Итого собственного капитала', 5541146264, 0]],
        [91, ['31. Итого обязательств и собственного капитала', 40981055277 + (100 if case == 'unbalanced' else 0), 0]],
        # The real workbook repeats the amount heading above the income statement.
        [93, ['Отчет о прибылях и убытках - форма № 2']],
        [94, ['Категории', '(тыс.сум.)', None]],
    ]
    if case == 'right_column_used':
        lines[3][1][2] = 5
    form = dict(source_url=url, source_coverage={'complete': True}, sheets=[dict(
        sheet='Квартальный отчет Банк рус', source_rows=[dict(row=i, cells=cells) for i, cells in lines])])
    doc = dict(template='bank', quality='valid', scope='separate', issuer_id='23', period_end=end, unit_scale='1000',
               currency='UZS', source_version='1331', source_url=url, source_forms=[form], rows=nsbu.rows(form, template='bank'))
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [deepcopy(doc)])
    if case == 'with_ifrs_link':
        monkeypatch.setattr(subject, '_published_ifrs_eps', lambda report: {
            'standard': 'ifrs', 'scope': 'consolidated', 'period': '2025', 'value': 11,
            'unit': 'UZS_per_share', 'source_url': 'https://openinfo.uz/reports/brbn-2025.pdf'})
    out = metrics(report)
    book = out['book_value_per_share']
    if case not in {'match', 'with_ifrs_link'}:
        assert book['value'] is None
        return
    assert round(book['value'], 2) == 116.15
    assert '41 744 320 841' in book['note_ru']
    assert out['price_to_book']['value'] == pytest.approx(84.06 / book['value'])
    eps = 259579809000 / 47698199248
    assert out['eps_basic']['value'] is None
    assert out['eps_basic']['estimate']['value'] == pytest.approx(eps)
    assert out['pe_annualized']['estimate']['value'] == pytest.approx(84.06 / (eps * 12 / 9))
    if case == 'with_ifrs_link':
        # The other filing's EPS is shown beside the estimate, not instead of it.
        assert out['eps_basic']['other_filing']['value'] == 11


POST_PERIOD_ISSUES = {
    # Openinfo.uz, 30.09.2026. INFB: bank report 1325, lines 26a/26b; 800 000 000
    # shares registered 21.07.2026 were only partly placed (fact 98506), and the
    # 02.12.2026 meeting counted 1 586 063 100 votes (fact 100569). KFSK:
    # insurance report 810, line 500 = 240 000 000, line 530 = 0; 30 000 000 000
    # shares were registered on 21.10.2026 (fact 99917). The exchange already
    # lists the later totals, so its count no longer fits the 30.09 capital.
    'INFB': dict(org='25', kind='bank', isin='UZ7055560005', price=1000, quoted='2026-08-28',
                 facts={'total_assets': 18190845496, 'total_equity': 2612669184, 'net_income': 530691428.98},
                 lines={'share_capital': 1886063100, 'ordinary_share_capital': 1586063100,
                        'preferred_share_capital': 300000000},
                 shares=1586063100, claim=300000000, capital='ordinary_share_capital'),
    'KFSK': dict(org='670', kind='insurance', isin='UZ7001100005', price=83, quoted='2026-12-10',
                 facts={'total_assets': 907793455.99, 'total_equity': 279216545.55, 'net_income': 28817930.3},
                 lines={'share_capital': 240000000, 'treasury_shares': 0},
                 shares=239980700000, claim=19300, capital='share_capital'),
}


@pytest.mark.parametrize('case', ['reviewed', 'capital_row_differs', 'no_entry'])
def test_uzir_q3_values_the_registered_shares_and_says_line_410_is_higher(report, monkeypatch, case):
    # Openinfo.uz report 19045 (O'zbekko'mir, Q3 2026): line 410 is
    # 279 750 155 thousand UZS on 1 January and 30 September, line 440 is 0.
    # The registered shares are 184 302 515 UZIR + 1 471 050 UZIRP at 1 000 UZS
    # (185 773 565 thousand, the charter): the 2020 issue (fact 42160) is the
    # only one registered and the 30.06.2026 AGM (fact 98123) voted on that
    # base. The 93 976 590 thousand of line 410 above it has no shares yet, so
    # the per-share values carry a note that says so.
    from financial_columns import share_disclosures
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='374', ticker='UZIR', organization_type='non_financial')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 2967764546), ('total_equity', 1010784356),
                           ('total_liabilities', 1956980190), ('net_income', 1427574)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7052260005', ticker='UZIR', last_price=11499,
                                market_as_of='2026-12-10', valuation_as_of='2026-12-10', freshness={'status': 'fresh'})
    exchange_listings(monkeypatch)
    capital = 279750154 if case == 'capital_row_differs' else 279750155
    inject(monkeypatch, [{**r, 'period_start': end, 'period_end': end}
                         for r in source_rows(report, share_capital=capital, treasury_shares=0)])
    if case == 'no_entry':
        original = share_disclosures.read
        monkeypatch.setattr(share_disclosures, 'read', lambda issuer, ticker, day, scope, **kw: None
                            if day == end else original(issuer, ticker, day, scope, **kw))
    out = metrics(report)
    book, market, eps, pace = (out[c] for c in ('book_value_per_share', 'price_to_book', 'eps_basic', 'pe_annualized'))
    if case != 'reviewed':
        assert book['value'] is None and market['value'] is None
        return
    bvps = (1010784356 - 1471050) * 1000 / 184302515
    assert book['value'] == pytest.approx(bvps) and round(book['value']) == 5476
    for lang in ('ru', 'uz', 'en'):
        assert '93 976 590' in book[f'note_{lang}'] and '93 976 590' in market[f'note_{lang}']
    assert market['value'] == pytest.approx(11499 / bvps)
    assert eps['value'] is None
    per_share = 1427574e3 / 184302515
    assert eps['estimate']['value'] == pytest.approx(per_share)
    shown = pace['value'] if pace['value'] is not None else pace['estimate']['value']
    assert shown == pytest.approx(11499 / (per_share * 12 / 9))


@pytest.mark.parametrize('reviewed', [True, False])
def test_kvts_q3_uses_the_reviewed_charter_count_when_its_form1_rows_are_unmatched(report, monkeypatch, reviewed):
    # Openinfo.uz report 31665 (АО «Кварц», Q3 2026): line 410 165 410 409.00 at
    # 1 Jan and 165 410 408.99 at 30 Sep, line 440 empty, line 480
    # 265 775 925.36. The charter of 27.02.2026 sets 96 449 218 ordinary shares
    # at 1 715 UZS. The stored Form 1 rows for the quarter do not match
    # (FILING_NOT_MATCHED), so only the reviewed count can fill the rows.
    from financial_columns import share_disclosures
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='445', ticker='KVTS', organization_type='non_financial')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 517639225.5), ('total_equity', 265775925.36),
                           ('total_liabilities', 251863300.14), ('net_income', 28316614.94)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7025770007', ticker='KVTS', last_price=3250,
                                market_as_of='2026-12-10', valuation_as_of='2026-12-10', freshness={'status': 'fresh'})
    exchange_listings(monkeypatch)
    if not reviewed:
        original = share_disclosures.read
        monkeypatch.setattr(share_disclosures, 'read', lambda issuer, ticker, day, scope, **kw: None
                            if day == end else original(issuer, ticker, day, scope, **kw))
    out = metrics(report)
    book, market, eps, pace = (out[c] for c in ('book_value_per_share', 'price_to_book', 'eps_basic', 'pe_annualized'))
    if not reviewed:
        assert book['value'] is None and eps['value'] is None
        return
    bvps, per_share = 265775925.36e3 / 96449218, 28316614.94e3 / 96449218
    assert book['value'] == pytest.approx(bvps) and round(book['value'], 2) == 2755.60
    assert market['value'] == pytest.approx(3250 / bvps)
    assert eps['value'] == pytest.approx(per_share) and round(eps['value'], 2) == 293.59
    shown = pace['value'] if pace['value'] is not None else pace['estimate']['value']
    assert shown == pytest.approx(3250 / (per_share * 12 / 9))
    assert 'openinfo.uz/ru/reports/to_pdf31665' in json.dumps(share_disclosures.read('445', 'KVTS', end, 'separate'))


@pytest.mark.parametrize('ticker', ['INFB', 'KFSK'])
@pytest.mark.parametrize('capital_matches', [True, False])
def test_post_period_share_issue_keeps_the_reviewed_30_09_count(report, monkeypatch, ticker, capital_matches):
    case = POST_PERIOD_ISSUES[ticker]
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id=case['org'], ticker=ticker, organization_type=case['kind'])
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in case['facts'].items()]
    report['instrument'] = dict(instrument_type='ordinary_share', isin=case['isin'], ticker=ticker,
                                last_price=case['price'], market_as_of=case['quoted'], freshness={'status': 'fresh'})
    exchange_listings(monkeypatch)
    lines = dict(case['lines'])
    if not capital_matches:
        lines[case['capital']] += 1
    rows = source_rows(report, **lines)
    inject(monkeypatch, [{**row, 'period_start': end, 'period_end': end} for row in rows])
    out = metrics(report)
    book, eps, market = out['book_value_per_share'], out['eps_basic'], out['price_to_book']
    expected = (case['facts']['total_equity'] - case['claim']) * 1000 / case['shares']
    if not capital_matches:
        # A reviewed count is used only beside the capital it was read against.
        assert book['value'] is None
        assert 'estimate' not in book and book['estimate_unavailable'] == 'CAPITAL_GAP'
        return
    assert book['value'] == pytest.approx(expected)
    assert book['denominator_value'] == case['shares']
    assert 'estimate' not in book and 'estimate_unavailable' not in book
    assert eps['estimate']['value'] == pytest.approx(case['facts']['net_income'] * 1000 / case['shares'], abs=0.01)
    if ticker == 'INFB':
        # Last trade 28.08.2026, before the report date: a dated estimate only.
        assert market['value'] is None and out['pe_annualized']['value'] is None
        assert market['estimate']['value'] == pytest.approx(1000 / expected)
        assert '28.08.2026' in market['estimate']['note_ru']
        eps_value = case['facts']['net_income'] * 1000 / case['shares']
        assert out['pe_annualized']['estimate']['value'] == pytest.approx(1000 / (eps_value * 12 / 9), rel=1e-6)
    else:
        assert market['value'] == pytest.approx(83 / expected)


TNBN_URL = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=bank&report_id=1304&lang=ru'
# Openinfo bank quarter report 1304 (Turonbank, 30.09.2026), unchanged since
# 12.10.2026: the reporting-date balance is split across both columns.
TNBN_LINES = [(36, '1', '1. Кассовая наличность и другие платежные документы', 226888913, 205281427),
              (65, '14', '14. Итого активов', 13360362298, 9165004164),
              (78, '25', '25. Итого обязательств', 10899278410, 8899075879),
              (80, '26', '26. Уставный капитал', 2236659424, 0), (81, '26а', 'а. Акции - Обыкновенные', 2228214674, 0),
              (82, '26б', 'б. Акции - Привилегированные', 8444750, 0), (83, '27', '27. Добавленный капитал', 218675, 0),
              (84, '28', '28. Резервный капитал.', 260460491, 0), (89, '29', '29. Нераспределенная прибыль', 229673583, 0),
              (90, '30', '30. Итого собственного капитала', 2727012173, 0),
              (91, '31', '31. Итого обязательств и собственного капитала', 13626290583, 8899075879)]


@pytest.mark.parametrize('case', ['match', 'sums_off', 'equity_fact_differs', 'components_differ',
                                  'one_column_balances', 'missing_liabilities_fact'])
def test_tnbn_split_bank_balance_columns_are_used_only_when_their_sums_reconcile(report, monkeypatch, case):
    from financial_columns import nsbu
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='22', ticker='TNBN', organization_type='bank')
    facts = {'total_assets': 22525366462, 'total_equity': 2727012173, 'total_liabilities': 19798354289,
             'net_income': 34043865}
    if case == 'equity_fact_differs':
        facts['total_equity'] += 10
    if case == 'missing_liabilities_fact':
        del facts['total_liabilities']
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in facts.items()]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7035530003', ticker='TNBN', last_price=1926,
                                market_as_of='2026-12-10', freshness={'status': 'fresh'})
    exchange_listings(monkeypatch)
    table = {code: [row, label, left, right] for row, code, label, left, right in TNBN_LINES}
    if case == 'sums_off':
        table['25'][2] += 100
    elif case == 'components_differ':
        table['29'][2] += 10
    elif case == 'one_column_balances':
        # The right column is a complete balance on its own: nothing may be added to it.
        table['14'][3], table['31'][3] = 9165004164, 9165004164
        table['25'][3], table['30'][3], table['29'][3] = 6437992,  9158566172, 9158566172
    lines = [[4, ['Дата отчетности:', end]], [33, ['Бухгалтерский баланс - форма № 1']],
             [34, ['Категории', '(тыс.сум.)', None]]]
    lines += [[row, [label, left, right]] for row, label, left, right in table.values()]
    form = dict(source_url=TNBN_URL, source_coverage={'complete': True}, sheets=[dict(
        sheet='Квартальный отчет Банк рус', source_rows=[dict(row=i, cells=cells) for i, cells in lines])])
    doc = dict(template='bank', quality='valid', scope='separate', issuer_id='22', period_end=end, unit_scale='1000',
               currency='UZS', source_version='1304', source_url=TNBN_URL, source_forms=[form],
               rows=nsbu.rows(form, template='bank'))
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [deepcopy(doc)])
    out = metrics(report)
    book, market, eps = out['book_value_per_share'], out['price_to_book'], out['eps_basic']
    # Without a liabilities fact the filing's own lines still close to the unit
    # (financial_columns.observations), and its assets and equity match theirs.
    if case not in ('match', 'missing_liabilities_fact'):
        assert book['value'] is None and 'estimate' not in book
        assert book['estimate_unavailable'] == 'FILING_NOT_MATCHED'
        assert market['value'] is None and 'estimate' not in market
        return
    expected = (2727012173 - 8444750) * 1000 / 1310714514
    shown = lambda row: row['value'] if row['value'] is not None else row['estimate']['value']
    assert 'estimate_unavailable' not in book and 'estimate_unavailable' not in eps
    assert shown(book) == pytest.approx(expected, abs=0.01)
    assert shown(market) == pytest.approx(1926 / expected, abs=0.01)
    assert shown(eps) == pytest.approx(34043865 * 1000 / 1310714514, abs=0.01)
    assert shown(out['pe_annualized']) == pytest.approx(1926 / (34043865 * 1000 / 1310714514 * 12 / 9), abs=0.1)


@pytest.mark.parametrize('case', ['match', 'components_differ', 'equity_fact_differs', 'unbalanced_funding',
                                  'second_line_off', 'empty_current_equity'])
def test_ocbk_mistyped_bank_equity_total_is_recovered_only_from_reconciled_components(report, monkeypatch, case):
    # Openinfo bank quarter report 1308 (OCBK, 30.09.2026): every line agrees
    # except line 30, filed as 266 359 743 (about the nine-month profit). Lines
    # 26-29 add up to 1 297 786 160 = line 14 - line 25, and the CBU bank
    # statistics give equity of 1 297 786 162. Nothing else may be repaired.
    from financial_columns import nsbu
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='27', ticker='OCBK', organization_type='bank')
    equity_fact = 1297786162 + (10 if case == 'equity_fact_differs' else 0)
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2026Q3', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 14620710893), ('total_equity', equity_fact),
                           ('total_liabilities', 13322924732), ('net_income', 266360000)]]
    report['instrument'] = dict(instrument_type='ordinary_share', isin='UZ7048610008', ticker='OCBK', last_price=47000,
                                market_as_of='2026-06-03', freshness={'status': 'stale'})
    exchange_listings(monkeypatch)
    current = {'14': 14620710893, '25': 13322924733, '26': 500000000, '26а': 500000000, '26б': 0, '27': 1232,
               '28': 30284426, '29': 767500502, '30': 266359743, '31': 14620710893}
    if case == 'components_differ':
        current['29'] += 10
    elif case == 'unbalanced_funding':
        current['31'] += 100
    elif case == 'second_line_off':
        current['25'] += 100
    elif case == 'empty_current_equity':
        # Turonbank report 1304: the current equity section is all zeros.
        current.update({code: 0 for code in ('26', '26а', '26б', '27', '28', '29', '30')},
                       **{'14': 9165004164, '25': 8899075879, '31': 8899075879})
    url = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=bank&report_id=1308&lang=ru'
    labels = [(36, '1', '1. Кассовая наличность и другие платежные документы', 344560855, 1097358330),
              (65, '14', '14. Итого активов', 12201759061, None), (78, '25', '25. Итого обязательств', 11180787917, None),
              (80, '26', '26. Уставный капитал', 500000000, None), (81, '26а', 'а. Акции - Обыкновенные', 500000000, None),
              (82, '26б', 'б. Акции - Привилегированные', 0, None), (83, '27', '27. Добавленный капитал', 1232, None),
              (84, '28', '28. Резервный капитал.', 17118662, None), (89, '29', '29. Нераспределенная прибыль', 503851250, None),
              (90, '30', '30. Итого собственного капитала', 1020971144, None),
              (91, '31', '31. Итого обязательств и собственного капитала', 12201759061, None)]
    lines = [[4, ['Дата отчетности:', end]], [33, ['Бухгалтерский баланс - форма № 1']],
             [34, ['Категории', '(тыс.сум.)', None]]]
    lines += [[row, [label, opening, current.get(code, now)]] for row, code, label, opening, now in labels]
    form = dict(source_url=url, source_coverage={'complete': True}, sheets=[dict(
        sheet='Квартальный отчет Банк рус', source_rows=[dict(row=i, cells=cells) for i, cells in lines])])
    doc = dict(template='bank', quality='valid', scope='separate', issuer_id='27', period_end=end, unit_scale='1000',
               currency='UZS', source_version='1308', source_url=url, source_forms=[form], rows=nsbu.rows(form, template='bank'))
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [deepcopy(doc)])
    out = metrics(report)
    book, eps = out['book_value_per_share'], out['eps_basic']
    for code in ('price_to_book', 'pe_annualized'):
        assert out[code]['value'] is None
    if case != 'match':
        assert book['value'] is None and 'estimate' not in book
        assert book['estimate_unavailable'] == 'FILING_NOT_MATCHED'
        for code in ('price_to_book', 'pe_annualized'):
            assert 'estimate' not in out[code]
        return
    # The 03.06.2026 trade predates the report: P/BV and P/E only as dated estimates.
    for code in ('price_to_book', 'pe_annualized'):
        assert '03.06.2026' in out[code]['estimate']['note_ru']
    assert 'estimate_unavailable' not in book and 'estimate_unavailable' not in eps
    shown = book['value'] if book['value'] is not None else book['estimate']['value']
    assert shown == pytest.approx(1297786162 * 1000 / 500000000, abs=0.01)
    assert eps['estimate']['value'] == pytest.approx(266360000 * 1000 / 500000000)


@pytest.mark.parametrize('case', ['match', 'equity_fact_differs', 'passive_differs', 'components_differ',
                                  'liabilities_fact_differs', 'total_agrees'])
def test_becm_form1_equity_total_is_recovered_only_where_the_balance_confirms_its_components(monkeypatch, case):
    # Openinfo jsc quarter report 17737 (BECM, 30.09.2025): стр.480 is filed as
    # 96 373 091; 410 + 430 + 450 = 596 373 091 = 780 − 770, and 400 = 780.
    from financial_columns import nsbu
    from financial_analysis.report_investor_metrics import _compatible, _facts, _load
    filed = json.loads((Path(__file__).parent / 'fixtures/form1_subtotals.json').read_text())['BECM_2025Q3']['rows']
    current = {'400': 735848956.0, '480': 96373091.0, '770': 139475865.0, '780': 735848956.0, '450': 430750302.0}
    if case == 'passive_differs':
        current['780'] += 100
    elif case == 'components_differ':
        current['450'] += 10
    elif case == 'total_agrees':
        current['480'] = 596373091.0
    cells = []
    for row in filed:
        values = list(row['numeric_values'])
        code = f'{int(values[0]):03d}' if values and float(values[0]).is_integer() and len(values) == 3 else None
        if code in current:
            values[2] = current[code]
        cells.append([row['label'], *values])
    end = '2025-09-30'
    url = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=jsc&report_id=17737&lang=ru'
    form = dict(source_url=url, source_coverage={'complete': True}, sheets=[dict(
        sheet='Квартальный отчет АО рус', source_rows=[dict(row=i, cells=c) for i, c in enumerate(cells)])])
    doc = dict(template='general', quality='valid', scope='separate', issuer_id='97', period_end=end, unit_scale='1000',
               currency='UZS', source_version='17737', source_url=url, source_forms=[form],
               rows=nsbu.rows(form, template='general', default_form='F1'))
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [deepcopy(doc)])
    equity = 596373091 + (10 if case == 'equity_fact_differs' else 0)
    liabilities = 139475865 + (10 if case == 'liabilities_fact_differs' else 0)
    report = dict(issuer={'id': '97', 'ticker': 'BECM'}, standard='nsbu', scope='separate', period='2025Q3',
                  financial_as_of=end, verified_facts=[
                      dict(metric_code=key, value=value, period='2025Q3', unit_normalized='thousand UZS',
                           verification_status='verified', source_url=url)
                      for key, value in [('total_assets', 735848956), ('total_equity', equity),
                                         ('total_liabilities', liabilities)]])
    rows = _load(report)
    primary = {r['metric_id']: r for r in rows if r.get('role') == 'PRIMARY' and r.get('source_form') == 'F1'}
    if case == 'total_agrees':
        assert decimal_value(primary['total_equity']) == 596373091
        assert 'corroborated_by' not in primary['total_equity']
        return
    if case != 'match':
        assert decimal_value(primary['total_equity']) == 96373091
        assert primary['total_equity']['quality'] == 'blocked'
        return
    assert decimal_value(primary['total_equity']) == 596373091
    assert primary['total_equity']['quality'] == 'valid'
    assert primary['total_equity']['corroborated_by'] == 'form1_equity_components'
    assert primary['total_assets']['quality'] == 'valid'
    assert _compatible(report, rows, _facts(report))


def decimal_value(row):
    from decimal import Decimal
    return Decimal(str(row['value']))


def test_estimates_never_replace_confirmed_values_and_stand_beside_older_ones(report, monkeypatch):
    from financial_analysis import report_investor_metrics as subject
    exchange_report(report)
    exchange_registry(monkeypatch)
    exchange_listings(monkeypatch, ZZTQ=dict(ticker='ZZTQ', isin='UZ7099990001', shares_outstanding=400000,
                                             nominal=1000, updated_at='2026-11-20 08:00:00'))
    rows = [{**r, 'period_start': '2026-09-30', 'period_end': '2026-09-30'}
            for r in source_rows(report, share_capital=408000, treasury_shares=0)]
    inject(monkeypatch, rows)
    original = subject._include_history

    def with_older(report, metrics):
        original(report, metrics)
        for row in metrics:
            if row['metric_code'] == 'book_value_per_share':
                row['last_verified'] = {'value': 1400, 'raw_result': '1400', 'period_end': '2026-06-30'}
            if row['metric_code'] == 'eps_basic':
                # PLST 2026Q3: the newest confirmed EPS is for 2015.
                row['last_verified'] = {'value': 326.79, 'raw_result': '326.79', 'period_end': '2015-12-31'}
    monkeypatch.setattr(subject, '_include_history', with_older)
    out = metrics(report)
    # KVTS 2026Q3: a confirmed value for 30.06 does not stand in for 30.09; the
    # current estimate sits beside it and the older value is kept as it was.
    book = out['book_value_per_share']
    assert book['value'] is None
    assert book['last_verified'] == {'value': 1400, 'raw_result': '1400', 'period_end': '2026-06-30'}
    assert book['estimate']['value'] == pytest.approx(600000 * 1000 / 400000)
    assert out['eps_basic']['estimate']['value'] == pytest.approx(112.5)
    assert out['eps_basic']['last_verified']['period_end'] == '2015-12-31'
    assert out['pe_annualized']['estimate']['value'] == pytest.approx(1500 / (112.5 * 12 / 9))
    # An older value for the same reporting date is the confirmed answer.
    def same_date(report, metrics):
        original(report, metrics)
        for row in metrics:
            if row['metric_code'] in ('book_value_per_share', 'eps_basic'):
                row['last_verified'] = {'value': 1400, 'raw_result': '1400', 'period_end': '2026-09-30'}
    monkeypatch.setattr(subject, '_include_history', same_date)
    out = metrics(report)
    assert 'estimate' not in out['book_value_per_share'] and 'estimate' not in out['eps_basic']
    # A historical view is computed without estimates.
    historical = subject.calculate(report, rows, None)
    assert not any('estimate' in row for row in historical)


@pytest.mark.parametrize('profit,treasury,conflicting_claim,has_book,has_eps', [
    (21848903.1, 0, None, True, True),
    (21848903.1, 1, None, False, False),
    (21848903.1, 0, 82000, False, True),
    (21848900, 0, None, True, False),
])
def test_uzas_fy2024_attributes_equity_and_earnings_by_class(
        report, monkeypatch, profit, treasury, conflicting_claim, has_book, has_eps):
    end = '2024-12-31'
    report.update(period='2024', financial_as_of=end, scope='separate', standard='nsbu')
    report['issuer'].update(id='669', ticker='UZAS', organization_type='insurance')
    report['verified_facts'] = [
        dict(metric_code=key, value=value, period='2024', unit_normalized='thousand UZS', verification_status='verified')
        for key, value in [('total_assets', 540773599.3), ('total_equity', 136024256.5), ('net_income', profit)]
    ]
    values = {'share_capital': 108955938.7, 'treasury_shares': treasury}
    if conflicting_claim is not None:
        values['preferred_equity_claim'] = conflicting_claim
    inject(monkeypatch, [{**r, 'period_start':end, 'period_end':end} for r in source_rows(report, **values)])
    out = metrics(report)
    book = (136024256.5 * 1000 - 20000 * 3280) / 33198274
    eps = (21848903.1 * 1000 - 20000 * 820) / 33198274
    assert out['book_value_per_share']['value'] == (pytest.approx(book) if has_book else None)
    assert out['eps_basic']['value'] == (pytest.approx(eps) if has_eps else None)


@pytest.mark.parametrize('change,valid', [
    ({}, True), ({'ordinary_only_at_end': True}, False),
    ({'preferred_liquidation': {'outstanding_shares':'2160000', 'uzs_per_share':'9'}}, False),
])
def test_ipky_stored_share_count_preserves_or_conflicts_with_reviewed_terms(tmp_path, monkeypatch, change, valid):
    from financial_columns import share_disclosures
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'ipky-class.db'))
    key = ('28', 'IPKY', '2026-09-30', 'separate')
    reviewed = share_disclosures.read(*key)
    stored = {k:v for k,v in reviewed.items()
              if k not in {'verification_status', 'source_version', 'preferred_liquidation'}}
    stored.update(change)
    stored['source_lines']['ordinary_only_at_end'] = 'The attachment identifies only ordinary shares.'
    share_disclosures.record(stored, actor='reviewer', reason='Check class count')
    actual = share_disclosures.read(*key)
    if valid:
        assert actual.get('preferred_liquidation') == reviewed['preferred_liquidation']
    else:
        assert actual is None


@pytest.mark.parametrize('status', ['available','no_source'])
def test_last_verified_book_value_uses_both_inputs_from_same_older_filing(biok_report, monkeypatch, status):
    import issuer_financials
    old = deepcopy(biok_report)
    old['sources'] = [{'publication_date':'2025-01-06','url':old['sources'][0]['url']}]
    import_basis(share_basis())
    monkeypatch.setattr(issuer_financials, 'resolve_issuer', lambda _: old['issuer'])
    monkeypatch.setattr(service, 'sector_report', lambda *args, **kw: deepcopy(old))
    biok_report.update(period='2025', financial_as_of='2025-12-31', status=status)
    biok_report['verified_facts'] = [{**f, 'period':'2025', 'value': f['value'] * 2}
                                     for f in old['verified_facts']]
    result = metrics(biok_report)
    book = result['book_value_per_share']
    assert book['value'] is None
    assert book['last_verified']['period_end'] == '2024-12-31'
    assert book['last_verified']['value'] == pytest.approx(143292694000 / 5713280)
    assert book['last_verified']['share_disclosure_url'] == share_basis()['source_url']
    assert result.get('price_to_book', {}).get('value') is None
    assert result.get('eps_basic', {}).get('value') is None
    eps = result['eps_basic']['last_verified']
    assert eps['value'] == pytest.approx(26037647000 / 5713280)
    assert (eps['period_start'], eps['period_end']) == ('2024-01-01', '2024-12-31')
    pb = result['price_to_book']['last_verified']
    assert pb['value'] == pytest.approx(10000 / book['last_verified']['value'])
    assert pb['market_as_of'] == '2025-01-06'
    biok_report['scope'] = 'consolidated'
    assert not metrics(biok_report).get('book_value_per_share', {}).get('last_verified')
    biok_report.update(scope='separate', period='2023', financial_as_of='2023-12-31')
    assert not metrics(biok_report).get('book_value_per_share', {}).get('last_verified')


@pytest.mark.parametrize('ticker,org,year,profit,shares', [
    ('KVTS','445','2025',1340874.93,96449218), ('ABKZ','78','2023',10157483,5905427)])
def test_parent_profit_uses_audited_weighted_average(report, ticker, org, year, profit, shares):
    from financial_columns import share_disclosures
    from financial_analysis.report_investor_metrics import calculate
    report.update(period=year, financial_as_of=year+'-12-31')
    report['issuer'].update(id=org, ticker=ticker)
    report['verified_facts'] = [dict(metric_code='net_income', value=profit, period=year,
        unit_normalized='thousand UZS', verification_status='verified')]
    basis = share_disclosures.read(org, ticker, report['financial_as_of'], 'separate')
    earnings = next(r for r in calculate(report, [], basis) if r['metric_code'] == 'eps_basic')
    assert earnings['value'] == pytest.approx(profit * 1000 / shares)
    assert earnings['denominator_value'] == shares


def test_biok_2026_ytd_earnings_use_reviewed_share_movements(report):
    from financial_columns import share_disclosures
    from financial_analysis.report_investor_metrics import calculate
    report.update(period='2026Q3', financial_as_of='2026-09-30')
    report['issuer'].update(id='396', ticker='BIOK')
    report['verified_facts'] = [dict(metric_code='net_income', value=12628226, period='2026Q3',
        unit_normalized='thousand UZS', verification_status='verified')]
    basis = share_disclosures.read('396', 'BIOK', '2026-09-30', 'separate')
    earnings = next(r for r in calculate(report, [], basis) if r['metric_code'] == 'eps_basic')
    assert earnings['value'] == pytest.approx(12628226000 / 5713280)
    assert earnings['denominator_value'] == 5713280


def test_abkz_historical_valuation_uses_last_trade_before_next_public_filing(monkeypatch):
    from catalogue import market_store
    from financial_columns import share_disclosures
    from financial_analysis.report_investor_metrics import _historical_instrument
    basis = share_disclosures.read('78', 'ABKZ', '2025-03-31', 'separate')
    assert basis['ordinary_shares'] == '5905427'
    rows = [{'period':'2025Q2','published_at':'2025-07-28T15:12:08'},
            {'period':'2026Q3','published_at':'2026-10-30'}]
    old = {'issuer':{'id':'78','ticker':'ABKZ'}, 'financial_as_of':'2025-03-31',
           'instrument':{'instrument_type':'ordinary_share','ticker':'ABKZ','isin':None},
           'sources':[{'publication_date':'2025-04-29'}]}
    def quote(isin, cap):
        assert isin == 'UZ7047650005'
        assert cap == '2025-07-27'
        return {'isin':isin,'trade_date':'2025-05-20','close_price':6100}
    monkeypatch.setattr(market_store, 'quote_at', quote)
    matched = _historical_instrument(old, basis, rows, '2026-11-22')
    assert (matched['market_as_of'], matched['valuation_as_of'], matched['last_price']) == ('2025-05-20','2025-05-20',6100)
    assert _historical_instrument(old, basis, [{'period':'2025Q1','published_at':'2025-04-29'}],
                                  '2025-07-27')['market_as_of'] == '2025-05-20'
    old['instrument']['isin'] = 'UZ7025770007'
    assert _historical_instrument(old, basis, rows, '2026-11-22').get('last_price') is None


def test_latest_trade_uses_newer_archived_biok_close_and_respects_a_historical_cutoff(monkeypatch):
    from catalogue import market_store
    from datetime import date
    quote = {'isin':'UZ7025870005','trade_date':'20261106','close_price':14450}
    archived = {'isin':quote['isin'],'trade_date':'2026-11-20','close_price':14558.99}
    monkeypatch.setattr(market_store,'quote_at',lambda isin,end: archived if end >= '2026-11-20' else {})
    assert service._report_quote(quote,quote['isin'],date(2026,11,22))['close_price'] == 14558.99
    assert service._report_quote(quote,quote['isin'],date(2026,11,10)) == quote
    assert service._report_quote(quote,quote['isin'],date(2026,10,20)) == {}
    assert service._report_quote({**quote,'trade_date':'20261120','close_price':None},quote['isin'],date(2026,11,20)) == archived


def test_unavailable_optional_history_keeps_current_report(report, monkeypatch):
    from financial_columns import share_disclosures
    def unavailable(*args):
        raise OSError('optional history unavailable')
    monkeypatch.setattr(share_disclosures,'prior_dates',unavailable)
    assert metrics(report)['operating_margin']['value'] == pytest.approx(373505355 / 3205904736 * 100)


def test_expired_trade_on_latest_balance_is_preserved_as_a_dated_valuation(biok_report,monkeypatch):
    from catalogue import market_store
    from financial_analysis.report_investor_metrics import project
    import_basis(share_basis())
    biok_report['instrument'].update(isin='UZ7025870005',market_as_of='2025-03-12',valuation_as_of='2025-10-01',
                                     freshness={'status':'very_stale'},last_price=10000)
    biok_report['sources']=[{'publication_date':'2025-03-10','url':'https://openinfo.uz/'}]
    monkeypatch.setattr(market_store,'quote_at',lambda isin,day: {'isin':isin,'trade_date':'2025-03-12','close_price':10000})
    item=next(r for r in project(biok_report)['ratios'] if r['metric_code']=='price_to_book')
    assert item['value'] is None
    assert item['last_verified']['value'] == pytest.approx(10000 / (143292694000 / 5713280))
    assert (item['last_verified']['period_end'],item['last_verified']['market_as_of']) == ('2024-12-31','2025-03-12')


def test_kvts_june_charter_and_openinfo_balance(report, monkeypatch):
    report['issuer'].update(id='445', ticker='KVTS', name='Kvarts')
    report['verified_facts'] = [dict(metric_code=k, value=v, period='2026Q2',
        unit_normalized='thousand UZS', verification_status='verified')
        for k,v in [('total_assets',506127021.21), ('total_equity',244032249.94)]]
    inject(monkeypatch, source_rows(report, share_capital=165410409, treasury_shares=0))
    book = metrics(report)['book_value_per_share']
    assert book['value'] == pytest.approx(244032249940 / 96449218)
    assert book['denominator_value'] == 96449218


@pytest.mark.parametrize('missing_short_debt', [False, True])
def test_cbsk_q2_short_term_loans_are_debt_and_missing_is_not_zero(monkeypatch, missing_short_debt):
    case = json.loads((Path(__file__).parent / 'fixtures/cbsk_2026q2_investor_inputs.json').read_text())
    if missing_short_debt:
        case['source']['rows'] = [r for r in case['source']['rows'] if r['metric_id'] != 'bank_borrowings_short']
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [deepcopy(case['source'])])
    out = metrics(case['report'])
    debt = out['interest_debt_to_equity']
    if missing_short_debt:
        assert debt['value'] is None
    else:
        assert debt['value'] == pytest.approx(36000000 / 173774432)
        assert debt['numerator_value'] == 36000000
        assert {'570', '580', '730', '740', '750'} <= {c.get('source_code') for c in debt['components']}
    # D/E counts every liability, so a missing loan line does not affect it.
    leverage = out['liabilities_to_equity']
    assert leverage['value'] == pytest.approx(51514234 / 173774432)
    assert 'flags' not in leverage and 'note_ru' not in leverage
    assert out['price_to_book']['value'] is None
    assert out['price_to_book']['missing_inputs'] == ['common_equity', 'ordinary_shares']
    assert out['eps_basic']['value'] is None
    assert out['eps_basic']['missing_inputs'] == ['profit_ordinary', 'weighted_average_shares']


def test_uzmk_primary_ratios_use_operating_profit_and_equity_not_pretax_profit(report):
    original = deepcopy(report)
    public = service.public_report(report)
    rows = {r['metric_code']: r for r in public['ratios']}
    assert NEW <= rows.keys()
    assert not {'P2', 'P7', 'P8', 'current_ratio', 'quick_ratio'} & rows.keys()
    assert {r['metric_code'] for r in public['additional_ratios']} == {'P2', 'P7', 'P8'}
    assert rows['operating_margin']['value'] == pytest.approx(373505355 / 3205904736 * 100)
    # Restatements of figures the reader already has are not published.
    assert not {'P1', 'P4', 'book_value'} & rows.keys()
    assert not {'P1', 'P4', 'book_value'} & {r['metric_code'] for r in public['additional_ratios']}
    assert rows['interest_debt_to_equity']['value'] is None  # Only long-term debt is available.
    assert rows['eps_basic']['value'] is None
    assert rows['eps_basic']['reason_code'] == 'EPS_INPUTS_MISSING'
    assert rows['price_to_book']['value'] is None
    assert report == original


def test_cbsk_q3_withholds_ratios_without_dated_share_counts(tmp_path, monkeypatch):
    from financial_columns import share_disclosures

    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'share-disclosures.db'))
    empty = tmp_path / 'no-reviewed-shares.json'
    empty.write_text('[]')
    monkeypatch.setattr(share_disclosures, 'REVIEWED', empty)
    fixtures = Path(__file__).parent / 'fixtures'
    case = json.loads((fixtures / 'cbsk_2026q3_investor_inputs.json').read_text())
    report = case['report']
    documents = json.loads((fixtures / case['source_fixture']).read_text())['CBSK']['documents']
    document = next(d for d in documents if d['period_end'] == report['financial_as_of'])
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [deepcopy(document)])

    out = metrics(report)
    assert out['price_to_book']['value'] is None
    assert out['price_to_book']['missing_inputs'] == ['common_equity', 'ordinary_shares']
    assert out['eps_basic']['value'] is None
    assert out['eps_basic']['closing_share_count_verified'] is False
    assert out['eps_basic']['missing_inputs'] == ['profit_ordinary', 'weighted_average_shares']
    assert share_disclosures.read('633', 'CBSK', '2026-06-30', 'separate') is None
    assert share_disclosures.read('633', 'CBSK', '2026-09-30', 'consolidated') is None

    assert share_disclosures.read('633', 'CBSK', '2026-09-30', 'separate') is None


def test_cbsk_openinfo_quarter_has_no_equity_attachment(tmp_path, monkeypatch):
    from collectors.openinfo import transport
    from financial_columns import share_disclosures

    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'share-disclosures.db'))
    inspected = []

    def detail(session, path):
        inspected.append(path)
        return {'id': 18989, 'organization': {'id': 633}, 'int_report': None}

    monkeypatch.setattr(transport, '_json_get', detail)
    query = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=jsc&report_id=18989'
    assert not share_disclosures.collect_form5(None, ticker='CBSK', issuer_id='633',
                                              period_end='2026-09-30', excel_url=query)
    assert inspected == ['/reports/jsc/quarter/18989/']


@pytest.mark.parametrize('ticker,invalid_metric,reason,expected,debt_total', [
    ('cbsk', 'net_income', 'SOURCE_NET_PROFIT_MISMATCH', 33000000 / 185183885.97, 33000000),
    ('qatt', 'revenue', 'SOURCE_GROSS_PROFIT_MISMATCH', 3388285 / 36211138, 3388285),
    ('kvts', 'total_assets', 'SOURCE_PASSIVE_TOTAL_MISMATCH', 122574622.4 / 265775925.36, 122574622.4),  # its three totals add up; only «всего по пассиву» is left at nought
])
def test_real_q3_debt_survives_unrelated_income_and_a_blank_passive_total(monkeypatch, ticker, invalid_metric, reason, expected, debt_total):
    from financial_columns import nsbu
    from financial_analysis.report_investor_metrics import _load
    case = json.loads((Path(__file__).parent / f'fixtures/{ticker}_2026q3_investor_inputs.json').read_text())
    report = case['report']
    if case.get('source_fixture'):
        sources = json.loads((Path(__file__).parent / 'fixtures' / case['source_fixture']).read_text())
        doc = next(d for d in sources[ticker.upper()]['documents'] if d['period_end'] == report['financial_as_of'])
    else:
        doc = dict(issuer_id=report['issuer']['id'], scope='separate', period_end=report['financial_as_of'],
                   unit_scale='1000', currency='UZS', quality='valid', source_version=case['source']['source_url'],
                   rows=nsbu.rows(case['source'], template='general'))
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [deepcopy(doc)])
    source = {r['metric_id']: r for r in _load(report) if r['role'] == 'PRIMARY'}
    assert source[invalid_metric]['reason'] == reason
    assert source['total_equity']['quality'] == 'valid'
    indicators = metrics(report)
    if ticker == 'kvts':
        # Openinfo quarterly report 19069, Form 2 line 100; 240 + 180 is only the control.
        assert indicators['ebit']['value'] == pytest.approx(54800519.95)
        assert indicators['ebit']['control_value'] == pytest.approx(50531291.18)
        assert indicators['ebit']['flags'] == []
    debt = indicators['interest_debt_to_equity']
    assert debt['value'] == (pytest.approx(expected) if expected is not None else None)
    if expected is not None:
        assert debt['numerator_value'] == pytest.approx(debt_total)
        assert {'570', '580', '730', '740', '750'} <= {c.get('source_code') for c in debt['components']}


@pytest.mark.parametrize('bad_balance', [False, True])
def test_balance_ratios_use_balance_anchors_while_eps_still_requires_matching_income(report, monkeypatch, bad_balance):
    rows = source_rows(report, net_income=1, common_equity=500, ordinary_shares=100, eps_basic=42)
    if bad_balance:
        rows[0]['value'] = '123'
    inject(monkeypatch, rows)
    report['instrument'] = {'instrument_type': 'ordinary_share', 'last_price': 10000,
                            'market_as_of': '2026-07-01', 'freshness': {'status': 'fresh'}}
    out = metrics(report)
    assert out['price_to_book']['value'] == (None if bad_balance else 2)
    assert out['eps_basic']['value'] is None


def source_rows(report, **values):
    facts = {r['metric_code']: r['value'] for r in report['verified_facts']}
    values = {'total_assets': facts['total_assets'], 'total_equity': facts['total_equity'], **values}
    return [dict(metric_id=key, raw_label={'profit_before_tax':'Прибыль (убыток) до уплаты налога на прибыль', 'interest_expense':'Расходы в виде процентов',
                                       'operating_income':'Прибыль (убыток) от основной деятельности (стр.030-040+090)',
                                       'finance_cost':'Расходы по финансовой деятельности (стр.180+190+200+210)'}.get(key,key), value=str(value), unit='UZS_per_share' if key == 'eps_basic' else 'shares' if key in {'ordinary_shares', 'weighted_average_shares'} else 'UZS_thousand',
                 issuer_id=report['issuer']['id'], standard='NSBU', scope='separate', currency='UZS',
                 period_end='2026-06-30', period_start='2026-01-01' if key in {'eps_basic', 'profit_ordinary', 'weighted_average_shares'} else '2026-06-30',
                 kind='flow' if key in {'profit_ordinary', 'weighted_average_shares'} else 'per_share' if key == 'eps_basic' else 'stock',
                 quality='valid', role='PRIMARY', source_version='filing-1', source_url=report['sources'][0]['url'])
            for key, value in values.items()]


def inject(monkeypatch, rows):
    from financial_columns import observations
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [{}])
    monkeypatch.setattr(observations, 'nsbu', lambda _: deepcopy(rows))


def test_verified_debt_and_share_inputs_are_used_with_correct_units(report, monkeypatch):
    rows = source_rows(report, bank_borrowings_long=100, other_borrowings_long=20,
                       bank_borrowings_short=30, other_borrowings_short=40,
                       current_portion_long_term_debt=10, common_equity=500,
                       ordinary_shares=100, profit_ordinary=60, weighted_average_shares=80)
    inject(monkeypatch, rows)
    report['instrument'] = {'instrument_type': 'ordinary_share', 'last_price': 10000,
                            'market_as_of': '2026-07-01', 'freshness': {'status': 'fresh'}}
    out = metrics(report)
    assert out['interest_debt_to_equity']['value'] == pytest.approx(200 / 6375622697.23)
    assert out['eps_basic']['value'] == 750  # thousand UZS × 1000 / weighted shares
    assert out['eps_basic']['unit'] == 'UZS_per_share'
    assert out['price_to_book']['value'] == 2
    assert out['price_to_book']['market_as_of'] == '2026-07-01'
    assert out['price_to_book']['denominator_value'] == 5000
    assert out['eps_basic']['components']
    for row in out.values():
        if row['metric_code'] in NEW:
            assert row['name_ru'] and row['meaning_en'] and row['formula']


@pytest.mark.parametrize('change', [
    {'scope': 'consolidated'}, {'standard': 'MSFO'}, {'issuer_id': 'other'},
    {'period_end': '2025-06-30'}, {'quality': 'blocked'}, {'unit': 'USD_per_share'},
    {'period_start': '2026-04-01'}, {'role': 'COMPARATIVE'},
])
def test_eps_cannot_cross_contexts_or_use_quarterly_or_unverified_cells(report, monkeypatch, change):
    rows = source_rows(report, eps_basic=42)
    rows[-1].update(change)
    inject(monkeypatch, rows)
    assert metrics(report)['eps_basic']['value'] is None


def test_source_revision_must_reconcile_to_the_report_and_conflicts_stay_missing(report, monkeypatch):
    rows = source_rows(report, eps_basic=42)
    rows[0]['value'] = '123'
    inject(monkeypatch, rows)
    assert metrics(report)['eps_basic']['value'] is None
    rows = source_rows(report, eps_basic=42)
    rows.append({**rows[-1], 'value': '43'})
    inject(monkeypatch, rows)
    assert metrics(report)['eps_basic']['value'] is None


@pytest.mark.parametrize('profit,expected', [(0, 0), (-60, -750)])
def test_zero_and_losses_are_valid_eps_without_annualising(report, monkeypatch, profit, expected):
    inject(monkeypatch, source_rows(report, profit_ordinary=profit, weighted_average_shares=80, ordinary_shares=1000))
    assert metrics(report)['eps_basic']['value'] == expected


def test_reported_basic_eps_is_not_recomputed_from_current_shares(report, monkeypatch):
    inject(monkeypatch, source_rows(report, eps_basic=42, ordinary_shares=1000))
    out = metrics(report)['eps_basic']
    assert out['value'] == 42
    assert out['origin'] == 'reported'


@pytest.mark.parametrize('invalid', ['preferred', 'stale', 'undated', 'negative_equity', 'zero_shares'])
def test_price_to_book_requires_ordinary_equity_shares_and_a_usable_dated_price(report, monkeypatch, invalid):
    inject(monkeypatch, source_rows(report, common_equity=-500 if invalid == 'negative_equity' else 500,
                                   ordinary_shares=0 if invalid == 'zero_shares' else 100))
    report['instrument'] = {'instrument_type': 'preferred_share' if invalid == 'preferred' else 'ordinary_share',
                            'last_price': 10000, 'market_as_of': None if invalid == 'undated' else '2026-07-01',
                            'freshness': {'status': 'very_stale' if invalid == 'stale' else 'fresh'}}
    assert metrics(report)['price_to_book']['value'] is None


def test_blocked_filings_and_financial_sectors_do_not_gain_enterprise_metrics(report, monkeypatch):
    for status in ('quality_blocked', 'mapping_failed', 'no_source'):
        report['status'] = status
        out = service.public_report(report)
        assert out['ratios'] == []
        assert out.get('additional_ratios', []) == []
    report['status'] = 'available'
    for org in ('bank', 'insurance', 'investment_fund_ifrs_annual'):
        report['issuer']['organization_type'] = org
        keys = metrics(report).keys()
        assert not {'operating_margin', 'book_value', 'interest_debt_to_equity', 'liabilities_to_equity', 'ebit'} & keys
        if org in ('bank', 'insurance'):
            assert {'eps_basic', 'price_to_book', 'book_value_per_share'} <= keys


def test_ifrs_exact_aliases_keep_ordinary_equity_and_profit_separate():
    from financial_columns.ifrs import metric
    assert metric('Equity attributable to ordinary shareholders', 'BS') == 'common_equity'
    assert metric('Profit attributable to ordinary equity holders of the parent', 'PL') == 'profit_ordinary'
    assert metric('Equity attributable to owners of the parent', 'BS') == 'equity_owners'


@pytest.mark.parametrize('mode', ['revised_income', 'mixed_sources'])
def test_revised_income_and_mixed_source_versions_cannot_fill_eps(report, monkeypatch, mode):
    if mode == 'revised_income':
        rows = source_rows(report, eps_basic=42, net_income=1)
    else:
        rows = source_rows(report, profit_ordinary=60)
        rows += [{**r, 'source_version': 'filing-2'} for r in source_rows(report, weighted_average_shares=80)]
    inject(monkeypatch, rows)
    assert metrics(report)['eps_basic']['value'] is None


@pytest.mark.parametrize('ticker,debt,equity', [
    ('uztl', 5628836416 + 1936822167, 3030753112),
    ('uzal', 379419223.7 + 4386362917.1, 1099340322.3),
])
def test_real_nsbu_source_forms_include_current_debt_without_double_counting(report, monkeypatch, ticker, debt, equity):
    from financial_columns import nsbu
    source = json.loads((Path(__file__).parent / f'fixtures/openinfo/{ticker}_2025_complete_rows.json').read_text())
    rows = nsbu.rows(source, template='general')
    values = {r['metric_id']: r['current']['value'] for r in rows if r['metric_id']}
    report.update(period='2025', financial_as_of='2025-12-31')
    report['issuer']['ticker'] = ticker.upper()
    for fact in report['verified_facts']:
        fact['period'] = '2025'
        if fact['metric_code'] in values:
            fact['value'] = values[fact['metric_code']]
    doc = dict(issuer_id=report['issuer']['id'], scope='separate', period_end='2025-12-31',
               unit_scale='1000', currency='UZS', quality='valid', source_version='real-filing', rows=rows)
    for row in rows:
        row['source_url'] = report['sources'][0]['url']
    monkeypatch.setattr(source_store, 'read', lambda *a, **kw: [deepcopy(doc)])
    out = metrics(report)['interest_debt_to_equity']
    assert out['value'] == pytest.approx(debt / equity)
    assert out['numerator_value'] == pytest.approx(debt)


def test_ifrs_uses_approved_source_rows_and_includes_leases(report, monkeypatch):
    from financial_ingestion import publication
    from financial_columns import observations
    report.update(standard='ifrs', scope='consolidated')
    rows = source_rows(report, borrowings_short=100, borrowings_long=200, lease_liabilities=50, eps_basic=42)
    for row in rows:
        row.update(standard='MSFO', scope='consolidated')
    monkeypatch.setattr(publication, 'snapshots', lambda ticker, **kw: [{'period_end':'2026-06-30'}])
    monkeypatch.setattr(observations, 'ifrs', lambda docs: deepcopy(rows))
    out = metrics(report)
    assert out['interest_debt_to_equity']['value'] == pytest.approx(350 / 6375622697.23)
    assert out['eps_basic']['value'] == 42
    rows[-2]['value'] = None  # Missing leases are not zero.
    assert metrics(report)['interest_debt_to_equity']['value'] is None


@pytest.fixture
def biok_report(report, monkeypatch, tmp_path):
    # Real BIOK 2024 audited figures (p.4: assets/equity; p.5: net profit).
    # The price is an explicit test input, not a historical quote claim.
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    from financial_ingestion import publication
    monkeypatch.setattr(publication, 'snapshots', lambda *a, **kw: [])
    report.update(standard='ifrs', scope='separate', period='2024', financial_as_of='2024-12-31')
    report['issuer'].update(id='396', ticker='BIOK', name='Biokimyo AJ')
    values = dict(total_assets=174930061, total_equity=143292694, net_income=26037647)
    report['verified_facts'] = [dict(metric_code=k, value=v, period='2024',
        unit_normalized='thousand UZS', verification_status='verified') for k,v in values.items()]
    report['instrument'] = dict(instrument_type='ordinary_share', last_price=10000,
        market_as_of='2025-01-06', freshness={'status':'fresh'})
    return report


def share_basis():
    return json.loads((Path(__file__).parent / 'fixtures/biok_2024_share_basis.json').read_text())


def import_basis(basis):
    from financial_columns import share_disclosures
    return share_disclosures.record(basis, actor='test-reviewer', reason='Checked source lines')


def test_biok_2024_report_uses_dated_share_disclosures_without_financial_form_cells(biok_report):
    import_basis(share_basis())
    out = metrics(biok_report)
    assert out['eps_basic']['value'] == pytest.approx(26037647 * 1000 / 5713280)
    assert out['price_to_book']['value'] == pytest.approx(10000 / (143292694 * 1000 / 5713280))
    assert out['eps_basic']['basis'] == 'verified_share_disclosure'
    assert any(c.get('source_url') == share_basis()['source_url'] for c in out['eps_basic']['components'])


@pytest.mark.parametrize('change', [
    {'issuer_id':'78'}, {'ticker':'ABKZ'}, {'period_end':'2023-12-31', 'period_start':'2023-01-01'},
    {'scope':'consolidated'}, {'ordinary_only':False},
])
def test_different_issuer_period_scope_or_share_rights_cannot_fill_missing_metrics(biok_report, change):
    import_basis({**share_basis(), **change})
    out = metrics(biok_report)
    assert out['eps_basic']['value'] is None
    assert out['price_to_book']['value'] is None


def test_closing_shares_never_replace_missing_weighted_average(biok_report):
    basis = share_basis()
    del basis['weighted_average_shares']
    import_basis(basis)
    out = metrics(biok_report)
    assert out['price_to_book']['value'] is not None
    assert out['eps_basic']['value'] is None
    assert out['eps_basic']['missing_inputs'] == ['weighted_average_shares']


def test_weighted_shares_must_cover_the_whole_income_period(biok_report):
    import_basis({**share_basis(), 'period_start':'2024-04-01'})
    out = metrics(biok_report)
    assert out['price_to_book']['value'] is not None
    assert out['eps_basic']['value'] is None


def test_nsbu_uses_share_counts_but_never_borrows_ifrs_profit_or_equity(biok_report):
    import_basis(share_basis())
    biok_report['standard'] = 'nsbu'
    for fact in biok_report['verified_facts']:
        fact['value'] /= 2
    out = metrics(biok_report)
    assert out['eps_basic']['value'] == pytest.approx(26037647 / 2 * 1000 / 5713280)
    assert out['price_to_book']['value'] == pytest.approx(10000 / (143292694 / 2 * 1000 / 5713280))


def test_share_disclosures_cannot_override_conflicting_filing_inputs(biok_report, monkeypatch):
    import_basis(share_basis())
    from financial_analysis import report_investor_metrics as subject
    # Existing source conflicts/blocks remain binding, even with a supplemental disclosure.
    rows = []
    for key,value in [('total_assets',174930061),('total_equity',143292694),('eps_basic',42)]:
        rows.append(dict(issuer_id='396', standard='MSFO', scope='separate', source_version='filing',
            source_url='https://openinfo.uz/source', metric_id=key, value=str(value),
            period_end='2024-12-31', period_start='2024-01-01' if key=='eps_basic' else '2024-12-31',
            unit='UZS_per_share' if key=='eps_basic' else 'UZS_thousand', quality='valid', role='PRIMARY'))
    rows.append({**rows[-1], 'value':'43'})
    monkeypatch.setattr(subject, '_load', lambda _: rows)
    assert metrics(biok_report)['eps_basic']['value'] is None


@pytest.mark.parametrize('change', [{'unit':'UZS_thousand'}, {'ordinary_shares':-1},
    {'weighted_average_shares':0}, {'ordinary_only':True,'source_lines':{}}, {'source_url':''}])
def test_share_import_requires_evidence_and_valid_units(biok_report, change):
    with pytest.raises(ValueError):
        import_basis({**share_basis(), **change})


def test_conflicting_share_disclosures_are_withheld_until_explicit_replacement(biok_report):
    from financial_columns import share_disclosures
    first = import_basis(share_basis())
    changed = {**share_basis(), 'ordinary_shares':'6000000'}
    with pytest.raises(ValueError, match='replace'):
        import_basis(changed)
    assert share_disclosures.read('396', 'BIOK', '2024-12-31', 'separate')['ordinary_shares'] == '5713280'
    second = share_disclosures.record(changed, actor='reviewer', reason='Explicit correction', replace=True)
    assert first != second


@pytest.mark.parametrize('full_period_is_stored', [True, False])
def test_nested_period_rights_conflict_blocks_eps(biok_report, tmp_path, monkeypatch, full_period_is_stored):
    from financial_columns import share_disclosures

    full_period = share_basis()
    short_period = {**full_period, 'period_start': '2024-07-01', 'ordinary_only': False,
                    'source_url': 'https://example.org/test-only-conflicting-rights'}
    stored, reviewed = (full_period, short_period) if full_period_is_stored else (short_period, full_period)
    path = tmp_path / 'reviewed.json'
    path.write_text(json.dumps([reviewed]), encoding='utf-8')
    monkeypatch.setattr(share_disclosures, 'REVIEWED', path)
    import_basis(stored)

    assert share_disclosures.read('396', 'BIOK', '2024-12-31', 'separate') is None
    assert metrics(biok_report)['eps_basic']['value'] is None

    share_disclosures.record(full_period, actor='reviewer', reason='Reconciled nested period rights', replace=True)
    assert metrics(biok_report)['eps_basic']['value'] == pytest.approx(26037647 * 1000 / 5713280)


def test_equivalent_date_formats_cannot_hide_conflicting_averages(biok_report, tmp_path, monkeypatch):
    from financial_columns import share_disclosures

    path = tmp_path / 'reviewed.json'
    reviewed = {**share_basis(), 'period_start': '20240101', 'weighted_average_shares': '5713281'}
    path.write_text(json.dumps([reviewed]), encoding='utf-8')
    monkeypatch.setattr(share_disclosures, 'REVIEWED', path)
    import_basis(share_basis())

    assert share_disclosures.read('396', 'BIOK', '2024-12-31', 'separate') is None
    assert metrics(biok_report)['eps_basic']['value'] is None

def test_biok_exchange_identity_matches_the_source_issuer():
    from entity_resolver import resolve_security
    assert resolve_security({'ticker': 'BIOK', 'isin': 'UZ7025870005'})['org_id'] == '396'
    assert resolve_security({'ticker': 'ABKZ', 'isin': 'UZ7047650005'})['org_id'] == '78'


@pytest.mark.parametrize('variant', ['ordinary_only', 'preferred', 'wrong_identity', 'wrong_date'])
def test_real_biok_form5_supplies_dated_book_inputs_without_substituting_eps(report, variant):
    from financial_analysis.report_investor_metrics import calculate
    from financial_columns.share_disclosures import form5_basis

    source = json.loads(Path('tests/fixtures/openinfo/biok_2026q3_equity.json').read_text(encoding='utf-8'))
    if variant == 'preferred':
        rows = source['sheets'][0]['source_rows']
        for row in rows:
            if row['row'] in (34, 39):
                row['cells'][8] = 100
            if row['row'] == 37:
                row['cells'][8] = 5713380
    basis = form5_basis(source, ticker='BIOK', issuer_id='396', tin='200240495' if variant == 'wrong_identity' else source['tin'],
                        period_end='2026-06-30' if variant == 'wrong_date' else source['period_end'])
    if variant in {'wrong_identity', 'wrong_date'}:
        assert basis is None
        return
    assert basis['ordinary_shares'] == '5713280'
    assert 'weighted_average_shares' not in basis
    assert basis['ordinary_only_at_end'] == (variant == 'ordinary_only')
    report['issuer'].update(id='396', ticker='BIOK')
    report.update(standard='nsbu', period='2026Q3', financial_as_of='2026-09-30')
    report['instrument'] = {'instrument_type': 'ordinary_share', 'last_price': 14301,
                            'market_as_of': '2026-11-12', 'freshness': {'status': 'fresh'}}
    report['verified_facts'] = [
        {'metric_code': 'total_equity', 'value': 130595895, 'period': '2026Q3',
         'unit_normalized': 'thousand UZS', 'verification_status': 'verified'},
        {'metric_code': 'net_income', 'value': 12628226, 'period': '2026Q3',
         'unit_normalized': 'thousand UZS', 'verification_status': 'verified'},
    ]
    result = {r['metric_code']: r for r in calculate(report, [], {**basis, 'verification_status': 'verified'})}
    expected = pytest.approx(14301 * 5713280 / 130595895000) if variant == 'ordinary_only' else None
    assert result['price_to_book']['value'] == expected
    assert result['price_to_book']['share_disclosure_url'] == source['source_url']
    assert result['eps_basic']['value'] is None
    assert result['eps_basic']['closing_share_count_verified'] is True
    assert result['eps_basic']['missing_inputs'] == ['profit_ordinary', 'weighted_average_shares']

@pytest.mark.parametrize('variant', [
    'new', 'wrong_issuer', 'corroborates', 'count_conflict', 'rights_conflict', 'different_period_rights',
    'complete_reviewed_basis',
])
def test_openinfo_equity_attachment_is_checked_against_reviewed_basis(tmp_path, monkeypatch, report, variant):
    from catalogue import history
    from collectors.openinfo import transport
    from financial_analysis.report_investor_metrics import calculate
    from financial_columns import share_disclosures

    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'share-disclosures.db'))
    source = json.loads(Path('tests/fixtures/openinfo/biok_2026q3_equity.json').read_text(encoding='utf-8'))
    reviewed = share_disclosures.form5_basis(source, ticker='BIOK', issuer_id='396',
                                             tin='200468069', period_end='2026-09-30')
    reviewed['source_url'] = 'https://openinfo.uz/uz/reports/jsc/quarter/18938'
    if variant not in {'new', 'wrong_issuer'}:
        if variant == 'count_conflict':
            reviewed['ordinary_shares'] = '5713281'
        if variant == 'rights_conflict':
            reviewed['ordinary_only_at_end'] = False
        if variant == 'different_period_rights':
            del reviewed['ordinary_only_at_end']
            reviewed['ordinary_only'] = False
        if variant == 'complete_reviewed_basis':
            reviewed.update(weighted_average_shares='5700000', ordinary_only=True)
            reviewed['source_lines'].update(weighted_average_shares='Test-only audited period average',
                                            ordinary_only='Test-only period-wide rights evidence')
    path = tmp_path / 'reviewed.json'
    path.write_text(json.dumps([] if variant in {'new','wrong_issuer'} else [reviewed]), encoding='utf-8')
    monkeypatch.setattr(share_disclosures, 'REVIEWED', path)
    calls = []
    def detail(session, path):
        assert path == '/reports/jsc/quarter/18938/'
        return {'id': 18938, 'organization': {'id': 78 if variant == 'wrong_issuer' else 396},
                'organization_inn': 200468069, 'int_report': source['source_url']}
    def workbook(session, url):
        calls.append(url)
        return source
    monkeypatch.setattr(transport, '_json_get', detail)
    monkeypatch.setattr(history, '_parse_workbook_uncached', workbook)
    query = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=quarter&org_type=jsc&report_id=18938'
    args = dict(ticker='BIOK', issuer_id='396', period_end='2026-09-30', excel_url=query)
    key = ('396', 'BIOK', '2026-09-30', 'separate')
    if variant == 'complete_reviewed_basis':
        report['issuer'].update(id='396', ticker='BIOK')
        report.update(standard='nsbu', period='2026Q3', financial_as_of=key[2], scope=key[3])
        report['verified_facts'] = [dict(metric_code='net_income', value=12628226, period='2026Q3',
                                         unit_normalized='thousand UZS', verification_status='verified')]

        def eps():
            rows = calculate(report, [], share_disclosures.read(*key))
            return next(row for row in rows if row['metric_code'] == 'eps_basic')

        assert eps()['value'] == pytest.approx(12628226000 / 5700000)
    assert share_disclosures.collect_form5(None, **args) is (
        variant in {'new', 'corroborates', 'different_period_rights', 'complete_reviewed_basis'}
    )
    assert calls == ([] if variant == 'wrong_issuer' else [source['source_url']])
    assert share_disclosures.collect_form5(None, **args) is False
    basis = share_disclosures.read(*key)
    if variant == 'complete_reviewed_basis':
        assert eps()['value'] == pytest.approx(12628226000 / 5700000)
        assert {part['source_url'] for part in eps()['components'] if part.get('unit') == 'shares'} == {
            reviewed['source_url'],
        }
    if variant in {'count_conflict', 'rights_conflict'}:
        assert basis is None
        corrected = share_disclosures.form5_basis(source, ticker='BIOK', issuer_id='396',
                                                   tin='200468069', period_end='2026-09-30')
        share_disclosures.record(corrected, actor='reviewer', reason='Compared the filed share classes', replace=True)
        basis = share_disclosures.read(*key)
        assert basis['source_url'] == source['source_url']
        changed_path = tmp_path / 'updated-reviewed.json'
        changed_path.write_text(json.dumps([{**reviewed, 'ordinary_shares': '5713282'}]), encoding='utf-8')
        monkeypatch.setattr(share_disclosures, 'REVIEWED', changed_path)
        assert share_disclosures.read(*key) is None
    assert (basis or {}).get('ordinary_shares') == (None if variant == 'wrong_issuer' else '5713280')

CODES = {'operating_income':'100', 'finance_cost':'170', 'interest_expense':'180', 'profit_before_tax':'240'}


def _form2(report, ticker, period, end, **values):
    report['issuer'].update(id='78', ticker=ticker)
    report.update(period=period, financial_as_of=end)
    for f in report['verified_facts']:
        f['period'] = report['period']
    rows = source_rows(report, **{k: v for k, v in values.items() if v is not None})
    for row in rows:
        row.update(period_end=end, source_url='https://openinfo.uz/ru/reports/to_pdf31816/')
        if row['metric_id'] in CODES:
            row.update(period_start=end[:4] + '-01-01', source_form='F2', source_code=CODES[row['metric_id']])
    from financial_analysis.report_investor_metrics import calculate
    return {r['metric_code']: r for r in calculate(report, rows)}


@pytest.mark.parametrize('operating,pretax,expense,expected,control,flagged', [
    # ABKZ 9M 2026: line 100 is the EBIT; 240 + 180 only checks it.
    (8607795, 7603980, -1110029, 8607795, 8714009, False),
    (-100, -200, -50, -100, -150, True),
    (8607795, 7603980, None, 8607795, None, False),
    (None, 7603980, -1110029, None, 8714009, False),
])
def test_abkz_9m_2026_ebit_is_form2_line_100_with_240_plus_180_as_control(
        report, operating, pretax, expense, expected, control, flagged):
    result = _form2(report, 'ABKZ', '2026Q3', '2026-09-30', operating_income=operating,
                    profit_before_tax=pretax, interest_expense=expense)['ebit']
    assert result['value'] == expected
    assert result.get('control_value') == control
    assert ('EBIT_CONTROL_DIVERGENCE' in (result.get('flags') or [])) is flagged
    if expected is None:
        assert result['reason_code'] == 'EBIT_INPUTS_MISSING'
    else:
        assert {c['source_code'] for c in result['components']} == {'100'}
        assert result['formula'] == 'F2/100'


@pytest.mark.parametrize('ticker,period,end,lines,ebit,control,deviation,flagged,other', [
    # Openinfo quarterly JSC report 19045, Form 2, 9M 2026.
    ('UZIR', '2026Q3', '2026-09-30', dict(operating_income=365426685, profit_before_tax=6411975,
     interest_expense=-23754420, finance_cost=-408549599), 365426685, 30166395, 0.9174, True, 384795179),
    # Openinfo annual JSC report 3748, Form 2, 2020.
    ('UZNGP', '2020', '2020-12-31', dict(operating_income=3374551670, profit_before_tax=3666008636,
     interest_expense=-233738875, finance_cost=-2843712813), 3374551670, 3899747511, 0.1556, True, 2609973938),
    # Openinfo annual JSC report 6116, Form 2, 2025: FX losses sit outside EBIT, the gap stays under 15 %.
    ('UZTL', '2025', '2025-12-31', dict(operating_income=1431367549, profit_before_tax=742054818,
     interest_expense=-564381520, finance_cost=-1652954567), 1431367549, 1306436338, 0.0873, False, 1088573047),
])
def test_real_form2_ebit_control_and_other_finance_costs(report, ticker, period, end, lines, ebit, control,
                                                          deviation, flagged, other):
    result = _form2(report, ticker, period, end, **lines)
    assert result['ebit']['value'] == ebit
    assert result['ebit']['control_value'] == control
    assert result['ebit']['control_deviation'] == pytest.approx(deviation, abs=1e-4)
    assert ('EBIT_CONTROL_DIVERGENCE' in (result['ebit'].get('flags') or [])) is flagged
    cost = result['fx_and_other_finance_cost']
    assert cost['value'] == other
    assert {c['source_code'] for c in cost['components']} == {'170', '180'}
    missing = _form2(report, ticker, period, end, **{**lines, 'finance_cost': None})['fx_and_other_finance_cost']
    assert (missing['value'], missing['reason_code']) == (None, 'FX_OTHER_FINANCE_COST_INPUTS_MISSING')


@pytest.mark.parametrize('attribution', ['direct', 'minority', 'missing', 'conflict'])
def test_consolidated_eps_and_book_use_only_parent_common_amounts(report, attribution):
    from financial_analysis.report_investor_metrics import calculate
    report['scope'] = 'consolidated'
    for fact in report['verified_facts']:
        if fact['metric_code'] in {'total_equity', 'net_income'}:
            fact['value'] = {'total_equity':120000000, 'net_income':350000}[fact['metric_code']]
    values = {}
    if attribution in {'direct','conflict'}:
        values.update(equity_owners=100000000, profit_owners=300000)
    if attribution in {'minority','conflict'}:
        values.update(nci=20000000 if attribution=='minority' else 10000000,
                      profit_nci=50000 if attribution=='minority' else 10000)
    rows = source_rows(report, **values)
    for row in rows:
        row['scope'] = report['scope']
        if row['metric_id'] in {'profit_owners','profit_nci'}:
            row['period_start'] = '2026-01-01'
    basis = dict(verification_status='verified', issuer_id=report['issuer']['id'], ticker=report['issuer']['ticker'],
                 scope='consolidated', period_start='2026-01-01', period_end='2026-06-30', ordinary_only=True,
                 ordinary_shares=10000000, weighted_average_shares=1500000)
    report['instrument'] = dict(instrument_type='ordinary_share', market_as_of='2026-08-01', last_price=8000,
                                freshness={'status':'fresh'})
    out = {r['metric_code']:r for r in calculate(report, rows, basis)}
    valid = attribution in {'direct','minority'}
    assert out['eps_basic']['value'] == (200 if valid else None)
    assert out['book_value_per_share']['value'] == (10000 if valid else None)
    assert out['price_to_book']['value'] == (0.8 if valid else None)


def test_reviewed_240_day_share_history_weights_outstanding_shares_and_splits():
    from financial_columns.share_disclosures import _validate
    start, change, end = '2026-01-01', '2026-05-01', '2026-08-28'
    base = dict(issuer_id='1', ticker='TEST', period_start=start, period_end=end, scope='separate',
                source_url='https://example.org/share-register', unit='shares', source_standard='NSBU',
                source_lines={'share_intervals':'Reviewed register and corporate actions, cross-checked to closing count'},
                share_intervals=[{'from':start, 'issued':1100000, 'treasury':100000},
                                 {'from':change, 'issued':2100000, 'treasury':100000}])
    out = _validate(base)
    assert out['weighted_average_shares'] == '1500000'
    assert out['ordinary_shares'] == '2000000'
    split = deepcopy(base)
    split['share_intervals'][1]['restatement_factor'] = 2
    assert _validate(split)['weighted_average_shares'] == '2000000'
    for bad in [[], [base['share_intervals'][1]], [base['share_intervals'][0]] * 2]:
        with pytest.raises(ValueError):
            _validate({**base, 'share_intervals':bad})


def test_nsbu_consolidated_supplement_reads_parent_and_preference_allocations_by_exact_label():
    from financial_columns.nsbu import rows
    source = {'sheets':[{'sheet':'Форма 2','source_rows':[
        {'row':1, 'cells':['Прибыль, приходящаяся на собственников материнской компании', 271, 0, 0, 300000, 0]},
        {'row':2, 'cells':['Права привилегированных акционеров на прибыль за период', 272, 0, 0, 10000, 0]},
        {'row':3, 'cells':['Проценты к получению', 240, 0, 0, 50, 0]}]}]}
    assert [r['metric_id'] for r in rows(source, template='general')] == ['profit_owners','preferred_profit_allocation',None]


def test_legacy_abkz_annual_and_quarterly_ebit_is_operating_profit_not_pretax_plus_interest():
    from financial_analysis.frames import df_to_annual, df_to_quarterly
    import pandas as pd
    rows = [('Прибыль (убыток) от основной деятельности (стр.0З0-040+090)',8607795),
            ('Прибыль (убыток) до уплаты налога на доходы прибыль) (стр.220+/-230)',7603980),
            ('Расходы в виде процентов',1110029)]
    frame = pd.DataFrame([dict(reporting_year=2026,quarter=3,title=k,value=v) for k,v in rows])
    for convert in (df_to_annual, df_to_quarterly):
        out = convert(frame)[0]
        assert (out['operating_income'],out['ebit']) == (8607795,8607795)
        assert convert(frame.iloc[:2])[0].get('ebit') == 8607795
        assert convert(frame.iloc[1:])[0].get('ebit') is None


def test_quote_basis_split_and_recent_trade_without_using_unpublished_balance(report, monkeypatch):
    from corporate_actions import ShareAction
    import corporate_actions
    inject(monkeypatch, source_rows(report, common_equity=500, ordinary_shares=100))
    monkeypatch.setattr(corporate_actions, 'actions_for', lambda t:[ShareAction('2026-07-15', 2, 'split', 'https://example.org/split')])
    report['instrument'] = dict(instrument_type='ordinary_share', market_as_of='2026-08-01', last_price=2000,
                                valuation_as_of='2026-09-01', freshness={'status':'stale','days_since_trade':31})
    out = metrics(report)
    assert out['price_to_book']['value'] == 0.8
    assert out['book_value_per_share']['value'] == 5000
    report['sources'][0]['publication_date']='2026-09-02'
    assert metrics(report)['price_to_book']['value'] is None


def test_consolidated_income_requires_physical_scoped_source_and_never_borrows_separate_snapshot(report,monkeypatch):
    import issuer_financials as fin
    from financial_columns import source_store
    issuer=dict(id='383',ticker='UZMK',name='Uzmetkombinat',sector='metallurgy',isin='UZ7012040003',index={})
    monkeypatch.setattr(fin,'get_financials_series',lambda *a:{'2025':{'net_income':999,'total_assets':500}})
    monkeypatch.setattr(fin,'get_financials_series_quarterly',lambda *a:{})
    monkeypatch.setattr(fin,'report_rows',lambda *a:[])
    monkeypatch.setattr(fin,'get_all_ratios',lambda:{})
    snapshot=fin.financial_snapshot(issuer,'nsbu','2025','consolidated')
    assert snapshot['current_values'].get('net_income') is None


def test_class_claims_weighted_eps_and_distinct_closing_estimate(report):
    from financial_analysis.report_investor_metrics import calculate
    amounts={'net_income':350000, 'total_equity':120000000}
    for fact in report['verified_facts']:
        if fact['metric_code'] in amounts:
            fact['value']=amounts[fact['metric_code']]
    rows=source_rows(report, preferred_profit_allocation=50000, preferred_equity_claim=20000000,
                     weighted_average_shares=1500000, ordinary_shares=2000000)
    next(r for r in rows if r['metric_id']=='preferred_profit_allocation')['period_start']='2026-01-01'
    result={r['metric_code']:r for r in calculate(report,rows)}
    assert result['eps_basic']['value']==200
    assert result['eps_closing_estimate']['value']==150
    assert result['eps_closing_estimate']['calculation_status']=='approximate'
    assert result['book_value_per_share']['value']==50000


def test_latest_publication_isolated_by_scope_including_rollbacks(report, tmp_path, monkeypatch):
    from reporting import store
    monkeypatch.setenv('SECTOR_ANALYSIS_DB',str(tmp_path/'sectors.db'))
    for scope in ('separate','consolidated'):
        filing={**deepcopy(report), 'scope':scope,'version':scope,'status':'available'}
        store.record_report(filing)
    issuer=report['issuer']['id']
    assert store.latest_publication(issuer,report['language'],'nsbu')['scope']=='separate'
    assert store.latest_publication(issuer,report['language'],'nsbu','consolidated')['scope']=='consolidated'
    assert store.rollback('consolidated','test','verified consolidated report')
    assert store.publication_version({**report,'scope':'separate'})=='separate'


def test_historical_quote_is_only_taken_from_same_issue_on_or_before_publication(monkeypatch, tmp_path):
    from catalogue import market_store
    from catalogue.storage import get_catalog_conn
    monkeypatch.setenv('CATALOG_DB_PATH',str(tmp_path/'history.db'))
    c=get_catalog_conn()
    with c:
        for isin, day, price in [('UZ7047650005','20250701',8000),('UZ7047650005','2025-07-11',9000),
                                ('UZ7025870005','2025-07-04',7000)]:
            c.execute('INSERT INTO catalog_quote_history(isin,trade_date,close_price,quantity) VALUES(?,?,?,?)',(isin,day,price,1))
    c.close()
    assert market_store.quote_at('UZ7047650005','2025-07-05')['close_price']==8000
    assert market_store.quote_at('UZ7047650005','2025-06-01')=={}


def test_trade_day_reads_the_size_of_one_recorded_day(monkeypatch, tmp_path):
    from catalogue import market_store
    from catalogue.storage import get_catalog_conn
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path/'days.db'))
    c = get_catalog_conn()
    with c:
        for isin, day, qty, turnover in [('UZ7045570007', '20260911', 1, 178000), ('UZ7045570007', '2026-08-20', 40, 7120000)]:
            c.execute('INSERT INTO catalog_quote_history(isin,trade_date,close_price,quantity,turnover) VALUES(?,?,?,?,?)',
                      (isin, day, 178000, qty, turnover))
    c.close()
    assert market_store.trade_day('UZ7045570007', '2026-09-11') == {'quantity': 1, 'turnover': 178000}
    assert market_store.trade_day('UZ7045570007', '2026-08-20')['turnover'] == 7120000
    assert market_store.trade_day('UZ7045570007', '2026-09-12') is None


def test_ebit_control_trace_adds_the_positive_interest_charge(report):
    from financial_analysis.report_investor_metrics import calculate
    rows = source_rows(report, operating_income=-120, profit_before_tax=-200, interest_expense=-50)
    for row in rows[-3:]:
        row.update(period_start='2026-01-01',source_form='F2', source_code=CODES[row['metric_id']])
    result = next(r for r in calculate(report,rows) if r['metric_code']=='ebit')
    assert result['denominator_value'] is None
    assert result['value'] == -120
    assert result['control_formula'] == 'F2/240 + interest expense (F2/180)'
    assert result['control_addends'] == [-200,50]
    assert 'addends' not in result


def test_nsbu_statement_matrix_calculates_quarterly_and_trailing_ebit_from_comparable_flows(report):
    from financial_columns.derived import enrich
    from financial_columns.periods import calculate
    labels = {'100': 'Прибыль (убыток) от основной деятельности (стр.030-040+090)',
              '170': 'Расходы по финансовой деятельности (стр.180+190+200+210)',
              '180': 'Расходы в виде процентов', '240': 'Прибыль до уплаты налога'}
    rows=[]
    for end, operating, pretax, expense, finance in [('2025-09-30',90,100,-20,-30),('2025-12-31',150,160,-30,-45),
                                                     ('2026-06-30',70,80,-10,-12),('2026-09-30',120,140,-15,-25)]:
        for key, code, value in [('operating_income','100',operating),('profit_before_tax','240',pretax),
                                 ('interest_expense','180',expense),('finance_cost','170',finance)]:
            rows.append(dict(metric_id=key,value=str(value), quality='valid', issuer_id='78', scope='separate',
                             standard='NSBU', unit='UZS_thousand',currency='UZS', period_start=end[:4]+'-01-01',
                             period_end=end,kind='flow',source_version=end,source_form='F2',source_code=code,
                             role='PRIMARY',raw_label=labels[code]))
    out = enrich(rows,template='industry')
    financials=[r for r in out if r['metric_id']=='ebit']
    assert {r['formula'] for r in financials} == {'F2/100 operating profit'}
    assert calculate(financials,'2026-09-30','quarter')['value']=='50'
    assert calculate(financials,'2026-09-30','ttm')['value']=='180'
    latest = next(r for r in financials if r['period_end'] == '2026-09-30')
    assert (latest['control_value'], latest['flags']) == ('155', ['EBIT_CONTROL_DIVERGENCE'])
    other=[r for r in out if r['metric_id']=='fx_and_other_finance_cost']
    assert calculate(other,'2026-09-30','ttm')['value']=='15'
    without = [r for r in rows if r['source_code'] != '100']
    assert not any(r['metric_id']=='ebit' for r in enrich(without,template='industry'))
    assert not any(r['metric_id'] in {'ebit','fx_and_other_finance_cost'} for r in enrich(rows,template='leasing'))


def test_ebit_rechecks_label_and_source_code_on_previously_imported_cells(report):
    from financial_analysis.report_investor_metrics import calculate
    rows=source_rows(report,operating_income=300,profit_before_tax=200,interest_expense=-50)
    for row,code,label in zip(rows[-3:],('100','240','180'),('Доход от инвестиций','Прибыль до уплаты налога','Расходы в виде процентов')):
        row.update(source_form='F2',source_code=code,raw_label=label,period_start='2026-01-01')
    assert next(r for r in calculate(report,rows) if r['metric_code']=='ebit')['value'] is None
    rows[-3].update(raw_label='Прибыль (убыток) от основной деятельности', source_code='110')
    assert next(r for r in calculate(report,rows) if r['metric_code']=='ebit')['value'] is None
    rows[-3]['source_code'] = '100'
    assert next(r for r in calculate(report,rows) if r['metric_code']=='ebit')['value'] == 300


@pytest.mark.parametrize('liabilities,expected', [(1645196, 2.3009059456), (1645000, 2.3009059456), (1545196, None)])
def test_orgs_equity_valuation_survives_an_asset_subtotal_while_the_totals_agree_within_one_percent(report, monkeypatch, liabilities, expected):
    # Openinfo quarterly JSC 19145, Form 1 lines 130, 390, 400, 410, 440, 480, 770 and 780.
    end = '2026-09-30'
    report.update(period='2026Q3', financial_as_of=end)
    report['issuer'].update(id='611', ticker='ORGS')
    report['verified_facts'] = [dict(metric_code=k, value=v, period='2026Q3', unit_normalized='thousand UZS',
                                     verification_status='verified') for k, v in
                                [('total_assets', 6091071), ('total_equity', 4445874), ('total_liabilities', 1645196)]]
    rows = source_rows(report, share_capital=666680, treasury_shares=0, noncurrent_assets=3053240,
                       current_assets=2880124, total_liabilities=liabilities, total_equity_liabilities=6091071)
    for row in rows:
        row.update(source_form='F1', period_start=end, period_end=end)
    inject(monkeypatch, rows)
    report['instrument'] = {'instrument_type':'ordinary_share', 'isin':'UZ7023070004', 'ticker':'ORGS',
                            'last_price':15344, 'market_as_of':'2026-11-20', 'valuation_as_of':'2026-11-20',
                            'freshness':{'status':'fresh'}}
    result = metrics(report)
    assert result['price_to_book']['value'] == (pytest.approx(expected) if expected else None)
    assert result['book_value_per_share']['value'] == (pytest.approx(6668.6776264) if expected else None)


@pytest.mark.parametrize('conflict', [None, 'unreviewed', 'same_document', 'same_filing_alias', 'wrong_revision',
                                      'wrong_total', 'conflicting_funding', 'ambiguous_revision'])
def test_orgs_2025_share_basis_with_independently_reviewed_assets(report, conflict):
    from financial_analysis.report_investor_metrics import calculate
    from financial_columns.observations import check

    annual = 'https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=annual&org_type=jsc&report_id=6166&lang=ru'
    comparative = 'https://new-api.openinfo.uz/api/v2/reports/jsc/quarter/18254/'
    end = '2025-12-31'
    report.update(period='2025', financial_as_of=end, standard='nsbu', scope='separate')
    report['issuer'].update(id='611', ticker='ORGS')
    amounts = dict(total_assets=8168369, total_equity=4568663, total_liabilities=3599706, net_income=564912)
    corrected = dict(provider='reviewed_correction', document_id='correction:annual-assets', url=comparative)
    if conflict == 'unreviewed':
        corrected['provider'] = 'openinfo/catalog'
    if conflict == 'same_document':
        corrected['url'] = annual
    if conflict == 'same_filing_alias':
        corrected['url'] = 'https://new-api.openinfo.uz/api/v2/reports/jsc/annual/6166/'
    if conflict == 'wrong_total':
        amounts['total_assets'] += 100
    report['verified_facts'] = [
        dict(metric_code=k, value=v, source=corrected if k=='total_assets' else {'url': annual},
             source_url=corrected['url'] if k=='total_assets' else annual, period='2025',
             verification_status='verified', unit_normalized='thousand UZS')
        for k,v in amounts.items()]
    raw = {**amounts, 'total_assets':0, 'total_equity_liabilities':8168369, 'share_capital':666680,
           'treasury_shares':0}
    if conflict == 'conflicting_funding':
        raw['total_equity_liabilities'] += 100
    rows = [dict(metric_id=k,value=str(v),unit='UZS_thousand',quality='valid',issuer_id='611',
                 scope='separate',standard='NSBU',source_version='annual-workbook',role='PRIMARY',
                 period_end=end,period_start='2025-01-01' if k=='net_income' else end,
                 source_url=comparative if conflict=='wrong_revision' else annual,
                 source_form='F2' if k=='net_income' else 'F1') for k,v in raw.items()]
    if conflict == 'ambiguous_revision':
        rows += [dict(r, source_version='another-workbook') for r in rows]
    check(rows)
    basis = dict(issuer_id='611', ticker='ORGS', scope='separate', verification_status='verified',
                 source_standard='NSBU', period_start='2025-01-01', period_end=end, ordinary_only=True,
                 closing_share_capital_thousand='666680', ordinary_shares='666680', weighted_average_shares='666680')
    ratios = {r['metric_code']: r['value'] for r in calculate(report, rows, basis)}
    assert ratios['eps_basic'] == (None if conflict else pytest.approx(564912000 / 666680))
    assert ratios['book_value_per_share'] == (None if conflict else pytest.approx(4568663000 / 666680))


@pytest.mark.parametrize('case', ['selected', 'archived', 'other_source', 'unreviewed', 'future', 'unknown_date', 'wrong_profit', 'mixed_primary'])
def test_infb_2024_eps_in_selected_audited_comparative(report, case):
    from financial_analysis import report_investor_metrics as subject

    url = 'https://openinfo.uz/media/int_report/331268b4-7c2d-409e-a015-c28788410c80.pdf'
    report.update(standard='ifrs', scope='consolidated', period='2024', financial_as_of='2024-12-31')
    report['issuer'].update(id='25', ticker='INFB', organization_type='bank')
    report['instrument'] = {'instrument_type':'ordinary_share', 'valuation_as_of':'2026-11-24'}
    report['verified_facts'] = [dict(metric_code='net_income', value=167712000,
        period='2024', period_end='2024-12-31', unit_normalized='thousand UZS', verification_status='verified',
        source_url=url if case != 'other_source' else 'https://openinfo.uz/media/msfo/different.pdf')]
    from financial_columns import observations
    meta = dict(scope='consolidated', period_start='2024-01-01', period_end='2024-12-31',
                audit_status='unknown' if case == 'unreviewed' else 'audited', role='COMPARATIVE')
    source = dict(pdf_url=url,
                  source_published_at=None if case in {'archived', 'unknown_date'} else
                                      '2027-01-01' if case == 'future' else '2026-07-08',
                  received_at=None if case == 'unknown_date' else '2026-09-23')
    base = dict(source_form='PL', source_code=None, raw_label='Filed value', page=9, quality='valid', currency='UZS')
    snapshot = dict(org_id='25', id='approved-snapshot', payload=dict(classification=meta, source=source,
        source_rows=[dict(base, metric_id='net_income', kind='flow', unit='UZS_thousand', unit_scale='1000000',
                          raw_value='140000' if case == 'wrong_profit' else '167712'),
                     dict(base, metric_id='eps_basic', kind='per_share', unit='UZS_per_share', unit_scale='1', raw_value='239')]))
    rows = observations.ifrs([snapshot])
    if case == 'mixed_primary':
        rows.extend([{**r, 'role':'PRIMARY'} for r in rows])
    eps = next(r for r in subject.calculate(report, rows) if r['metric_code'] == 'eps_basic')
    if case in {'selected', 'archived', 'mixed_primary'}:
        assert eps['value'] == 239
        assert eps['components'][0]['role'] == ('PRIMARY' if case == 'mixed_primary' else 'COMPARATIVE')
        assert eps['components'][0]['source_url'] == url
    else:
        assert eps['value'] is None


def test_uzmk_issuer_pe_uses_full_ttm_when_basic_eps_inputs_are_missing(report, monkeypatch):
    from financial_analysis import report_investor_metrics as investor
    from server.terminal import service as terminal

    report['instrument'] = {'instrument_type': 'ordinary_share', 'valuation_as_of': '2026-09-10'}
    cap = 2_800_000_000_000  # controlled market input in UZS
    market = dict(market_cap=cap, first_quote_date='2026-09-09', last_quote_date='2026-09-10')
    monkeypatch.setattr(terminal, 'market_context', lambda: {'UZMK': market})
    current = dict(metric_id='net_income', issuer_id='383', standard='NSBU', scope='separate',
                   unit='UZS_thousand', kind='flow', quality='valid', period_start='2026-01-01',
                   period_end='2026-06-30', value='315887100', published_at='2026-07-30',
                   source_url='https://new-api.openinfo.uz/api/v2/reports/jsc/quarter/18751/',
                   source_version='18751', role='PRIMARY')
    prior = dict(current, period_start='2025-01-01', period_end='2025-06-30',
                 role='COMPARATIVE', value='21137276')
    annual = dict(prior, period_end='2025-12-31', value='284061318', role='PRIMARY',
                  published_at='2026-09-04', source_version='6187',
                  source_url='https://new-api.openinfo.uz/api/v2/reports/jsc/annual/6187/')
    rows = {'2026-06-30': [current, prior], '2025-12-31': [annual]}
    monkeypatch.setattr(investor, '_load', lambda r: rows.get(r['financial_as_of'], []))
    out = metrics(report)
    assert out['eps_basic']['missing_inputs'] == ['profit_ordinary', 'weighted_average_shares']
    pe = out['issuer_pe_ttm']
    profit = (315887100 + 284061318 - 21137276) * 1000
    assert pe['value'] == pytest.approx(cap / profit)
    assert pe['denominator_value'] == profit
    assert (pe['unit'], pe['period_start'], pe['period_end']) == ('ratio', '2025-07-01', '2026-06-30')
    assert pe['market_as_of'] == '2026-09-10'

    for field, value in [('excluded_classes', ['UZMKP']), ('last_quote_date', '2026-09-11'),
                         ('first_quote_date', '2026-09-01')]:
        with monkeypatch.context() as patch:
            patch.setitem(market, field, value)
            assert 'issuer_pe_ttm' not in metrics(report)
    for change in [{'scope': 'consolidated'}, {'value': None}, {'value': '-315887100'}]:
        with monkeypatch.context() as patch:
            patch.setitem(rows, '2025-12-31', [dict(annual, **change)])
            assert 'issuer_pe_ttm' not in metrics(report)

    # A blocked comparative in the selected filing must not be bypassed by
    # silently substituting the older, pre-revision interim statement.
    rows['2025-06-30'] = [dict(prior, role='PRIMARY')]
    rows['2026-06-30'] = [current, dict(prior, value=None, quality='blocked')]
    assert 'issuer_pe_ttm' not in metrics(report)


def leverage_report(report, monkeypatch, *, equity, liabilities, other_payables, loans=0, quality='valid'):
    for fact in report['verified_facts']:
        if fact['metric_code'] in {'total_equity', 'total_assets', 'total_liabilities'}:
            fact['value'] = {'total_equity': equity, 'total_liabilities': liabilities,
                             'total_assets': equity + liabilities}[fact['metric_code']]
    report['verified_facts'] = [f for f in report['verified_facts'] if f['metric_code'] != 'total_liabilities']
    rows = source_rows(report, total_liabilities=liabilities, bank_borrowings_long=0, other_borrowings_long=0,
                       bank_borrowings_short=loans, other_borrowings_short=0, current_portion_long_term_debt=0,
                       other_payables_line=other_payables)
    rows[-1].update(metric_id=None, source_form='F1', source_code='760', quality=quality)
    inject(monkeypatch, rows)
    return metrics(report)


def test_company_without_loans_still_has_a_debt_to_equity_ratio(report, monkeypatch):
    # BIOK, Openinfo quarterly report 18938 (30.09.2026): no loans, 36.9 bn of liabilities.
    out = leverage_report(report, monkeypatch, equity=130595895, liabilities=36921587, other_payables=480000)
    assert out['interest_debt_to_equity']['value'] == 0
    assert out['liabilities_to_equity']['value'] == pytest.approx(0.28272, abs=1e-5)
    assert out['liabilities_to_equity']['name_ru'] == 'Долг / капитал (D/E)'
    assert out['interest_debt_to_equity']['name_ru'] == 'Кредиты / капитал'
    assert 'flags' not in out['liabilities_to_equity']


@pytest.mark.parametrize(('share', 'quality', 'noted'), [
    (99.8, 'valid', True),    # URTS exchange, 30.09.2026
    (50.1, 'valid', True), (50, 'valid', False),
    (26.4, 'valid', False),   # UZMT, the next highest of 40 issuers
    (99.8, 'blocked', False),
])
def test_other_payables_are_named_only_where_they_are_most_of_the_liabilities(report, monkeypatch, share, quality, noted):
    item = leverage_report(report, monkeypatch, equity=1000, liabilities=16000, other_payables=share * 160,
                           quality=quality)['liabilities_to_equity']
    assert item['value'] == 16
    assert (item.get('flags') == ['OTHER_PAYABLES_DOMINATE']) is noted
    assert ('note_ru' in item) is noted
    if noted:
        assert item['note_ru'].startswith(f'{int(share)} % обязательств')


@pytest.mark.parametrize('equity', [0, -5])
def test_debt_to_equity_needs_positive_equity(report, monkeypatch, equity):
    item = leverage_report(report, monkeypatch, equity=equity, liabilities=100, other_payables=0)['liabilities_to_equity']
    assert item['value'] is None
    assert item['reason_code'] == 'LIABILITIES_INPUTS_MISSING'
