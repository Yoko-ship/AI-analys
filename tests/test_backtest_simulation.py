"""The simulation's days, one at a time (server/backtest/simulation.py, tz-backtest.md §6д, §8.9 and 18)."""
import base64
from datetime import date, timedelta
import json
import re

import pytest
from fastapi.testclient import TestClient

import api
import catalogue.market_store as market_store
from catalogue.storage import get_catalog_conn
from server.auth import app_guest
from server.backtest import prepared, simulation
from server.company import chart_events

ISIN = {'AAAA': 'UZ7000000001', 'FEWD': 'UZ7000000002', 'THIN': 'UZ7000000003', 'SLOW': 'UZ7000000004', 'GONE': 'UZ7000000005', 'NEVR': 'UZ7000000006'}
URL = '/api/backtest/simulation'


def weekdays(count, last='2026-12-25'):
    day, days = date.fromisoformat(last), []
    while len(days) < count:
        if day.weekday() < 5:
            days.append(day.isoformat())
        day -= timedelta(days=1)
    return days[::-1]


DAYS = weekdays(400)
# Published on a Saturday: the market meets it on Monday.
SATURDAY = next((date.fromisoformat(d) + timedelta(days=1)).isoformat() for d in DAYS[320:] if date.fromisoformat(d).weekday() == 4)
REPORT = {'type': 'report', 'date': SATURDAY, 'period': '2026Q2', 'period_end': '2026-06-30',
          'income': {'kind': 'revenue', 'value': 5.0}, 'net_income': 2.0}


def rows(ticker, days, turnover=2e8):
    return [{'isin': ISIN[ticker], 'trade_date': d, 'open': 100 + i % 7, 'high': 110 + i % 7, 'low': 90, 'close': 101 + i % 5,
             'quantity': 1000 + i, 'turnover': turnover + i, 'trade_count': 25} for i, d in enumerate(days)]


@pytest.fixture(autouse=True)
def market(monkeypatch, tmp_path):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    monkeypatch.setattr(simulation, 'KEY_PATH', tmp_path / 'simulation.key')
    monkeypatch.setattr(app_guest, 'KEY_PATH', tmp_path / 'guest.key')
    monkeypatch.setitem(app_guest.settings.FEATURE_FLAGS, 'app_guest', True)
    monkeypatch.setattr(prepared, 'securities_map', lambda: {
        t: {'ticker': t, 'name': 'Name of ' + t, 'isin': isin, 'type': 'stock'} for t, isin in ISIN.items()})

    async def badges(tickers):
        return {t: [REPORT] if t == 'AAAA' else [] for t in tickers}
    monkeypatch.setattr(chart_events, 'read_many', badges)
    market_store.bulk_upsert_quote_history(rows('AAAA', DAYS) + rows('FEWD', DAYS[-59:]) + rows('THIN', DAYS[::6])
                                           + rows('SLOW', DAYS, 1e5) + rows('GONE', DAYS[:200]))
    conn = get_catalog_conn()
    with conn:
        conn.execute("""INSERT INTO catalog_dividends (ticker, filing_id, decision_date, pub_date, ordinary_amount, ordinary_end)
                        VALUES ('AAAA', '1', ?, ?, 7, ?)""", (DAYS[330], DAYS[330], DAYS[350]))
    conn.close()
    prepared.clear()
    yield
    prepared.clear()


@pytest.fixture
def client(authenticated_reader):
    return TestClient(api.app)


def begin(client, **asked):
    response = client.get(URL, params=asked)
    assert response.status_code == 200, response.text
    assert response.headers['cache-control'].endswith('no-store')
    return response.json()


def following(client, token):
    response = client.get(URL + '/next', params={'token': token})
    assert response.status_code == 200, response.text
    return response


def play(client, begun):
    answers, token = [], begun['token']
    while token:
        answers.append(following(client, token).json())
        token = answers[-1]['token']
    return answers


