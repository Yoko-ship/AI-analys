"""A nought among a line's non-zero figures is a gap, not a figure (ТЗ v2 §5, §7).

HMKB's savings deposits vanish from the form after 2018 and read 0 with a
«−100%» growth; SQB's 2022 profit before tax reads 0. A line that is non-zero
in some period of the table cannot be exactly nought in another: the form left
it blank, so the table shows «—», no growth and no ratio built on it.
"""
from server.company.financials import _false_zeros


def money(values):
    return {'unit': 'UZS', 'money': True, 'values': dict(values)}


def test_a_vanished_line_reads_as_missing_not_as_a_fall_to_nought():
    data = {'freq': 'annual', 'periods': ['2021', '2020', '2019', '2018'],
            'series': {'savings_deposits': money({'2018': 2.3e12, '2019': 0, '2020': 0, '2021': 0}),
                       'trading_assets': money({'2018': 0, '2019': 0, '2020': 0, '2021': 0})},
            'data_gaps': []}
    _false_zeros(data)
    assert data['series']['savings_deposits']['values'] == {'2018': 2.3e12}
    # A line nought throughout is the bank not using it: it stays as filed.
    assert data['series']['trading_assets']['values'] == {'2018': 0, '2019': 0, '2020': 0, '2021': 0}
    assert {'period': '2019', 'code': 'FALSE_ZERO', 'fields': ['savings_deposits']} in data['data_gaps']


def test_a_ratio_built_on_a_false_nought_goes_with_it():
    data = {'freq': 'annual', 'periods': ['2017', '2016', '2015'],
            'series': {'loans_gross': money({'2015': 1.6e12, '2016': 0, '2017': 3.1e12}),
                       'customer_funds': money({'2015': 1.9e12, '2016': 2.8e12, '2017': 3.3e12}),
                       'loans_to_deposits': {'unit': 'ratio', 'money': False, 'values': {'2015': 0.88, '2016': 0, '2017': 0.96}}},
            'data_gaps': []}
    _false_zeros(data)
    assert '2016' not in data['series']['loans_gross']['values']
    assert data['series']['loans_to_deposits']['values'] == {'2015': 0.88, '2017': 0.96}


def test_each_blank_line_keeps_its_own_note_beside_another_lines_note():
    """GRBK 2024: revenue is missing and total assets read a false nought. The
    blank total-assets cell explains itself, not with the revenue note; a line
    already explained, or a period under a period-wide note, is not noted again."""
    data = {'freq': 'annual', 'periods': ['2024', '2023', '2022'],
            'series': {'total_assets': money({'2022': 2.0e12, '2023': 2.3e12, '2024': 0}),
                       'total_liabilities': money({'2022': 1.7e12, '2023': 2.0e12, '2024': 1.94e12}),
                       'total_equity': money({'2022': 0.3e12, '2023': 0}),
                       'profit_before_tax': money({'2022': 0.1e12, '2023': 0.2e12, '2024': 0})},
            'data_gaps': [{'period': '2024', 'code': 'MISSING_FINANCIAL_FIELDS', 'fields': ['net_revenue', 'net_profit']},
                          {'period': '2024', 'code': 'VALUE_QUARANTINE', 'field': 'profit_before_tax'},
                          {'period': '2023', 'code': 'REPORT_NOT_PARSED'}]}
    _false_zeros(data)
    assert data['series']['total_assets']['values'] == {'2022': 2.0e12, '2023': 2.3e12}
    assert data['data_gaps'][3:] == [{'period': '2024', 'code': 'FALSE_ZERO', 'fields': ['total_assets']}]


def test_a_real_loss_or_negative_line_is_not_touched():
    data = {'freq': 'quarterly', 'periods': ['2026Q2', '2026Q1'],
            'series': {'net_profit': money({'2026Q1': -5e9, '2026Q2': 3e9})}, 'data_gaps': []}
    _false_zeros(data)
    assert data['series']['net_profit']['values'] == {'2026Q1': -5e9, '2026Q2': 3e9}
    assert data['data_gaps'] == []


def test_a_period_whose_every_sum_is_nought_is_an_empty_report():
    """ТЗ v2 §5 «Пустой отчёт», error 27: DRBK's 2020 bank form is all noughts.
    The column says the report is empty, not that one line was left blank."""
    data = {'freq': 'annual', 'periods': ['2021', '2020', '2019'],
            'series': {'total_assets': money({'2019': 5e12, '2020': 0, '2021': 6e12}),
                       'net_profit': money({'2019': 1e11, '2020': 0, '2021': 2e11}),
                       'roe': {'unit': '%', 'money': False, 'values': {'2019': 5.0, '2020': 0, '2021': 6.0}}},
            'data_gaps': []}
    _false_zeros(data)
    assert {'period': '2020', 'code': 'EMPTY_REPORT', 'fields': ['net_profit', 'total_assets']} in data['data_gaps']
    assert '2020' not in data['series']['roe']['values']
