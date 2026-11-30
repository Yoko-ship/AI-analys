"""21 Oct: BECMP's eight extra rows must not freeze IPTB and the market."""
import asyncio
from copy import deepcopy
import gzip
import json
from pathlib import Path

import pytest
from collectors.openinfo import market_fallback as archive
from collectors.financials import trading, market, delivery

IPTB = 'UZ7054570005'
KASU = 'UZ7028660007'
BECMP = 'UZ702845K017'
UZMK = 'UZ7021720006'


@pytest.fixture
def nov5_uzmk(monkeypatch):
    evidence = json.loads(gzip.decompress(Path(
        'tests/fixtures/openinfo/market_20261105_uzmk.json.gz').read_bytes()))
    reads = evidence['requests']
    pages = {r['params']['page']: r['response'] for r in reads
             if r['path'].endswith('trade-results/')}
    conclusion = next(r['response'] for r in reads if r['path'].endswith('conclusions/'))

    def get(client, path, params):
        if path.endswith('conclusions/'):
            return deepcopy(conclusion)
        if 'start_date' not in params:
            return {'results': [pages[1]['results'][0]]}
        return deepcopy(pages[params['page']])

    monkeypatch.setattr(archive, '_json_get', get)
    return conclusion


def test_uzmk_official_quote_is_publishable_when_no_execution_stats_pass(nov5_uzmk, monkeypatch):
    data = archive.fetch_latest_trade_stats(session=object(), session_day='2026-11-05')
    assert data['partial'] and not data['complete']
    assert data['stats'] == {} and data['intraday'] == []
    quote, = data['quotes']
    assert quote['isin'] == UZMK and quote['trade_date'] == '20261105'
    assert quote['quantity'] == 12389  # not the executions' incorrect 12,773
    assert quote['turnover'] == 107598373.03
    assert quote['close_price'] == nov5_uzmk['results'][0]['close']

    monkeypatch.setattr(trading, 'SESSION_DATE', '2026-11-05')
    monkeypatch.setattr(archive, 'fetch_latest_trade_stats', lambda **kw: deepcopy(data))
    monkeypatch.setattr(market, 'board_securities', lambda: [])
    monkeypatch.setattr(market, 'SKIP_QUOTES', False)
    monkeypatch.setattr(market, 'audit_board', lambda: 0)
    monkeypatch.setattr(archive, 'fetch_quotes', lambda targets, **kw: [] if not targets else pytest.fail('quote already fetched'))
    pushed, stamps = [], []
    monkeypatch.setattr(delivery, '_post', lambda path, body: pushed.append((path, deepcopy(body))) or 0)
    monkeypatch.setattr(delivery, '_stamp_step', lambda *args: stamps.append(args))
    assert trading.push_trade_stats() == 0
    published = next(b for path, b in pushed if path.endswith('/quotes'))
    assert published['rows'][0]['close_price'] == quote['close_price']
    assert published['history'][-1]['quantity'] == 12389
    assert not any(path.endswith('trade-stats') for path, _ in pushed)
    assert stamps == [('quotes', '20261105')]
    status = json.loads(next(r['value'] for path, b in pushed if path.endswith('facts')
                             for r in b['rows'] if r['field'] == 'market_validation'))
    assert status == data['validation']


@pytest.mark.parametrize('invalid', [dict(close=0), dict(close=float('nan')),
                                    dict(close=9000), dict(high=8000), dict(low=-1)])
def test_independent_quote_still_requires_valid_prices(nov5_uzmk, invalid):
    nov5_uzmk['results'][0].update(invalid)
    assert archive.fetch_quotes([(UZMK, 'STK')], session=object(), as_of='2026-11-05') == []


