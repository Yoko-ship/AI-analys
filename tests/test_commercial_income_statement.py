"""A company's form №2 adds up on the Финансы tab (ТЗ v2 §4.2).

The page showed revenue, gross profit, expenses, operating profit and net
profit only: other operating income (090), profit before tax (240) and the
taxes (250 + 260) never reached it, so operating profit was not gross profit
less expenses (UZAL, TGPG…) and net profit was not profit before tax less tax
(QZSM, JASM…: 23% of filings break without 260). A subtotal that does not come
out of its own lines is withheld with a note. Values: QZSM and TGPG 2025,
thousands of UZS.
"""
import asyncio

from catalogue import organization
from financial_columns import commercial_history, source_store
from server.company import financials

QZSM_2025 = {'010': '1421648942', '020': '-995864988', '030': '425783954', '040': '-319828189',
             '090': '18977105', '100': '124932870', '240': '1894984', '250': '-876362', '260': '0',
             '270': '1018622'}
# TGPG 2025: the profit is filed on 230 with 240–260 left at nought.
TGPG_2025 = {'010': '14200827.84', '020': '-6774887.75', '030': '7425940.09', '040': '-7106434.09',
             '090': '304852.4', '100': '624358.4', '240': '0', '250': '0', '260': '0', '270': '611457.53'}


def doc(period_end, amounts, template='industry'):
    rows = [{'source_form': 'F2', 'source_code': code, 'current': {'value': value, 'quality': 'valid'}}
            for code, value in amounts.items()]
    return {'period_end': period_end, 'template': template, 'unit_scale': 1000, 'quality': 'valid', 'rows': rows}


def test_the_statement_carries_every_step_to_net_profit(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', QZSM_2025)])
    cells = commercial_history.cells('qzsm', ['2025'])['2025']
    assert cells['cost_of_sales'] == 995864988000
    assert cells['other_operating_income'] == 18977105000
    assert cells['profit_before_tax'] == 1894984000
    assert cells['income_tax'] == 876362000
    assert cells['finance_other_result'] == 1894984000 - 124932870000
    assert 'gross_profit' not in commercial_history.failed_periods({'2025': cells})


def test_profit_before_tax_that_does_not_lead_to_net_profit_is_withheld(monkeypatch):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', TGPG_2025)])
    history = commercial_history.cells('tgpg', ['2025'])
    cells = history['2025']
    assert 'profit_before_tax' not in cells and 'income_tax' not in cells
    assert cells['other_operating_income'] == 304852400
    assert commercial_history.failed_periods(history) == {'2025': ['income_tax', 'profit_before_tax']}


def test_a_subtotal_off_its_lines_is_reported(monkeypatch):
    broken = dict(QZSM_2025, **{'100': '200000000'})       # ≠ 030 + 040 + 090
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', broken)])
    history = commercial_history.cells('qzsm', ['2025'])
    assert commercial_history.failed_periods(history) == {'2025': ['operating_income']}


def test_finansy_tab_adds_the_missing_lines_and_withholds_a_broken_subtotal(monkeypatch):
    broken = dict(QZSM_2025, **{'100': '200000000'})
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', broken)])

    async def raw(*args):
        money = lambda v: {'unit': 'UZS', 'money': True, 'values': {'2025': v}}
        return {'ok': True, 'standard': 'NSBU', 'freq': 'annual', 'periods': ['2025'], 'data_gaps': [],
                'series': {'net_revenue': money(1421648942000), 'gross_profit': money(425783954000),
                           'operating_expenses': money(319828189000), 'operating_income': money(200000000000),
                           'ebit_margin': {'unit': '%', 'values': {'2025': 14.07}},
                           'net_profit': money(1018622000)}}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': 'qzsm', 'company_name': 'Qizilqumsement', 'sector': 'manufacturing'})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'industry')
    from financial_columns import service
    monkeypatch.setattr(service, 'history_gross_margins', lambda *args: {})   # not under test
    result = asyncio.run(financials.financial_series('QZSM', 'annual'))
    series = result['series']
    assert result['income_layout'] == 'commercial'
    assert series['other_operating_income']['values']['2025'] == 18977105000
    assert series['income_tax']['values']['2025'] == 876362000
    assert '2025' not in series.get('operating_income', {}).get('values', {})
    assert '2025' not in series.get('ebit_margin', {}).get('values', {})
    assert {'period': '2025', 'code': 'LINE_CHECK_FAILED', 'fields': ['operating_income']} in result['data_gaps']


def test_a_nought_the_statement_confirms_is_not_a_gap(monkeypatch):
    """QZSM Q3 2025 paid no profit tax: 270 = 240 + 250 + 260 holds with 250 at
    nought, so it is a figure, not a line left blank (FALSE_ZERO)."""
    q2 = dict(QZSM_2025, **{'240': '1000', '250': '-100', '270': '900'})
    q3 = dict(QZSM_2025, **{'240': '2000', '250': '-100', '270': '1900'})
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-06-30', q2), doc('2025-09-30', q3)])
    series = commercial_history.series(commercial_history.cells('qzsm', ['2025Q3']))
    assert series['income_tax']['values'] == {'2025Q3': 0}
    assert series['income_tax']['confirmed'] == ['2025Q3']
    series['income_tax']['values']['2025Q2'] = 100000     # taxed the quarter before
    data = {'periods': ['2025Q3', '2025Q2'], 'series': series, 'data_gaps': []}
    financials._false_zeros(data)
    assert data['series']['income_tax']['values'] == {'2025Q2': 100000, '2025Q3': 0}


def test_a_cost_filed_as_income_is_withheld(monkeypatch):
    """ТЗ v2 §5 «Знак»: form №2 files costs negative. None of the 1 626 local
    filings carries a positive 020 or 040; one that does is a sign slip."""
    slipped = dict(QZSM_2025, **{'040': '319828189'})
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: [doc('2025-12-31', slipped)])
    history = commercial_history.cells('qzsm', ['2025'])
    assert 'operating_expenses' in commercial_history.failed_periods(history)['2025']


