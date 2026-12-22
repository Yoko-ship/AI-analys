"""An issuer that moves to the microfinance form keeps one series (ТЗ v2 §4.5).

DMMT2B filed form №2 for 2023–2025 and the microfinance form (MFI_PL) for 9M
2026; ACMT1B2 moved there from the bank form. The microfinance lines never
reached the common rows, so 2026 had no revenue or profit to compare. They now
map onto them — revenue = interest income (180) + non-interest income (470),
as for a bank's total income — and the first period on the new form says that
the comparison across it is approximate.
"""
import asyncio

from catalogue import organization
from financial_columns import bank_history, microfinance, source_store
from server.company import financials


def f2_doc(period_end):
    return {'period_end': period_end, 'template': 'jsc', 'unit_scale': 1000, 'quality': 'valid',
            'rows': [{'source_form': 'F2', 'source_code': '010', 'current': {'value': '1', 'quality': 'valid'}}]}


def mfi(values):
    return {field: {'unit': 'UZS', 'money': True, 'statement_section': 'income', 'values': dict(v)} for field, v in values.items()}


def run(monkeypatch, kind='microfinance'):
    async def raw(*args):
        return {'ok': True, 'standard': 'NSBU', 'freq': 'quarterly', 'periods': ['2026Q1', '2025Q4', '2025Q3'],
                'data_gaps': [], 'series': {'net_revenue': {'unit': 'UZS', 'money': True, 'values': {'2025Q4': 9e9, '2025Q3': 8e9}},
                                            'net_profit': {'unit': 'UZS', 'money': True, 'values': {'2025Q4': 1e9, '2025Q3': 9e8}}}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': 'dmmt', 'company_name': 'DMMT mikromoliya', 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: kind)
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [f2_doc('2025-09-30'), f2_doc('2025-12-31')])
    monkeypatch.setattr(microfinance, 'quarter_cells', lambda *a: {'2026Q1': {}})
    monkeypatch.setattr(microfinance, 'series', lambda history: mfi({
        'mfi_pl_180': {'2026Q1': 7e9}, 'mfi_pl_470': {'2026Q1': 3e9}, 'mfi_pl_270': {'2026Q1': 4e9},
        'mfi_pl_900': {'2026Q1': 1.5e9}, 'mfi_pl_1200': {'2026Q1': 1.2e9}}))
    return asyncio.run(financials.financial_series('DMMT2B', 'quarterly'))


def test_microfinance_lines_continue_the_common_rows(monkeypatch):
    series = run(monkeypatch)['series']
    assert series['net_revenue']['values'] == {'2025Q4': 9e9, '2025Q3': 8e9, '2026Q1': 10e9}
    assert series['net_profit']['values']['2026Q1'] == 1.2e9
    assert series['profit_before_tax']['values']['2026Q1'] == 1.5e9
    assert series['interest_expense']['values']['2026Q1'] == 4e9


def test_the_first_period_on_the_new_form_is_marked(monkeypatch):
    gaps = run(monkeypatch)['data_gaps']
    assert {'period': '2026Q1', 'code': 'FORM_CHANGED', 'from': 'F2', 'to': 'MFI'} in gaps


def test_a_bank_form_issuer_moving_to_microfinance_is_read_too(monkeypatch):
    # ACMT1B2 is classed by its earlier bank filings.
    series = run(monkeypatch, kind='bank')['series']
    assert series['net_profit']['values']['2026Q1'] == 1.2e9


def top_line(monkeypatch, *, org_type='microfinance', family='BANK_PL', revenue=7e9):
    """The series of an issuer whose stored revenue is the form's interest income (180)."""
    async def raw(*args):
        return {'ok': True, 'standard': 'NSBU', 'freq': 'quarterly', 'periods': ['2026Q3', '2025Q4'], 'data_gaps': [],
                'series': {'net_revenue': {'unit': 'UZS', 'money': True, 'values': {'2026Q3': revenue, '2025Q4': 5e9}}}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': 'x', 'company_name': 'X', 'sector': None})
    monkeypatch.setattr(organization, 'organization_kind', lambda *a, **k: 'financial')
    monkeypatch.setattr(organization, 'filing_org_type', lambda t: org_type)
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [
        {**f2_doc('2025-12-31'), 'rows': [{'source_form': family, 'source_code': '1', 'current': {}}]}])
    monkeypatch.setattr(bank_history, 'cells', lambda *a, **k: {})
    monkeypatch.setattr(microfinance, 'quarter_cells', lambda *a: {})
    monkeypatch.setattr(microfinance, 'series', lambda h: mfi({'mfi_pl_180': {'2026Q3': 7e9}, 'mfi_pl_470': {'2026Q3': 3e9}}))
    return asyncio.run(financials.financial_series('X', 'quarterly'))['series']['net_revenue']


def test_a_stored_top_line_that_is_interest_income_is_named_so(monkeypatch):
    # ACMT1B2 9M 2026: 88.9 bn is line 180, and was labelled «Выручка».
    entry = top_line(monkeypatch)
    assert entry['label_ru'] == 'Процентные доходы' and entry['basis'] == 'interest_income'


def test_revenue_keeps_its_name_when_it_is_not_all_interest(monkeypatch):
    # Form №2 sales in the same row, a total that includes fees, another form.
    for case in ({'family': 'F2'}, {'revenue': 10e9}, {'org_type': 'jsc'}):
        entry = top_line(monkeypatch, **case)
        assert 'basis' not in entry and 'label_ru' not in entry, case