def test_official_bond_range_accepts_source_float_rounding(monkeypatch):
    # ACMT2B1U on Nov 5: the same 101.79 price is encoded as a binary float
    # (101.79000091552734) only in low. It must not become a missing quote.
    evidence = json.loads(Path('tests/fixtures/openinfo/market_20261105_bond_range.json').read_text())

    def get(client, path, params):
        return deepcopy(evidence['conclusions' if path.endswith('conclusions/') else 'executions'])

    monkeypatch.setattr(archive, '_json_get', get)
    result = archive.fetch_latest_trade_stats(session=object(), session_day='2026-11-05')
    assert result['complete'] and not result.get('provisional')
    quote, = result['quotes']
    assert quote['isin'] == evidence['isin']
    assert quote['close_price'] == 101.79
    assert quote['quantity'] == 100
    assert quote['turnover'] == 10179


@pytest.fixture
def real_source(monkeypatch):
    evidence = json.loads(gzip.decompress(Path('tests/fixtures/openinfo/market_20261021.json.gz').read_bytes()))
    parts = evidence['securities']
    rows = [r for p in parts.values() for r in p['results']]
    state = {'parts': parts, 'rows': rows, 'calls': [], 'broken': None}

    def get(client, path, params):
        state['calls'].append((path, params.copy()))
        if path.endswith("stock-screener/"):
            return {"results": [], "has_next": False}
        if path.endswith('conclusions/'):
            return {'ticker': params['isu_cd'], 'results': [{'date': '2026-10-20',
                'open': 1, 'close': 1, 'high': 1, 'low': 1, 'change': 0,
                'trading_volume': 1, 'trading_value': 1}]}
        if 'start_date' not in params:
            return {'results': [rows[0]]}
        isin = params.get('isu_cd')
        if isin:
            if isin == state['broken']:
                raise ConnectionError('one security unavailable')
            p = deepcopy(parts[isin])
            # Wrong-security and moving-response controls can modify this.
            return state.get('mutate', lambda p, i: p)(p, isin)
        return {'count': sum(p['count'] for p in parts.values()),
                'total_pages': 1, 'page_size': 20000, 'current_page': 1,
                'has_next': False, 'results': deepcopy(rows)}

    monkeypatch.setattr(archive, '_json_get', get)
    monkeypatch.setattr(archive, '_session_finished', lambda day: True)
    return state


def test_real_becmp_surplus_does_not_freeze_verified_iptb_and_kasu(real_source):
    data = archive.fetch_latest_trade_stats(session=object())
    assert data.get('partial') and not data['complete']
    assert set(data['stats']) == {IPTB, KASU}
    assert data['validation']['withheld'] == [{'isin': BECMP, 'ticker': 'BECMP'}]
    assert data['stats'][IPTB]['trade_count'] == 498
    assert data['stats'][KASU]['trade_count'] == 507  # genuine identical trades survive
    assert all(q['isin'] != BECMP for q in data['quotes'])
    assert all(b['isin'] != BECMP for b in data['intraday'])
    assert data['trade_date'] == '20261021'