def _endpoint(monkeypatch, docs, periods, series, gaps=(), freq='annual'):
    monkeypatch.setattr(source_store, 'read', lambda *a, **k: docs)

    async def raw(*args):
        return {'ok': True, 'standard': 'NSBU', 'freq': freq, 'periods': periods, 'data_gaps': list(gaps),
                'series': series}
    monkeypatch.setattr(financials, '_financial_series', raw)
    monkeypatch.setattr(financials.catalogue_filings, 'get_company_index',
                        lambda t: {'org_id': 'x', 'company_name': 'X', 'sector': 'manufacturing'})
    monkeypatch.setattr(organization, 'organization_kind', lambda *args, **kwargs: 'industry')
    from financial_columns import service
    monkeypatch.setattr(service, 'history_gross_margins', lambda *args: {})
    return asyncio.run(financials.financial_series('X', freq))


def test_period_expenses_are_the_filed_line_not_gross_less_operating_profit(monkeypatch):
    """QZSM 2025 showed «Операционные расходы» 300.85 bn — gross profit less
    operating profit, which nets other operating income (18.98 bn, line 090)
    in, while the next row shows that income again. The statement's own line
    040 is 319.83 bn, so gross − expenses + other income = operating profit."""
    money = lambda v: {'unit': 'UZS', 'money': True, 'values': {'2025': v}}
    result = _endpoint(monkeypatch, [doc('2025-12-31', QZSM_2025)], ['2025'], {
        'net_revenue': money(1421648942000), 'gross_profit': money(425783954000),
        'operating_expenses': {'unit': 'UZS', 'money': True, 'derived': True, 'values': {'2025': 300851084000}},
        'operating_income': money(124932870000), 'net_profit': money(1018622000)})
    opex = result['series']['operating_expenses']
    assert opex['values']['2025'] == 319828189000
    assert opex['derived'] is False


def test_a_quarter_whose_income_is_held_shows_no_statement_rows(monkeypatch):
    """UZHM's «Q2 2016» files a cumulative statement larger than the year's,
    so its income is withheld (INCONSISTENT_CUMULATIVE_INCOME) and Q3 has no
    comparative. The form №2 rows ignored that hold and showed a 9 trillion
    profit before tax in Q2 and its mirror in Q3."""
    q1 = dict(QZSM_2025)
    q2 = {k: str(int(v) * 300) for k, v in QZSM_2025.items()}
    q3 = {k: str(int(v) * 2) for k, v in QZSM_2025.items()}
    money = lambda values: {'unit': 'UZS', 'money': True, 'values': values}
    result = _endpoint(monkeypatch, [doc('2016-03-31', q1), doc('2016-06-30', q2), doc('2016-09-30', q3)],
                       ['2016Q3', '2016Q2', '2016Q1'],
                       {'net_revenue': money({'2016Q1': 1421648942000}), 'net_profit': money({'2016Q1': 1018622000})},
                       gaps=[{'period': '2016Q2', 'code': 'INCONSISTENT_CUMULATIVE_INCOME', 'fields': ['net_revenue']},
                             {'period': '2016Q3', 'code': 'MISSING_COMPARATIVE_INPUT', 'field': 'net_revenue',
                              'required_period': '2016Q2'}], freq='quarterly')
    for field in ('profit_before_tax', 'income_tax', 'cost_of_sales', 'other_operating_income'):
        assert set(result['series'][field]['values']) == {'2016Q1'}, field


