"""A refused figure gives way to the last sound year's, named and marked, once
the owner has turned the warnings on (auditor ТЗ §5.2)."""
from datetime import date

import pytest

from server.catalog import issuer_compare, issuer_model
from server.comparison import twelve
from server.metrics import coefficients, ledger, market, screener, warned
from unified import status

TODAY = date(2026, 12, 28)
BASE = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}
YEAR = {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}


def ok(value):
    return {'value': value, 'status': 'ok', 'marks': []}


def refused(why='balance'):
    return {'value': None, 'status': 'report_error', 'marks': ['report_error'], 'refuted': why}


def bank(**kw):
    """OCBK, nine months of 2026: the equity is 266 bn where 1 298 are due."""
    return {'kind': 'bank', 'end': '2026-09-30', 'base': BASE, 'old': False, 'old_balance': False, 'balance_refused': True, 'refused_ends': ['2026-09-30'],
            'refused_flows': [], 'flows': {'NP': 300.0}, 'average': {}, 'equity': None, 'assets': None,
            'metrics': {'roe': refused(), 'roa': refused(), 'nim': ok(8.0)},
            'years': {'2024': {'roe': ok(25.0), 'roa': ok(2.0)}, '2025': {'roe': ok(30.0), 'roa': refused()}},
            'checked': {'2025-12-31': {'total_equity': 1e9, 'total_assets': 12e9, 'total_liabilities': 11e9, 'net_income': 250e6}}, **kw}


def dash(**kw):
    return {'value': None, 'display_value': None, 'status': 'unverified', 'calculation_status': 'DATA_CONFLICT', 'mark': 'report_error', 'marks': ['report_error'], 'refuted': 'balance',
            'period': {'kind': 'date', 'end': '2026-09-30'}, 'inputs': {'issuer_market_cap': 2e12, 'total_issuer_shares_outstanding': 1e9}, **kw}


def test_the_last_sound_year_stands_for_a_refused_figure():
    got = warned.over(bank(), TODAY)['metrics']
    assert got['roe'] == {'value': 30.0, 'status': status.SOUND_YEAR, 'marks': [status.SOUND_YEAR], 'refuted': 'balance', 'period': YEAR, 'instead': '2026-09-30', 'about': 'equity'}
    # Each figure looks for its own year: that of 2025 is refused too.
    assert got['roa']['value'] == 2.0 and got['roa']['period']['year'] == 2024
    assert got['nim'] == ok(8.0)
    assert not status.counted(got['roe'])


def test_a_refused_figure_with_no_sound_year_stays_without_one():
    rec = bank(years={'2025': {'roe': refused()}, '2026': {'roe': ok(9.0)}})  # nothing later than the report
    assert warned.over(rec, TODAY)['metrics']['roe'] == refused()


def test_a_sound_year_long_past_is_old_as_well():
    rec = bank(years={'2023': {'roe': ok(11.0)}})
    assert warned.over(rec, TODAY)['metrics']['roe']['marks'] == [status.SOUND_YEAR, status.OLD]


def test_a_figure_merely_absent_is_not_replaced():
    rec = bank(metrics={'roe': {'value': None, 'status': 'no_data', 'marks': ['no_data']}})
    assert warned.over(rec, TODAY)['metrics']['roe']['value'] is None


def test_price_figures_stand_on_the_sound_years_balance_and_profit():
    rec = warned.over(bank(refused_flows=['NP']), TODAY)
    row = {'ticker': 'A', 'pb': dash(), 'bvps': dash(), 'equity_assets': dash(), 'pe': dash(refuted='line', period=BASE), 'roe': dash()}
    got = warned.item(row, rec, TODAY)
    assert got['pb']['value'] == pytest.approx(2.0) and got['pb']['period'] == YEAR and got['pb']['mark'] == status.SOUND_YEAR
    assert got['pe']['value'] == pytest.approx(8.0)
    assert got['bvps']['value'] == pytest.approx(1000.0)
    assert got['equity_assets']['value'] == pytest.approx(100 / 12)
    assert got['roe']['value'] == 30.0
    # Nothing that asks for a calculated figure (the export, the auditor) takes it for one.
    assert all(got[k]['calculation_status'] != 'CALCULATED' for k in ('pb', 'pe', 'bvps', 'equity_assets', 'roe'))
    assert row['pb']['value'] is None


@pytest.mark.parametrize('metric', [dash(inputs={}), dash(calculation_status='STALE_PRICE'), {**dash(), 'mark': 'loss', 'marks': ['loss']}])
def test_without_a_price_or_a_refusal_nothing_is_put_in(metric):
    assert warned.item({'ticker': 'A', 'pb': metric}, warned.over(bank(), TODAY), TODAY)['pb'] is metric