def test_uztl_complete_filtered_session_replaces_incomplete_market_rows(monkeypatch):
    evidence = json.loads(gzip.decompress(Path(
        'tests/fixtures/openinfo/market_20261130_uztl.json.gz').read_bytes()))
    pages = {r['params']['page']: r['response'] for r in evidence['requests']}
    monkeypatch.setattr(archive, '_json_get',
                        lambda client, path, params: deepcopy(pages[params['page']]))
    verified, withheld = archive._verified_securities(
        {evidence['isin']: evidence['raw']}, evidence['session'],
        lambda isin: archive._read_executions(object(), evidence['session'], still_newest=False, isin=isin))
    assert withheld == []
    row = archive.ts._aggregate(evidence['isin'], verified, '20261130')
    assert len(evidence['raw']) == 236
    assert row['trade_count'] == 239
    assert row['total_qty'] == 4240
    assert row['total_value'] == 90961777.86
    assert row['largest_value'] == 10970610

    read = archive._read_executions

    def executions(client, day, **kwargs):
        if not kwargs.get('isin'):
            raise archive.SurplusRows(evidence['raw'], 1)
        return read(client, day, **kwargs)

    monkeypatch.setattr(archive, '_read_executions', executions)
    monkeypatch.setattr(archive, '_latest_day', lambda client: evidence['session'])
    monkeypatch.setattr(archive, '_session_finished', lambda day: True)
    monkeypatch.setattr(archive, '_session_boards', lambda *args: {
        evidence['isin']: {(b['market_id'], b['board_id']): b for b in evidence['boards']}})
    monkeypatch.setattr(archive, 'fetch_quotes', lambda *a, **kw: [{
        'isin': evidence['isin'], 'ticker': 'UZTL', 'trade_date': '20261127',
        'close_price': evidence['stock']['close_price']}])
    data = archive.fetch_latest_trade_stats(session=object(), session_day=evidence['session'])
    assert data['complete'] and data['provisional'] and not data['partial']
    assert data['validation']['withheld'] == []
    assert data['validation']['disputed'] == [{'isin': evidence['isin'], 'ticker': 'UZTL'}]
    assert data['stats'][evidence['isin']]['total_value'] == row['total_value']
    assert sum(bar['quantity'] for bar in data['intraday']) == row['total_qty']
    assert data['quotes'][0]['close_price'] == evidence['stock']['last_price']

    from server.market.routes import _validated_trade_stats
    published = _validated_trade_stats(data['stats'], data['validation'])
    assert published[evidence['isin']]['provisional'] is True
    assert 'provisional' not in data['stats'][evidence['isin']]
    older = {evidence['isin']: {**row, 'trade_date': '20261127'}}
    assert 'provisional' not in _validated_trade_stats(older, data['validation'])[evidence['isin']]


@pytest.mark.parametrize('problem', ['timeout', 'wrong_security', 'short'])
def test_one_unverifiable_security_does_not_block_other_verified_rows(real_source, problem):
    if problem == 'timeout':
        real_source['broken'] = IPTB
    else:
        def mutate(p, isin):
            if isin == IPTB:
                if problem == 'wrong_security':
                    p['results'][0]['isin_code'] = KASU
                elif problem == 'short':
                    p['results'].pop()
            return p
        real_source['mutate'] = mutate
    data = archive.fetch_latest_trade_stats(session=object())
    assert data.get('partial') and set(data['stats']) == {KASU}
    assert {r['isin'] for r in data['validation']['withheld']} == {IPTB, BECMP}


def test_no_verified_security_means_no_publishable_data(real_source):
    real_source['mutate'] = lambda p, isin: {**p, 'count': p['count'] + 1}
    data = archive.fetch_latest_trade_stats(session=object())
    assert not data.get('partial') and not data['complete'] and not data['stats']


def test_partial_collection_publishes_verified_rows_without_marking_session_complete(real_source, monkeypatch, capsys):
    data = archive.fetch_latest_trade_stats(session=object())
    assert data.get('partial')
    monkeypatch.setattr(trading, 'SESSION_DATE', '2026-10-21')
    monkeypatch.setattr(archive, 'fetch_latest_trade_stats', lambda **kw: deepcopy(data))
    monkeypatch.setattr(market, 'board_securities', lambda: [
        {'isin': BECMP, 'last_trade_date': '2026-10-20', '_market': 'STK'}])
    monkeypatch.setattr(market, 'SKIP_QUOTES', False)
    monkeypatch.setattr(market, 'audit_board', lambda: 0)
    monkeypatch.setattr(archive, 'fetch_quotes', lambda targets, **kw: [] if not targets else pytest.fail('withheld security must not be fetched/pushed'))
    pushed, stamps = [], []
    monkeypatch.setattr(delivery, '_post', lambda path, body: pushed.append((path, deepcopy(body))) or 0)
    monkeypatch.setattr(delivery, '_stamp_step', lambda *args: stamps.append(args))
    assert trading.push_trade_stats() == 0
    stats = next(body for path, body in pushed if path.endswith('trade-stats'))
    assert {r['isin'] for r in stats['rows']} == {IPTB, KASU}
    assert not any(s[0] in {'trade_stats', 'official_quotes'} for s in stamps)
    facts = [r for path, b in pushed if path.endswith('facts') for r in b['rows']]
    status = json.loads(next(r['value'] for r in facts if r['field'] == 'market_validation'))
    assert status['partial'] and status['trade_date'] == '20261021'
    assert status['withheld'][0]['ticker'] == 'BECMP'
    from collection_ops.model import parse_receipts
    failures = [r for r in parse_receipts(capsys.readouterr().out.splitlines()) if not r['ok']]
    assert any('BECMP' in r['reason'] and r['phase'] == 'collection' for r in failures)


