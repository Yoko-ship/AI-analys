"""An insurer's Финансы income statement carries its investment income (ТЗ v2 §4.3).

UZINP 2025 showed 64 bn before tax with an underwriting loss and no line in
between: 97 bn of investment and other income (стр.140, 160, 220, 280) was
never read. ALSM 2025 below is its filed form, thousands of UZS.
"""
import asyncio

from catalogue import organization
from financial_columns import insurance_history, source_store
from server.company import financials

ALSM_2025 = {'011': '266551214.15', '060': '218728844.62', '070': '-226179820.06', '080': '-7450975.44',
             '090': '-31569739.25', '110': '-30218276.89', '140': '43500742.28', '150': '4480027.59',
             '160': '12531681.96', '180': '12509427.93', '220': '-254530.15', '280': '0',
             '290': '16757179.4', '320': '14065147.4'}


def doc(period_end, amounts):
    rows = [{'source_form': 'INSURANCE_PL', 'source_code': code, 'current': {'value': value, 'quality': 'valid'}}
            for code, value in amounts.items()]
    return {'period_end': period_end, 'template': 'insurance', 'unit_scale': 1000, 'quality': 'valid', 'rows': rows}


def test_investment_income_is_the_top_level_lines_between_expenses_and_profit(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', ALSM_2025)])
    cells = insurance_history.cells('alsm', ['2025'])['2025']
    # 140 + 160 + 220 + 280, not 110 or 180 a second time: 55.78 bn.
    assert cells['investment_other_income'] == 55777894090
    assert cells['insurance_result'] == -7450975440
    assert cells['operating_expenses'] == 31569739250
    assert cells['profit_before_tax'] == cells['insurance_result'] - cells['operating_expenses'] + cells['investment_other_income']
    assert cells['premiums_written'] == 266551214150


def test_investment_income_is_withheld_when_profit_does_not_come_out_of_it(monkeypatch):
    broken = dict(ALSM_2025, **{'290': '40000000'})
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', broken)])
    history = insurance_history.cells('alsm', ['2025'])
    assert 'investment_other_income' not in history['2025']
    assert insurance_history.failed_periods(history) == ['2025']


def test_finansy_tab_shows_the_insurer_lines(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', ALSM_2025)])

    async def raw(*args):
        money = lambda v: {'unit': 'UZS', 'money': True, 'values': {'2025': v}}
        return {'ok': True, 'standard': 'NSBU', 'freq': 'annual', 'periods': ['2025'], 'data_gaps': [],
                'series': {'net_revenue': money(218728844620), 'gross_profit': money(-7450975440),
                           'operating_income': money(4480027590), 'operating_expenses': money(-11930000000),
                           'net_profit': money(14065147400)}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': 'alsm', 'company_name': 'ALSKOM', 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'insurance')
    result = asyncio.run(financials.financial_series('ALSM', 'annual'))
    series = result['series']
    assert series['investment_other_income']['values']['2025'] == 55777894090
    assert series['operating_expenses']['values']['2025'] == 31569739250
    assert series['net_revenue']['label_ru'] == 'Заработанные премии'
    assert 'gross_profit' not in series and 'operating_income' not in series