def test_a_loss_or_a_negative_equity_of_that_year_gives_no_multiple():
    lost = {'2025-12-31': {'total_equity': -5.0, 'total_assets': 10.0, 'net_income': -3.0}}
    rec = warned.over(bank(checked=lost, refused_flows=['NP']), TODAY)
    got = warned.item({'ticker': 'A', 'pb': dash(), 'pe': dash(refuted='line')}, rec, TODAY)
    assert got['pb']['value'] is None and got['pe']['value'] is None


def test_what_the_auditor_took_off_is_not_put_back_from_a_record_that_stands():
    """The finding is of a report the record finds sound: the year it is in may be the wrong one."""
    sound = bank(balance_refused=False, refused_ends=[], metrics={'roe': ok(31.0)})
    held = {**dash(), 'withheld': True}
    got = warned.item({'ticker': 'A', 'pb': held, 'roe': held}, warned.over(sound, TODAY), TODAY)
    assert got['pb'] is held and got['roe'] is held
    back = warned.item({'ticker': 'A', 'roe': held}, warned.over(bank(), TODAY), TODAY)['roe']
    assert back['value'] == 30.0 and 'withheld' not in back


def test_the_auditor_reads_the_board_without_them():
    rec = warned.over(bank(), TODAY)
    payload = {'items': [warned.item({'ticker': 'A', 'pb': dash(), 'roe': dash()}, rec, TODAY)], 'count': 1}
    plain = warned.without(payload)
    assert plain['items'][0]['pb']['value'] is None and plain['items'][0]['roe']['mark'] == 'report_error' and plain['count'] == 1
    assert payload['items'][0]['pb']['value'] is not None


def test_the_screener_keeps_it_out_of_medians_and_names_its_year():
    rec = warned.over(bank(), TODAY)
    item = warned.item({'ticker': 'A', 'pb': dash(), 'roe': dash()}, rec, TODAY)
    got = screener.row_of({'ticker': 'A', 'roe': 1, 'pb': 1, 'nim': 7}, item, rec)
    assert got['roe'] is None and got['pb'] is None and got['nim'] == 8.0
    assert got['marks']['roe'] == {'value': 30.0, 'status': status.SOUND_YEAR, 'refuted': 'balance', 'period': YEAR, 'instead': '2026-09-30', 'about': 'equity'}
    assert got['marks']['pb']['period'] == YEAR and got['marks']['pb']['value'] == pytest.approx(2.0)


def test_the_comparison_names_the_year_of_the_figure():
    rec = warned.over(bank(), TODAY)
    cells = {'roe': {'value': 1, 'unit': '%', 'status': 'derived'}, 'pb': {'value': None, 'unit': 'x', 'status': 'unavailable'}}
    item = warned.item({'ticker': 'A', 'pb': dash()}, rec, TODAY)
    laid = twelve.refuse(twelve.lay(cells, rec, item, '2026-09-30'), rec, '2026-09-30')
    assert laid['roe']['value'] == 30.0 and laid['roe']['twelve'] == YEAR and laid['roe']['instead'] == '2026-09-30'
    assert laid['pb']['value'] == pytest.approx(2.0) and laid['pb']['twelve'] == YEAR


def test_the_coefficients_name_it_too():
    rec = warned.over(bank(kind='industry', metrics={'at': refused()}, years={'2025': {'at': ok(1.5)}}), TODAY)
    calc = {'value': 9.0, 'period': '2026Q3', 'formula': 'revenue / average_assets', 'annualized': True}
    debt = {'value': 97.0, 'period': '2026Q3', 'formula': 'total_liabilities / total_assets', 'operands': {}}
    got = coefficients.ratios({'A': {'calculations': {'total_asset_turnover': calc, 'debt_ratio': debt}, 'debt_ratio': 97.0}}, {'A': rec}, TODAY)['A']
    turnover, share = got['calculations']['total_asset_turnover'], got['calculations']['debt_ratio']
    assert turnover['value'] == 1.5 and turnover['twelve'] == YEAR and got['total_asset_turnover'] is None
    assert share['value'] == pytest.approx(1100 / 12) and share['twelve'] == YEAR and got['debt_ratio'] is None
    assert turnover['period'] == share['period'] == '2026Q3' and turnover['instead'] == '2026-09-30'


