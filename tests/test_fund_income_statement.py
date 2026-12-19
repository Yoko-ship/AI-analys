"""An investment fund's Финансы income statement reads its gains (ТЗ v2 §4.6).

UZNF 2025 files form №2 with revenue (010) at 0: its 1 834 bn of income sits
in other operating income (090: 1 662 bn) and dividends (120: 172 bn). Read
the commercial way the fund showed a revenue of 0 and nothing else.
"""
import asyncio

from catalogue import organization
from financial_columns import fund_history, source_store
from server.company import financials

UZNF_2025 = {'010': '0', '040': '-203250000', '090': '1662300000', '110': '171535000', '120': '171535000',
             '130': '0', '140': '0', '150': '0', '160': '0', '170': '0', '240': '1630585000', '270': '1403150000'}


def doc(period_end, amounts):
    rows = [{'source_form': 'F2', 'source_code': code, 'current': {'value': value, 'quality': 'valid'}}
            for code, value in amounts.items()]
    return {'period_end': period_end, 'template': 'fund', 'unit_scale': 1000, 'quality': 'valid', 'rows': rows}


def test_fund_income_is_dividends_interest_and_revaluation(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', UZNF_2025)])
    cells = fund_history.cells('uznf', ['2025'])['2025']
    assert cells['fund_income'] == 1833835000000
    assert cells['dividend_income'] == 171535000000
    assert cells['revaluation_other_income'] == 1662300000000
    assert 'interest_income' not in cells          # filed 0 beside other income: not used
    assert cells['fund_expenses'] == 203250000000
    assert cells['net_profit'] == 1403150000000


def test_an_empty_filing_gives_no_figures(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', {c: '0' for c in UZNF_2025})])
    assert fund_history.cells('uznf', ['2025']) == {}


def test_finansy_tab_shows_fund_lines_and_net_assets(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', UZNF_2025)])

    async def raw(*args):
        money = lambda v: {'unit': 'UZS', 'money': True, 'values': {'2025': v}}
        return {'ok': True, 'standard': 'NSBU', 'freq': 'annual', 'periods': ['2025'], 'data_gaps': [],
                'series': {'net_revenue': money(0), 'operating_income': money(1459050000000),
                           'net_profit': money(1403150000000), 'total_equity': money(29861540000000)}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': 'uznf', 'company_name': 'UZNF', 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'fund')
    result = asyncio.run(financials.financial_series('UZNF', 'annual'))
    series = result['series']
    assert result['income_layout'] == 'fund'
    assert series['fund_income']['values']['2025'] == 1833835000000
    assert 'net_revenue' not in series and 'operating_income' not in series
    assert series['total_equity']['label_ru'] == 'Стоимость чистых активов'