def test_the_past_comes_first_and_then_a_day_at_a_time_to_the_end(client):
    begun = begin(client, ticker='AAAA', hidden=False, start='1y')
    shown = [d for d in DAYS if d < '2025-12-25'] + ['2025-12-25']
    assert begun['shown'] == 60 and len(begun['past']) == len(shown)
    assert begun['past'][-1]['time'] == 1766620800 and begun['days_left'] == len(DAYS) - len(shown)
    assert begun['security']['ticker'] == 'AAAA'
    answers = play(client, begun)
    assert [a['days_left'] for a in answers] == list(range(begun['days_left'] - 1, -1, -1))
    history = client.get('/api/backtest/history/AAAA').json()['candles']
    days = begun['past'] + [a['day'] for a in answers]
    assert [[d['open'], d['high'], d['low'], d['close'], d['volume']] for d in days] == [c[1:6] for c in history]
    assert [a['over'] for a in answers] == [False] * (len(answers) - 1) + [True]
    end = answers[-1]
    assert (end['token'], end['security']['ticker'], end['start'], end['end']) == (None, 'AAAA', '2025-12-25', '2026-12-25')
    assert end['dates'] == DAYS


def test_no_answer_tells_what_is_still_to_come(client):
    begun = begin(client, ticker='AAAA', hidden=False, start='1y')
    first = following(client, begun['token']).json()
    assert set(first) == {'ok', 'token', 'day', 'days_left', 'over'}
    assert set(first['day']) == {'time', 'open', 'high', 'low', 'close', 'volume', 'level', 'turnover', 'typical', 'events'}
    # The same day comes out of a market that knows nothing after it.
    after = date.fromtimestamp(first['day']['time'] - 6 * 3600) + timedelta(days=2)
    conn = get_catalog_conn()
    with conn:
        conn.execute('DELETE FROM catalog_quote_history WHERE trade_date >= ?', (after.strftime('%Y%m%d'),))
    conn.close()
    prepared.clear()
    assert following(client, begun['token']).json()['day'] == first['day']


def test_a_day_has_its_own_turnover_and_beside_it_what_usually_changes_hands(client):
    begun = begin(client, ticker='AAAA', hidden=False, start='1y')
    history = client.get('/api/backtest/history/AAAA').json()['candles']
    day = following(client, begun['token']).json()['day']
    at = next(i for i, candle in enumerate(history) if candle[1:6] == [day[k] for k in ('open', 'high', 'low', 'close', 'volume')])
    assert [d['turnover'] for d in begun['past'][-5:]] == [candle[6] for candle in history[at - 5:at]]
    assert day['turnover'] == history[at][6]
    assert 0 < day['typical'] < day['turnover']


def test_a_hidden_simulation_names_neither_the_share_nor_a_date(client):
    begun = begin(client, hidden=True, start='random')
    assert begun['security'] is None and begun['hidden'] is True
    answers = play(client, begun)
    for said in [begun, *answers[:-1]]:
        text = json.dumps({**said, 'token': None})
        assert not re.search(r'AAAA|Name of|20[12]\d-|UZ7', text), text[:300]
        assert b'AAAA' not in base64.urlsafe_b64decode(said['token']), 'the token is not only signed but sealed'
        assert all(day['time'] is None for day in said.get('past', [said.get('day')]))
    events = [e for a in answers for e in a['day']['events']]
    assert all('date' not in e for e in events)
    assert [e['period'] for e in events if e['kind'] == 'report'] in (['Q2'], [])
    assert answers[-1]['security'] == {'ticker': 'AAAA', 'name': 'Name of AAAA', 'sector': 'other', 'sector_label': 'Прочее', 'type': 'ordinary'}


def test_tokens_of_different_shares_and_days_are_of_one_length():
    one, other = (simulation.seal({'t': t, 'h': 1, 's': DAYS[60], 'c': DAYS[70], 'e': DAYS[-1], 'b': 'x' * 8, 'x': 1}) for t in ('AAAA', 'AAAABBP'))
    assert len(one) == len(other)


def test_events_come_on_their_day_and_not_before(client):
    begun = begin(client, ticker='AAAA', hidden=False, start='1y')
    start = len(begun['past']) - 1
    met = {start + 1 + i: a['day']['events'] for i, a in enumerate(play(client, begun)) if a['day']['events']}
    monday = next(i for i, d in enumerate(DAYS) if d > SATURDAY)
    assert set(met) == {monday, 330, 350} or monday in (330, 350)
    report = next(e for e in met[monday] if e['kind'] == 'report')
    assert (report['date'], report['period'], report['net_income'], report['net_income_yoy']) == (SATURDAY, '2026Q2', 2.0, None)
    dividend = next(e for e in met[330] if e['kind'] == 'dividend')
    assert (dividend['amount'], dividend['recordDay'], dividend['record_estimated']) == (7, 327 - start, True)
    assert next(e for e in met[350] if e['kind'] == 'payment')['id'] == dividend['id']