def test_the_ledger_stores_the_year_it_is_of():
    rec = warned.over(bank(), TODAY)
    row = ledger.rows([], {'A': rec})['A', 'roe']
    assert row['period'] == '2025' and 'последний верный год' in row['reason'] and row['inputs'] == '{}'


def test_the_issuers_own_trend_does_not_repeat_an_earlier_year():
    """The history draws 2025 in its own column: the unfinished one must not stand beside it with the same figure."""
    co = issuer_model.issuer('A', 'industry', ['2025', 'asof:2026-09-30'], {'F1400': [10.0, 11.0], 'F1480': [5.0, 5.0], 'F1770': [5.0, 6.0]})
    co.twelve = {**bank(kind='industry', metrics={'roe': warned.over(bank(), TODAY)['metrics']['roe']})}
    assert issuer_model.history(co)[co.grid['ytd']]['roe'] is None
    mark = issuer_compare._counted(co, {}, co.grid['ytd'], '2026-09-30')['marks']['roe']
    assert mark['value'] == 30.0 and mark['year'] == 2025 and mark['instead'] == '2026-09-30'


def test_the_record_carries_them_only_while_the_switch_is_on(monkeypatch):
    from catalogue import switches
    from server.metrics import base
    monkeypatch.setattr(base, 'today', lambda: TODAY)
    for on in (False, True):
        monkeypatch.setattr(switches, 'warnings', lambda on=on: on)
        got = base._warned(bank())['metrics']['roe']
        assert (got['value'] == 30.0) is on


def test_the_owner_sees_what_would_be_marked_before_turning_it_on():
    """The list is made of the board as it is, with the switch off."""
    records = {'A': {**bank(), 'issuer': 'A'}, 'AP': {**bank(), 'issuer': 'A'},
               'B': {**bank(metrics={'cir': {'value': 15.1, 'status': 'one_off', 'marks': ['one_off']}}, balance_refused=False, refused_ends=[]), 'issuer': 'B'},
               'C': {**bank(metrics={'nim': ok(1.0)}, balance_refused=False, refused_ends=[]), 'issuer': 'C'}}
    payload = {'items': [{'ticker': 'A', 'pb': dash(), 'roe': dash()}, {'ticker': 'AP', 'pb': dash(), 'roe': dash()}, {'ticker': 'C', 'pb': {'value': 1.0, 'mark': 'ok', 'marks': []}}]}
    got = warned.listing(payload, records, TODAY)
    assert [c['ticker'] for c in got] == ['A', 'B']
    assert {f['metric'] for f in got[0]['figures']} == {'pb', 'roe', 'roa'}
    assert next(f for f in got[0]['figures'] if f['metric'] == 'roe') == {'metric': 'roe', 'kind': status.SOUND_YEAR, 'value': 30.0, 'year': 2025}
    assert got[1]['figures'] == [{'metric': 'cir', 'kind': 'one_off', 'value': 15.1, 'year': None}]


DAY = '2026-09-30'
OF_THE_DAY = ('er', 'ldr', 'dsh', 'tdsh', 'liq', 'iea', 'res')


def _drawn_bank(monkeypatch, *, on, equity, refused_line=None):
    """A bank of two years and nine months as the catalogue draws it: OCBK, whose line 30 holds the period's profit."""
    from catalogue import switches
    from server.catalog import issuer_view
    from server.metrics import base
    monkeypatch.setattr(base, 'today', lambda: TODAY)
    monkeypatch.setattr(switches, 'warnings', lambda: on)
    columns = ['2024', '2025', f'asof:{DAY}']
    lines = {'A': [3163, 12202, 14621], 'L': [2408, 11181, 13323], 'E': [755, 1021, equity], 'CASH': [100, 300, 400], 'CBU': [200, 500, 600], 'IB': [300, 900, 1000],
             'L7A': [2000, 8000, 9000], 'RES': [40, 200, 300], 'NL': [1960, 7800, 8700], 'DD': [500, 2000, 3000], 'SD': [0, 0, 0], 'TD': [1500, 6000, 7000], 'DEP': [2000, 8000, 10000]}
    filed = {issuer_model.BANK_LINES[k]: [x * 1000 for x in v] for k, v in lines.items()}
    reasons = None
    if refused_line:
        filed[issuer_model.BANK_LINES[refused_line]][2] = None
        reasons = {issuer_model.BANK_LINES[refused_line]: [None, None, 'LINE_UNCONFIRMED']}
    co = issuer_model.issuer('OCBK', 'bank', columns, filed, None, reasons)
    raw = {'end': DAY, 'annual': False, 'flows': {}, 'refuted': [], 'held': {}, 'points': {} if equity < 1000 else {'E': {DAY: equity}, 'A': {DAY: 14621.0}},
           'refused': [DAY] if equity < 1000 else [], 'unsettled': []}
    co.twelve = base.record_of(co, raw, None)
    return co, issuer_view.statement_view(co)['twelve']['metrics']