@pytest.mark.parametrize('verified', [True, False])
def test_market_endpoints_expose_partial_totals_and_delayed_security(monkeypatch, verified):
    import catalogue.facts as facts
    from server.market import routes
    status = {'partial': True, 'trade_date': '20261021', 'withheld': [{'isin': BECMP, 'ticker': 'BECMP'}]}
    monkeypatch.setattr(facts, 'get_facts', lambda *a: [{'field': 'market_validation', 'value_text': json.dumps(status)}])
    stored = {
        BECMP: {'trade_date': '20261021', 'total_value': 999, 'total_qty': 999, 'trade_count': 99},
        KASU: {'trade_date': '20261020', 'total_value': 20, 'total_qty': 3, 'trade_count': 2},
    }
    if verified:
        stored[IPTB] = {'trade_date': '20261021', 'total_value': 10, 'total_qty': 2, 'trade_count': 1}
    monkeypatch.setattr(routes.catalogue_market_store, 'get_all_trade_stats', lambda: deepcopy(stored))
    for endpoint in (routes.api_market_trade_stats, routes.api_market_trades):
        body = asyncio.run(endpoint())
        assert body['validation'] == status
        assert body['trade_date'] == '20261021'
        if 'stats' in body:
            # Yesterday's verified data may remain, but a previously published
            # provisional row must not override the official quote for this day.
            assert BECMP not in body['stats'] and KASU in body['stats']
        else:
            assert body['securities'] == int(verified)
            assert body['total_volume'] == (10 if verified else 0)
            assert body['total_trade_count'] == int(verified)


def test_partial_session_is_retried_even_if_quote_stamp_is_current(monkeypatch):
    monkeypatch.setattr(trading, '_published_session', lambda: (None, '20261020'))
    monkeypatch.setattr(archive, 'latest_session', lambda: '20261021')
    monkeypatch.setattr(archive, 'conclusions_posted', lambda d: False)
    monkeypatch.setattr(archive, '_session_finished', lambda d: True)
    assert trading._session_to_publish() == 'go'