def test_a_dividend_decided_before_the_start_is_never_paid_here(client, monkeypatch):
    monkeypatch.setattr(simulation, '_start_index', lambda *_: 335)
    begun = begin(client, ticker='AAAA', hidden=False)
    assert all(e['kind'] != 'payment' for a in play(client, begun) for e in a['day']['events'])


@pytest.mark.parametrize('change', [lambda t: t[:-4] + 'AAAA', lambda t: 'x', lambda t: t + 'é', lambda t: ''])
def test_a_token_that_is_not_ours_starts_nothing(client, change):
    token = begin(client, ticker='AAAA')['token']
    response = client.get(URL + '/next', params={'token': change(token)})
    assert response.status_code in (400, 422) and not re.search('AAAA|20[12]', response.text)


def test_a_token_ends_with_its_time_and_with_a_new_split(client, monkeypatch):
    import corporate_actions
    token = begin(client, ticker='AAAA', hidden=True)['token']
    corporate_actions.use_exchange_splits({'AAAA': (corporate_actions.ExchangeSplit('AAAA', ISIN['AAAA'], DAYS[-1], 2.0, ex_date=DAYS[-1]),)})
    prepared.clear()
    response = client.get(URL + '/next', params={'token': token})
    assert response.status_code == 409 and not re.search('AAAA|20[12]', response.text)
    corporate_actions.use_exchange_splits({})
    prepared.clear()
    assert following(client, token)
    monkeypatch.setattr(simulation, '_now', lambda: simulation.time.time() + simulation.TOKEN_DAYS * 86400 + 1)
    assert client.get(URL + '/next', params={'token': token}).status_code == 400


@pytest.mark.parametrize('ticker, status, code', [('NOPE', 404, None), ('FEWD', 422, 'short'), ('THIN', 422, 'thin')])
def test_a_share_that_cannot_be_played_says_why(client, ticker, status, code):
    response = client.get(URL, params={'ticker': ticker})
    assert response.status_code == status
    assert code is None or response.json()['detail']['code'] == code


@pytest.mark.parametrize('start', ['random', '3y'])
def test_a_share_drawn_by_lot_trades_and_starts_after_its_last_unexplained_jump(client, start):
    jump = rows('AAAA', DAYS)[40]
    market_store.bulk_upsert_quote_history([{**jump, 'open': 300, 'high': 300, 'low': 300, 'close': 300}])
    prepared.clear()
    unverified = client.get('/api/backtest/history/AAAA').json()['unverified_days']
    after = len(DAYS) - 1 - DAYS.index(max(unverified))
    assert after < 400
    for _ in range(8):
        begun = begin(client, start=start)
        assert 60 + begun['days_left'] <= after + 1 and begun['days_left'] >= simulation.RANDOM_LEFT - 1
        assert begun['past'][-1]['volume'] >= 1000


def test_guests_play_at_their_own_pace(monkeypatch):
    import server.auth.limits as limits
    monkeypatch.setattr(limits, '_rate_limiter', limits._SlidingWindowLimiter())
    monkeypatch.setattr(app_guest, 'READS_PER_PASS', 2)
    client = TestClient(api.app)
    assert client.get(URL).status_code == 401
    headers = {'X-App-Guest': client.post('/api/app/guest').json()['pass']}
    token = client.get(URL, params={'ticker': 'AAAA'}, headers=headers).json()['token']
    for _ in range(4):    # at 5× a simulation asks for more days than a page has reads
        answer = client.get(URL + '/next', params={'token': token}, headers=headers)
        assert answer.status_code == 200
        token = answer.json()['token']
    monkeypatch.setattr(app_guest, 'STEPS_PER_PASS', 5)
    assert [client.get(URL + '/next', params={'token': token}, headers=headers).status_code for _ in range(2)] == [200, 429]


# ---- a drawn share can be bought and sold

def test_a_drawn_share_is_never_hard_to_sell_on_the_day_it_starts(client):
    """SLOW has as many days as AAAA and trades every one of them, for next to nothing."""
    for start in ('3y', '1y', 'random') * 7:
        begun = begin(client, start=start)
        assert begun['past'][-1]['level'] >= 2
        assert begun['past'][-1]['turnover'] > 1e8, 'SLOW was drawn'