def test_the_balance_ratios_of_a_refused_report_are_the_last_sound_years_too(monkeypatch):
    """OCBK, «Коэффициенты»: ROE of 2025 stood beside seven dashes, «Капитал к активам» among them."""
    co, sent = _drawn_bank(monkeypatch, on=True, equity=266)
    last, drawn = co.grid['ytd'], issuer_model.full_history(co)[co.grid['keys'].index('2025')]
    for code in OF_THE_DAY:
        assert sent[code]['status'] == status.SOUND_YEAR and sent[code]['period'] == YEAR and sent[code]['instead'] == DAY, code
        assert sent[code]['value'] == pytest.approx(drawn[code]), code
        assert not status.counted(sent[code])
    assert sent['er']['value'] == pytest.approx(1021 / 12202 * 100) and sent['er']['about'] == 'equity' and sent['er']['refuted'] == 'balance'
    assert sent['de']['value'] == pytest.approx(11181 / 1021)
    # The company page's own share of equity is the same figure.
    assert warned._priced('equity_assets', dash(), co.twelve, TODAY)[0]['value'] == pytest.approx(sent['er']['value'])
    # The history keeps its gap, so no median, trend or rank takes it.
    assert all(issuer_model.history(co)[last].get(code) is None for code in OF_THE_DAY)
    assert issuer_compare._counted(co, {}, last, DAY)['marks']['er']['year'] == 2025


@pytest.mark.parametrize('on,equity', [(False, 266), (True, 1298)])
def test_a_balance_that_stands_or_a_switch_off_brings_no_earlier_ratio(monkeypatch, on, equity):
    _, sent = _drawn_bank(monkeypatch, on=on, equity=equity)
    assert not set(OF_THE_DAY) & set(sent) and 'de' not in sent


def test_one_refused_line_replaces_only_the_ratios_that_read_it(monkeypatch):
    _, sent = _drawn_bank(monkeypatch, on=True, equity=1298, refused_line='DEP')
    assert sent['ldr']['status'] == sent['dsh']['status'] == status.SOUND_YEAR and sent['ldr']['refuted'] == 'line' and 'about' not in sent['ldr']
    assert not {'er', 'liq', 'iea', 'res', 'de'} & set(sent)


def test_an_enterprises_ratios_skip_a_year_that_is_refused_itself():
    """2025 is refused as well: the year before stands, on every page the same."""
    day = {'refused': {'de': 'balance', 'er': 'balance', 'cr': 'balance'}, 'years': {'2024': {'de': 1.4, 'er': 41.0, 'cr': 2.0}, '2025': {'de': 9.0, 'er': 10.0, 'cr': 1.0}}}
    rec = warned.over(bank(kind='industry', metrics={'at': refused()}, refused_ends=['2025-12-31', DAY], day=day), TODAY)
    assert {k: (rec['metrics'][k]['value'], rec['metrics'][k]['period']['year']) for k in ('de', 'er', 'cr')} == {'de': (1.4, 2024), 'er': (41.0, 2024), 'cr': (2.0, 2024)}
    cells = {k: {'value': None, 'unit': 'x', 'status': 'unavailable'} for k in ('debt_to_equity', 'current_ratio')}
    laid = twelve.refuse(twelve.lay(cells, rec, None, DAY), rec, DAY)
    assert laid['debt_to_equity']['value'] == 1.4 and laid['current_ratio']['value'] == 2.0 and laid['current_ratio']['twelve']['year'] == 2024
    calc = {'value': 0.7, 'period': '2026Q3', 'formula': 'current_assets / current_liabilities', 'operands': {}}
    got = coefficients.ratios({'A': {'calculations': {'current_ratio': calc}, 'current_ratio': 0.7}}, {'A': rec}, TODAY)['A']
    assert got['calculations']['current_ratio']['value'] == 2.0 and got['current_ratio'] is None
    # Stored with the others, and named to the owner once.
    assert ledger.rows([], {'A': rec})['A', 'er']['period'] == '2024'
    listed = warned.listing({'items': [{'ticker': 'A', 'equity_assets': dash()}]}, {'A': {**rec, 'issuer': 'A'}}, TODAY)[0]['figures']
    assert {'de', 'er', 'cr'} <= {f['metric'] for f in listed} and 'equity_assets' not in {f['metric'] for f in listed}