QZSM_2019 = {'010': '1682700000', '020': '-1023590000', '030': '659110000', '040': '-378290000',
             '090': '18310000', '100': '299130000', '240': '300000000', '250': '-60000000', '260': '0',
             '270': '240000000'}


def _qzsm_2019(monkeypatch, amounts):
    money = lambda v: {'unit': 'UZS', 'money': True, 'values': {'2019': v}}
    return _endpoint(monkeypatch, [doc('2019-12-31', amounts)], ['2019'], {
        'net_revenue': money(1682700000000), 'gross_profit': money(569110000000),
        'gross_margin': {'unit': '%', 'values': {'2019': 33.8}},
        'operating_income': money(299130000000), 'net_profit': money(240000000000)})


def test_a_headline_from_another_filing_is_withheld_beside_a_form_that_adds_up(monkeypatch):
    """QZSM 2019 served a gross profit of 569.11 bn beside its form №2, whose
    own line 030 is 659.11 (revenue 1 682.70 less cost 1 023.59). One column
    then mixed two filings: the lines under the subtotal did not lead to it.
    Measured on 1 566 headline figures with a stored form №2: 19 disagree
    (QZSM, UZIR, UZHM 2025, METQ 2025, KVTS 2017…). Where every subtotal of
    the form comes out of its own lines, the form is its own witness: its
    rows stay and only the headline that disagrees with it is withheld."""
    result = _qzsm_2019(monkeypatch, QZSM_2019)
    series = result['series']
    assert '2019' not in series['gross_profit']['values']
    assert '2019' not in series.get('gross_margin', {}).get('values', {})
    assert series['cost_of_sales']['values']['2019'] == 1023590000000
    assert series['operating_expenses']['values']['2019'] == 378290000000
    assert series['profit_before_tax']['values']['2019'] == 300000000000
    assert series['net_revenue']['values']['2019'] == 1682700000000
    assert series['operating_income']['values']['2019'] == 299130000000
    gap = next(g for g in result['data_gaps'] if g['code'] == 'SOURCES_DISAGREE')
    assert gap['period'] == '2019' and gap['fields'] == ['gross_profit'] and gap['form_adds_up'] is True


def test_a_headline_from_another_filing_beside_a_form_that_does_not_add_up_withholds_the_year(monkeypatch):
    """The same year with its profit filed on 230 and 240–260 at nought (as
    TGPG files): the form does not vouch for itself, which filing is right
    cannot be told, so the disagreeing headline and the year's form rows are
    both withheld with a note."""
    result = _qzsm_2019(monkeypatch, {**QZSM_2019, '240': '0', '250': '0', '260': '0'})
    series = result['series']
    assert '2019' not in series['gross_profit']['values']
    for field in ('cost_of_sales', 'operating_expenses', 'other_operating_income'):
        assert '2019' not in series.get(field, {}).get('values', {}), field
    assert series['net_revenue']['values']['2019'] == 1682700000000
    gap = next(g for g in result['data_gaps'] if g['code'] == 'SOURCES_DISAGREE')
    assert gap['period'] == '2019' and 'gross_profit' in gap['fields'] and 'cost_of_sales' in gap['fields']
    assert 'form_adds_up' not in gap


def test_headlines_that_agree_with_the_form_keep_every_row(monkeypatch):
    money = lambda v: {'unit': 'UZS', 'money': True, 'values': {'2025': v}}
    result = _endpoint(monkeypatch, [doc('2025-12-31', QZSM_2025)], ['2025'], {
        'net_revenue': money(1421648942000), 'gross_profit': money(425783954000),
        'operating_income': money(124932870000), 'net_profit': money(1018622000)})
    assert not [g for g in result['data_gaps'] if g['code'] == 'SOURCES_DISAGREE']
    assert result['series']['cost_of_sales']['values']['2025'] == 995864988000