def test_a_random_day_is_one_of_those_the_share_was_easy_to_sell_on(client):
    """Easy only at first: the draw keeps to those days."""
    market_store.bulk_upsert_quote_history(rows('AAAA', DAYS[100:], 1e5))
    prepared.clear()
    for _ in range(12):
        begun = begin(client, start='random')
        assert begun['past'][-1]['level'] >= 2 and begun['days_left'] >= len(DAYS) - 1 - 135


def test_with_nothing_to_draw_it_says_so_and_takes_no_other_share(client):
    market_store.bulk_upsert_quote_history(rows('AAAA', DAYS, 1e5))
    prepared.clear()
    response = client.get(URL, params={'start': '3y'})
    assert response.status_code == 503 and response.json()['detail'] == {'code': 'nothing'}


def test_drawing_calculates_nothing_in_the_request(client, monkeypatch):
    begin(client)
    asked, real = [], simulation.liquidity.level_at
    monkeypatch.setattr(simulation.liquidity, 'level_at', lambda *given: asked.append(1) or real(*given))
    begin(client, start='random')
    assert len(asked) == 1, 'only the level of the day shown'


# ---- why a share cannot be played, and what is unusual about one that can

def test_the_list_says_why_a_share_cannot_be_played(client):
    items = {i['ticker']: i['unplayable'] for i in client.get('/api/backtest/securities').json()['items']}
    assert items['AAAA'] is None and items['SLOW'] is None and items['GONE'] is None
    assert items['NEVR'] == {'code': 'short', 'has': 0, 'need': 60}
    assert items['FEWD'] == {'code': 'short', 'has': 59, 'need': 60}
    assert items['THIN'] == {'code': 'thin', 'has': 10, 'need': 20, 'of': 60}
    for ticker, why in items.items():
        response = client.get(URL, params={'ticker': ticker})
        assert (response.status_code == 200) is (why is None)
        assert why is None or response.json()['detail']['code'] == why['code']


def test_sixty_days_are_all_shown_and_leave_none_to_play(client):
    market_store.bulk_upsert_quote_history(rows('FEWD', DAYS[-60:]))
    prepared.clear()
    items = {i['ticker']: i['unplayable'] for i in client.get('/api/backtest/securities').json()['items']}
    assert items['FEWD'] == {'code': 'short', 'has': 60, 'need': 61}


def test_an_open_start_says_what_is_unusual_about_the_share(client):
    plain = begin(client, ticker='AAAA', hidden=False, start='1y')['about']
    assert plain == {'halted': False, 'unverified': False, 'start': None}
    young = begin(client, ticker='AAAA', hidden=False, start='3y')['about']
    assert young['start'] == {'why': 'history', 'from': DAYS[0]}
    gone = begin(client, ticker='GONE', hidden=False, start='1y')
    assert gone['about'] == {'halted': True, 'unverified': False, 'start': {'why': 'history', 'from': DAYS[0]}}
    assert DAYS[199] not in json.dumps(gone), 'when trading stopped is still to come'
    assert begin(client, ticker='GONE', hidden=False, start='random')['about']['start'] is None


def test_the_last_year_of_a_share_that_left_is_not_the_last_year(client):
    market_store.bulk_upsert_quote_history(rows('GONE', DAYS[:330]))
    prepared.clear()
    assert begin(client, ticker='GONE', hidden=False, start='1y')['about']['start'] == {'why': 'halted'}


def test_an_unexplained_jump_is_told_at_the_start(client):
    market_store.bulk_upsert_quote_history([{**rows('AAAA', DAYS)[40], 'open': 300, 'high': 300, 'low': 300, 'close': 300}])
    prepared.clear()
    assert begin(client, ticker='AAAA', hidden=False, start='1y')['about']['unverified'] is True


def test_a_hidden_start_tells_nothing_unusual(client):
    assert begin(client, ticker='GONE', hidden=True, start='1y')['about'] is None
    assert begin(client)['about'] is None


# ---- the lot does not repeat itself, and has enough to choose from

def ticker_of(begun):
    return simulation._opened(begun['token'])['t']


