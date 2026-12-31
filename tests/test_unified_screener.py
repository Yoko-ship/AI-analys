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
    assert got['net_profit'] == 999 and got['unified'] == {'base': BASE, 'end': '2026-09-30', 'balance_refused': False, 'refused_ends': [], 'pe_end': '2026-09-30', 'net_profit': 1701, 'equity': 13000}
    assert rows[0]['pe'] == 60


def test_a_loss_has_neither_multiple_nor_yield():
    lost = {'value': None, 'mark': 'loss', 'marks': ['loss'], 'period': BASE}
    records = {'A': {'kind': 'industry', 'end': '2026-09-30', 'base': BASE, 'old': False, 'metrics': {}, 'flows': {'np': -5}, 'equity': 10}}
    got = screener.overlay({'rows': [{'ticker': 'A', 'pe': None, 'ep': -9.0}]}, {'items': [item('A', pe=lost)]}, records)['rows'][0]
    assert got['pe'] is None and got['ep'] is None and got['marks']['pe']['status'] == 'loss'


def test_an_issuer_without_a_record_or_multiples_is_as_it_was():
    table = {'rows': [{'ticker': 'Z', 'pe': 5}]}
    assert screener.overlay(table, {'items': []}, {})['rows'] == table['rows']


def test_a_peer_over_other_twelve_months_keeps_its_figures_under_a_mark():
    old = {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    records = {t: {'kind': 'bank', 'end': '2026-09-30', 'base': b, 'old': False, 'metrics': {'roe': judged(20), 'nim': judged(None, 'no_data')}, 'flows': {}, 'equity': 1}
               for t, b in (('A', BASE), ('B', old))}
    rows = [{'ticker': t, 'roe': 15, 'nim': 7} for t in 'AB']
    a, b = screener.overlay({'rows': rows}, {'items': []}, records, BASE['end'])['rows']
    assert a['roe'] == 20 and a['marks'] == {'nim': {'value': None, 'status': 'no_data'}}
    assert b['roe'] is None and b['marks']['roe'] == {'value': 20, 'status': 'other_period'}


def test_the_panels_read_the_same_twelve_months(monkeypatch):
    from fastapi.testclient import TestClient
    import api
    from server.auth import app_guest
    from server.terminal import market_table, service
    records = {'A': {'kind': 'bank', 'end': '2026-09-30', 'base': BASE, 'old': False, 'metrics': {'roe': judged(20)}, 'flows': {}, 'equity': 1}}

    async def rows(*_a, **_k):
        return {'rows': [{'ticker': 'A', 'roe': 15}]}

    async def one(*_a, **_k):
        return {'ok': True, 'snapshot': {'period': '2025', 'roe': 15}}

    async def market():
        return {'items': []}
    monkeypatch.setattr(service, 'screener', rows)
    monkeypatch.setattr(service, 'issuer', one)
    monkeypatch.setattr(market_table.multiples, 'aread', market)
    monkeypatch.setattr(market_table.unified_base, 'read', lambda: records)
    monkeypatch.setitem(api.app.dependency_overrides, app_guest._require_reader, lambda: None)
    from server.auth import member_routes
    monkeypatch.setitem(api.app.dependency_overrides, member_routes._require_member, lambda: None)
    client = TestClient(api.app)
    peers, panel = '/api/terminal/screener?peer_ticker=A&rv=true', '/api/terminal/issuer/A/analytics'
    monkeypatch.setattr(market_table.switches, 'unified', lambda: True)
    assert client.get(peers).json()['rows'][0]['roe'] == 20 and client.get(panel).json()['snapshot']['roe'] == 20
    monkeypatch.setattr(market_table.switches, 'unified', lambda: False)
    assert client.get(peers).json()['rows'][0]['roe'] == 15 and client.get(panel).json()['snapshot']['roe'] == 15


def test_earnings_to_price_speaks_as_its_pe_does():
    rec = {'kind': 'industry', 'end': '2026-09-30', 'base': BASE, 'old': False, 'metrics': {}, 'flows': {}, 'equity': 1}
    item = lambda value, mark: {'ticker': 'A', 'pe': {'value': value, 'mark': mark, 'marks': [] if mark == 'ok' else [mark]}}  # noqa: E731
    one = lambda value, mark: screener.row_of({'ticker': 'A', 'ep': 1}, item(value, mark), rec)  # noqa: E731
    assert one(10.0, 'ok')['ep'] == 10 and 'ep' not in one(10.0, 'ok')['marks']
    assert one(None, 'loss')['ep'] is None and one(None, 'loss')['marks']['ep'] == {'value': None, 'status': 'loss'}
    assert one(200.0, 'over_100')['marks']['ep'] == {'value': .5, 'status': 'over_100'}


def test_a_figure_the_auditor_withheld_on_the_market_is_withheld_here():
    """OCBK: the market showed a dash for a refused ROE, the screener 30%."""
    records = {'A': {'kind': 'bank', 'end': '2026-09-30', 'base': BASE, 'old': False, 'metrics': {'roe': judged(30), 'roa': judged(3)}, 'flows': {}, 'equity': 10}}
    held = {'value': None, 'mark': 'report_error', 'marks': ['report_error'], 'withheld': True, 'refuted': 'balance', 'computed': 30}
    got = screener.overlay({'rows': [{'ticker': 'A', 'roe': 30, 'roa': 3}]}, {'items': [item('A', roe=held)]}, records)['rows'][0]
    assert got['roe'] is None and got['marks']['roe'] == {'value': None, 'status': 'report_error', 'refuted': 'balance'}
    assert got['roa'] == 3 and 'roa' not in got['marks']


def test_a_figure_of_months_the_record_lacks_names_them_and_all_its_marks():
    """UZMT: P/E over 100 of the 2019 report, in a row without a twelve months of its own."""
    own = {'kind': 'last_year', 'year': 2019, 'end': '2019-12-31'}
    pe = {'value': 25823.2, 'mark': 'over_100', 'marks': ['over_100', 'old_report'], 'period': own}
    records = {'A': {'kind': 'industry', 'end': '2025-09-30', 'base': None, 'old': True, 'metrics': {}, 'flows': {}, 'equity': None}}
    got = screener.overlay({'rows': [{'ticker': 'A', 'pe': 1}]}, {'items': [item('A', pe=pe)]}, records)['rows'][0]
    assert got['marks']['pe'] == {'value': 25823.2, 'status': 'over_100', 'marks': ['over_100', 'old_report'], 'period': own}


def test_a_peers_price_multiples_of_other_months_are_not_compared_either():
    # AGBA's P/E of 2025 was ranked beside P/E of twelve months to September 2026 (ТЗ §7).
    old = {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    told = lambda v, period: {'value': v, 'mark': 'ok', 'marks': [], 'period': period}
    balance = {'kind': 'date', 'end': '2026-09-30'}
    records = {t: {'kind': 'industry', 'end': '2026-09-30', 'base': b, 'old': False, 'metrics': {}, 'flows': {}, 'equity': 1} for t, b in (('A', BASE), ('B', old))}
    items = [item('A'), item('B', pe=told(50.0, old), ps=told(3.0, old), pb=told(0.5, balance))]
    rows = [{'ticker': t, 'pe': 1, 'pb': 1, 'ps': 1, 'ep': 1} for t in 'AB']
    a, b = screener.overlay({'rows': rows}, {'items': items}, records, BASE['end'])['rows']
    assert (a['pe'], a['ps'], a['ep'], a['marks']) == (8.0, 2.0, 12.5, {})
    assert (b['pe'], b['ps'], b['ep']) == (None, None, None) and b['pb'] == 0.5, 'P/B stands on the balance, not on the months'
    assert b['marks']['pe'] == {'value': 50.0, 'status': 'other_period'} and b['marks']['ep']['value'] == 2.0
    # The whole table has no one's twelve months to hold to: every P/E stays there, with its months beside it.
    whole = screener.overlay({'rows': rows}, {'items': items}, records)['rows'][1]
    assert whole['pe'] == 50.0 and whole['unified']['pe_end'] == '2025-12-31'


def test_earnings_to_price_of_other_months_says_so_even_above_a_hundred():
    old = {'kind': 'last_year', 'year': 2025, 'end': '2025-12-31'}
    records = {'B': {'kind': 'bank', 'end': '2026-09-30', 'base': old, 'old': False, 'metrics': {}, 'flows': {}, 'equity': 1}}
    items = [item('B', pe={'value': 200.0, 'mark': 'over_100', 'marks': ['over_100'], 'period': old})]
    got = screener.overlay({'rows': [{'ticker': 'B'}]}, {'items': items}, records, BASE['end'])['rows'][0]['marks']
    assert got['pe']['status'] == 'over_100' and got['ep'] == {'value': 0.5, 'status': 'other_period'}


def test_a_multiple_on_a_refused_profit_goes_with_the_row_apart_from_its_value():
    """The catalogue draws the very P/E «Рынок» prints beside «≠»; no rank, median or filter reads it."""
    from server.catalog.issuer_service import market_digest
    filed = {'value': 7.47, 'marks': [], 'why': [{'line': 'F2270', 'period': '2026-09-30', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}], 'period': {'kind': 'ttm', 'year': 2026, 'end': '2026-09-30'}, 'inputs': {'issuer_market_cap': 1.0}}
    item = {'ticker': 'AAAA', 'pe': {'value': None, 'mark': 'report_error', 'marks': ['report_error'], 'refuted': 'line', 'as_filed': filed}}
    record = {'base': filed['period'], 'end': '2026-09-30', 'metrics': {}, 'flows': {}}
    row = screener.row_of({'ticker': 'AAAA', 'pe': 7.47, 'ep': 13.4}, item, record)
    assert row['pe'] is None and row['ep'] is None and row['marks']['pe']['value'] is None
    assert row['marks']['pe']['as_filed'] == {'value': 7.47, 'marks': [], 'why': [{'period': '2026-09-30', 'reason': 'SOURCE_NET_PROFIT_MISMATCH'}]}
    assert 'as_filed' not in row['marks']['ep']
    other = screener.row_of({'ticker': 'AAAA', 'pe': 7.47}, {**item, 'pe': {**item['pe'], 'as_filed': {**filed, 'value': 8.0}}}, record)
    assert market_digest({'AAAA': row}) != market_digest({'AAAA': other}), 'a comparison kept with the old figure is made anew'