@pytest.mark.parametrize('problem', [None, 'wrong_price', 'later_board', 'wrong_board', 'wrong_day'])
def test_nov30_last_trades_survive_disputed_counts_without_inventing_closes(monkeypatch, problem):
    samples = json.loads(Path('tests/fixtures/openinfo/last_trades_20261130.json').read_text())
    fills = [r for sample in samples for r in sample['executions']]
    # DORI's final auction fill is visible only on its ISIN-filtered page.
    market_fills = [r for r in fills if r['ticker'] != 'DORI' or r['trade_datetime'] < '2026-11-30T16:02']
    boards = [s['board'] for s in samples]
    if problem == 'wrong_price':
        for b in boards:
            b['trade_price'] += 1
    elif problem == 'later_board':
        boards.extend([dict(b, board_id='G2', trade_datetime='2026-11-30T16:03:00') for b in boards])
    elif problem == 'wrong_board':
        for b in boards:
            b['board_id'] = 'T1'
    elif problem == 'wrong_day':
        for b in boards:
            b['trade_datetime'] = b['trade_datetime'].replace('11-30', '11-27')

    def get(client, path, params):
        if path.endswith('stock-screener/'):
            return {'results': boards if params['mkt_id'] == 'STK' else [], 'has_next': False}
        if 'start_date' not in params:
            return {'results': fills[:1]}
        isin = params.get('isu_cd')
        selected = [r for r in fills if r['isin_code'] == isin] if isin else market_fills
        # Small reproduction of the archive's surplus response, using actual fills.
        return {'count': len(selected) - 1, 'page_size': 100, 'total_pages': 1,
                'current_page': 1, 'has_next': False, 'results': selected}

    monkeypatch.setattr(archive, '_json_get', get)
    monkeypatch.setattr(archive, 'fetch_quotes', lambda targets, **kwargs: [])
    monkeypatch.setattr(archive, '_session_finished', lambda day: True)
    data = archive.fetch_latest_trade_stats(session=object(), session_day='2026-11-30')
    assert data['stats'] == {} and data['intraday'] == [] and not data.get('quotes')
    found = {r['isin']: r['price'] for r in data.get('last_trades', [])}
    assert found == ({} if problem else {BECMP: 35200, 'UZ7058980010': 6.60, 'UZ7054590003': 4070.01})
    if problem:
        return
    assert data['partial']
    monkeypatch.setattr(trading, 'SESSION_DATE', '2026-11-30')
    monkeypatch.setattr(archive, 'fetch_latest_trade_stats', lambda **kw: data)
    monkeypatch.setattr(market, 'board_securities', lambda: [])
    monkeypatch.setattr(market, 'SKIP_QUOTES', False)
    requests = []
    monkeypatch.setattr(delivery, '_post', lambda path, body: requests.append((path, body)) or 0)
    assert trading.push_trade_stats() == 0
    assert any(b.get('last_trades') == data['last_trades'] for path, b in requests if path.endswith('/quotes'))


def test_last_trade_only_reaches_board_and_yields_to_official_session(monkeypatch, tmp_path):
    from server.ingestion.routes import AdminQuotesRequest, api_admin_quotes
    from server.market import board
    from catalogue import market_store
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'market.db'))
    monkeypatch.setattr(board.settings, 'UZSE_STOCK_API_BASE', '')
    old = {'isin': BECMP, 'ticker': 'BECMP', 'market': 'STK', 'trade_date': '20261127',
           'close_price': 35300, 'prev_close': 44000, 'quantity': 4, 'turnover': 140900}
    market_store.bulk_upsert_quotes([old])
    def post(stamp, price):
        asyncio.run(api_admin_quotes(AdminQuotesRequest(last_trades=[
            {'reference_price': 35300, 'isin': BECMP, 'ticker': 'BECMP', 'market': 'STK', 'traded_at': stamp, 'price': price}])))
    def row():
        return next(r for r in asyncio.run(board._build_board('stock'))['stocks'] if r['isin'] == BECMP)
    post('2026-11-30T10:12:31.028000+05:00', 35200)
    post('2026-11-26T10:00:00+05:00', 44000)
    r = row()
    assert (r['last_trade_date'], r['last_price']) == ('2026-11-30', 35200)
    assert all(r.get(k) is None for k in ('volume', 'quantity', 'trade_count', 'open', 'high', 'low'))
    assert market_store.get_all_quotes()[BECMP]['trade_date'] == '20261127'
    assert not market_store.get_quote_history([BECMP], 10).get(BECMP)
    assert (r['close_date'], r['close_price']) == ('2026-11-27', 35300)
    market_store.bulk_upsert_quotes([{**old, 'close_price': 34000}])
    assert row()['close_price'] is None  # an unrelated older close cannot set today's move
    market_store.bulk_upsert_quotes([{**old, 'trade_date':'20261130', 'close_price': 35100}])
    assert (row()['last_price'], row()['quantity']) == (35100, 4)
