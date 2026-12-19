"""A doubtful figure is marked «?», not shown as sure (ТЗ v2 §5).

UZHM's 2025 revenue and profit repeat 2024's to the sum (245.6 bn, 6.92 bn):
a filing copied forward. JASM's 2018 revenue is 8.9× its 2017. MXUS's other
operating income exceeds its revenue four years running. Each is kept, marked,
and no growth is formed from it.
"""
from server.company import quality_marks

bn = 1_000_000_000


def money(values):
    return {'unit': 'UZS', 'money': True, 'values': values}


def test_a_figure_copied_from_the_previous_year_is_marked():
    series = {'net_revenue': money({'2023': 118.32 * bn, '2024': 245.6 * bn, '2025': 245.6 * bn}),
              'roe': {'unit': '%', 'values': {'2024': 5.0, '2025': 5.0}}}
    assert quality_marks.marks(series) == {'net_revenue': {'2025': 'REPEATED_VALUE'}}


def test_a_size_line_that_jumps_eightfold_is_marked_and_a_profit_swing_is_not():
    series = {'net_revenue': money({'2017': 3 * bn, '2018': 27 * bn, '2019': 30 * bn}),
              'net_profit': money({'2017': 0.01 * bn, '2018': 2 * bn})}
    assert quality_marks.marks(series) == {'net_revenue': {'2018': 'JUMP'}}


def test_quarters_compare_with_the_quarter_before():
    series = {'total_assets': money({'2024Q2': 50 * bn, '2024Q3': 50 * bn, '2025Q1': 51 * bn, '2024Q4': 51 * bn})}
    assert quality_marks.marks(series) == {'total_assets': {'2024Q3': 'REPEATED_VALUE', '2025Q1': 'REPEATED_VALUE'}}


def test_other_income_above_revenue_is_marked():
    series = {'net_revenue': money({'2023': 2 * bn}), 'other_operating_income': money({'2023': 5 * bn})}
    assert quality_marks.marks(series) == {'other_operating_income': {'2023': 'OTHER_ABOVE_REVENUE'}}


def test_the_endpoint_carries_the_marks(monkeypatch):
    import asyncio
    from server.company import financials

    async def raw(*args):
        return {'ok': True, 'standard': 'NSBU', 'freq': 'annual', 'periods': ['2025', '2024'], 'data_gaps': [],
                'series': {'net_revenue': money({'2024': 245.6 * bn, '2025': 245.6 * bn})}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials, '_sector_presentation', lambda data, ticker: data)
    result = asyncio.run(financials.financial_series('UZHM', 'annual'))
    assert result['series']['net_revenue']['warnings'] == {'2025': 'REPEATED_VALUE'}


def test_two_sibling_lines_with_one_value_are_withheld():
    """ТЗ v2 §5 «Строки перепутаны»: DRBK's 2021 demand and term deposits are
    both 619.67 bn — one line copied into the other. Across the 101 local
    issuers' annual and quarterly tables it is the only such pair; a parent
    equal to its only child (gross profit = revenue, net = pre-tax profit) is
    not a sibling pair and stays."""
    series = {'demand_deposits': money({'2020': 570.1 * bn, '2021': 619.667159 * bn}),
              'term_deposits': money({'2020': 337.2 * bn, '2021': 619.667159 * bn}),
              'customer_funds': money({'2021': 619.667159 * bn}),
              'net_profit': money({'2021': 5 * bn}), 'profit_before_tax': money({'2021': 5 * bn})}
    data = {'periods': ['2021', '2020'], 'series': series,
            'data_gaps': [{'period': '2021', 'code': 'FALSE_ZERO', 'fields': ['savings_deposits']}]}
    quality_marks.apply(data)
    assert '2021' not in series['demand_deposits']['values'] and '2021' not in series['term_deposits']['values']
    assert series['customer_funds']['values'] == {'2021': 619.667159 * bn}
    assert series['net_profit']['values'] == {'2021': 5 * bn}
    assert {'period': '2021', 'code': 'LINES_COPIED', 'fields': ['demand_deposits', 'term_deposits']} in data['data_gaps']
