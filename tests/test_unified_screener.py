"""The screener's rows under the unified calculation: the market's multiples and
the issuer's twelve months, marked figures out of every median (ТЗ §5, §7)."""
from server.metrics import screener

BASE = {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}


def judged(value, *marks):
    return {'value': value, 'status': marks[0] if marks else 'ok', 'marks': list(marks)}


def item(ticker, **kw):
    ok = lambda v: {'value': v, 'mark': 'ok', 'marks': [], 'period': BASE}
    return {'ticker': ticker, 'pe': ok(8.0), 'pb': ok(1.5), 'ps': ok(2.0), **kw}


def test_rows_take_the_markets_multiples_and_twelve_month_returns():
    records = {'A': {'kind': 'bank', 'end': '2026-09-30', 'base': BASE, 'old': False, 'metrics': {'roe': judged(20), 'nim': judged(8), 'cor': judged(16, 'one_off'), 'cir': judged(12, 'one_off')},
                     'flows': {'NP': 1701}, 'equity': 13000}}
    rows = [{'ticker': 'A', 'tickers': ['A', 'AP'], 'pe': 60, 'pb': 1.4, 'ps': None, 'ep': 1.6, 'roe': 15, 'nim': 7, 'cost_of_risk': 9, 'net_profit': 999, 'period': '2025'}]
    got = screener.overlay({'rows': rows}, {'items': [item('AP')]}, records)['rows'][0]
    assert (got['pe'], got['pb'], got['ep'], got['roe'], got['nim']) == (8, 1.5, 12.5, 20, 8)
    # A marked figure is left out of the field every median reads and kept to be drawn.
    assert got['cost_of_risk'] is None and got['marks']['cost_of_risk'] == {'value': 16, 'status': 'one_off'}
    # The filed year's own amounts stay the year's; the twelve months stand beside them.
    assert got['net_profit'] == 999 and got['unified'] == {'base': BASE, 'end': '2026-09-30', 'net_profit': 1701, 'equity': 13000}
    assert rows[0]['pe'] == 60


def test_a_loss_has_neither_multiple_nor_yield():
    lost = {'value': None, 'mark': 'loss', 'marks': ['loss'], 'period': BASE}
    records = {'A': {'kind': 'industry', 'end': '2026-09-30', 'base': BASE, 'old': False, 'metrics': {}, 'flows': {'np': -5}, 'equity': 10}}
    got = screener.overlay({'rows': [{'ticker': 'A', 'pe': None, 'ep': -9.0}]}, {'items': [item('A', pe=lost)]}, records)['rows'][0]
    assert got['pe'] is None and got['ep'] is None and got['marks']['pe']['status'] == 'loss'


def test_an_issuer_without_a_record_or_multiples_is_as_it_was():
    table = {'rows': [{'ticker': 'Z', 'pe': 5}]}
    assert screener.overlay(table, {'items': []}, {})['rows'] == table['rows']
