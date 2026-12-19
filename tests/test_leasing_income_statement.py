"""A leasing company's income statement puts its interest cost under revenue
(ТЗ v2 §4.4). UZAL 2025 printed an operating margin of 82% (стр.100 571 bn of
694) and a net margin of 4%: its 529 bn of interest (стр.180) came after the
operating line. Its funding is its cost of sales: «Чистый доход от лизинга» =
010 + 180 = 165 bn, operating profit after interest = 100 + 180 = 42 bn, and
no gross profit (020 is nought, «валовая прибыль» would equal revenue).
"""
import asyncio

from catalogue import organization
from financial_columns import leasing_history, source_store
from server.company import financials

UZAL_2025 = {'010': '694333485.1', '020': '0', '100': '571365345.9', '180': '-529246344.7', '270': '28065468.3'}


def doc(period_end, amounts):
    rows = [{'source_form': 'F2', 'source_code': code, 'current': {'value': value, 'quality': 'valid'},
             'previous': {'value': None, 'quality': 'missing'}} for code, value in amounts.items()]
    return {'period_end': period_end, 'template': 'leasing', 'unit_scale': 1000, 'quality': 'valid', 'rows': rows}


def scaled(amounts, factor):
    return {code: str(float(value) * factor) for code, value in amounts.items()}


def test_leasing_lines_put_interest_under_revenue(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', UZAL_2025)])
    cells = leasing_history.cells('uzal', ['2025'])['2025']
    assert cells['interest_expense'] == 529246344700
    assert cells['net_leasing_income'] == 165087140400       # 694 − 529 = 165 bn
    assert cells['operating_income'] == 42119001200          # after interest
    assert round(float(cells['operating_margin']), 2) == 6.07


def test_a_quarter_is_its_three_months(monkeypatch):
    half, nine = scaled(UZAL_2025, 0.5), scaled(UZAL_2025, 0.75)
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-06-30', half), doc('2025-09-30', nine)])
    cells = leasing_history.cells('uzal', ['2025Q3'])['2025Q3']
    assert round(float(cells['net_leasing_income']) / 1e9, 2) == round(165.0871404 * 0.25, 2)


def test_finansy_tab_shows_the_leasing_rows_and_no_gross_profit(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', UZAL_2025)])

    async def raw(*args):
        money = lambda v: {'unit': 'UZS', 'money': True, 'values': {'2025': v}}
        return {'ok': True, 'standard': 'NSBU', 'freq': 'annual', 'periods': ['2025'], 'data_gaps': [],
                'series': {'net_revenue': money(694333485100), 'gross_profit': money(694333485100),
                           'operating_income': money(571365345900), 'net_profit': money(28065468300),
                           'gross_margin': {'unit': '%', 'money': False, 'values': {'2025': 100.0}},
                           'ebit_margin': {'unit': '%', 'money': False, 'values': {'2025': 0.82}}}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': 'uzal', 'company_name': "O'zagrolizing AJ", 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'financial')
    result = asyncio.run(financials.financial_series('UZAL', 'annual'))
    series = result['series']
    assert result['income_layout'] == 'leasing'
    assert series['net_leasing_income']['values']['2025'] == 165087140400
    assert series['interest_expense']['values']['2025'] == 529246344700
    assert series['operating_income']['values']['2025'] == 42119001200
    assert 'gross_profit' not in series and 'gross_margin' not in series and 'ebit_margin' not in series


def test_a_company_without_cost_of_sales_shows_no_gross_profit(monkeypatch):
    # CBSK, UZML: «валовая прибыль» equal to revenue is no gross profit at all.
    async def raw(*args):
        return {'ok': True, 'standard': 'NSBU', 'freq': 'annual', 'periods': ['2025', '2024'], 'data_gaps': [],
                'series': {'net_revenue': {'unit': 'UZS', 'money': True, 'values': {'2025': 50e9, '2024': 40e9}},
                           'gross_profit': {'unit': 'UZS', 'money': True, 'values': {'2025': 50e9, '2024': 30e9}},
                           'gross_margin': {'unit': '%', 'money': False, 'values': {'2025': 100.0, '2024': 75.0}}}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': 'cbsk', 'company_name': 'CBSK', 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'industrial')
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [])
    series = asyncio.run(financials.financial_series('CBSK', 'annual'))['series']
    assert series['gross_profit']['values'] == {'2024': 30e9}
    assert '2025' not in (series.get('gross_margin') or {}).get('values', {})


def test_a_quarter_next_to_a_filing_without_interest_is_not_computed(monkeypatch):
    # UZAL Q1 2026 left стр.180 blank: Q1 «net leasing income» was its whole
    # revenue and Q2 carried the half-year's interest (−216 bn).
    q1 = dict(scaled(UZAL_2025, 0.25), **{'180': '0'})
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2026-03-31', q1), doc('2026-06-30', scaled(UZAL_2025, 0.5))])
    assert leasing_history.cells('uzal', ['2026Q1', '2026Q2']) == {}