def more_shares(monkeypatch, *tickers):
    """`tickers` trade as AAAA does."""
    for number, ticker in enumerate(tickers):
        monkeypatch.setitem(ISIN, ticker, f'UZ70000001{number:02}')
        market_store.bulk_upsert_quote_history(rows(ticker, DAYS))
    prepared.clear()


def test_the_share_drawn_is_never_the_one_before(client, monkeypatch):
    more_shares(monkeypatch, 'BBBB')
    memo, last = None, None
    for _ in range(30):
        begun = begin(client, start='1y', **({'drawn': memo} if memo else {}))
        assert ticker_of(begun) != last
        memo, last = begun['drawn'], ticker_of(begun)


def test_with_enough_shares_none_of_the_last_five_comes_again(client, monkeypatch):
    more_shares(monkeypatch, *(f'BB{i:02}' for i in range(7)))
    memo, played = None, []
    for _ in range(40):
        begun = begin(client, start='random', **({'drawn': memo} if memo else {}))
        assert ticker_of(begun) not in played[-5:]
        memo = begun['drawn']
        played.append(ticker_of(begun))


def test_a_share_named_by_the_reader_counts_as_played(client, monkeypatch):
    more_shares(monkeypatch, 'BBBB')
    for _ in range(10):
        named = begin(client, ticker='BBBB', hidden=False, start='1y')
        assert ticker_of(begin(client, start='1y', drawn=named['drawn'])) == 'AAAA'


def test_the_only_share_there_is_comes_again(client):
    first = begin(client)
    assert ticker_of(begin(client, drawn=first['drawn'])) == ticker_of(first) == 'AAAA'


def test_what_was_played_is_sealed_tells_nothing_and_is_no_token(client, monkeypatch):
    more_shares(monkeypatch, 'BBBBBBP')
    memo, lengths = None, set()
    for _ in range(8):
        begun = begin(client, hidden=True, **({'drawn': memo} if memo else {}))
        memo = begun['drawn']
        lengths.add(len(memo))
        assert not re.search(rb'AAAA|BBBB', base64.urlsafe_b64decode(memo))
        assert client.get(URL + '/next', params={'token': memo}).json()['detail'] == {'code': 'restart'}
        # Nor is a token a memory of what was played: it is passed over.
        assert simulation._played_before(begun['token']) == []
    assert len(lengths) == 1


@pytest.mark.parametrize('memo', ['', 'x', 'é', 'A' * 5000], ids=['empty', 'short', 'not ascii', 'long'])
def test_a_memo_that_is_not_ours_is_passed_over(client, memo):
    assert begin(client, drawn=memo)['drawn']


def test_a_memo_ends_with_its_time(client, monkeypatch):
    memo = begin(client)['drawn']
    assert simulation._played_before(memo) == ['AAAA']
    monkeypatch.setattr(simulation, '_now', lambda: simulation.time.time() + simulation.TOKEN_DAYS * 86400 + 1)
    assert simulation._played_before(memo) == []


@pytest.mark.parametrize('start, asked, within', [('1y', DAYS.index('2025-12-25'), 20), ('3y', 59, 60), ('2y', 59, 60)])
def test_a_share_that_becomes_easy_to_sell_soon_after_the_day_asked_for_is_drawn(client, start, asked, within):
    """Hard to sell until so many sessions after it: drawn on the first day it is not."""
    def easy_from(day):
        # The level of a day is made of the 60 sessions before it: more than half of them have to be lively.
        market_store.bulk_upsert_quote_history(rows('AAAA', DAYS, 1e5) + rows('AAAA', DAYS, 2e8)[day - 31:])
        prepared.clear()
    levels = simulation.liquidity.level_at
    easy_from(asked + within - 5)
    begun = begin(client, start=start)
    at = len(DAYS) - 1 - begun['days_left']
    assert asked < at <= asked + within and begun['past'][-1]['level'] >= 2
    candles = client.get('/api/backtest/history/AAAA').json()['candles']
    assert all(levels(candles, DAYS, DAYS[day])['level'] < 2 for day in range(asked, at)), 'the first such day'
    easy_from(asked + within + 15)
    assert client.get(URL, params={'start': start}).json()['detail'] == {'code': 'nothing'}


def test_a_share_drawn_openly_gives_no_wrong_reason_for_its_start(client):
    assert begin(client, hidden=False, start='3y')['about']['start'] is None
