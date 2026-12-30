"""What the backtest is given to calculate on (server/backtest/, tz-backtest.md §3, 4а-4в, 5б)."""
import json
from datetime import date, timedelta
from pathlib import Path

import pytest

import catalogue.market_store as market_store
from corporate_actions import ShareAction
from server.backtest import dividends, liquidity, reports, sessions
from server.backtest.settings import settings

FIXTURES = Path(__file__).parent / 'fixtures'
SPLIT = (ShareAction('2024-11-26', 5.0, 'bonus', 'https://example.test/'),)


def row(day, close=100.0, *, open_=None, high=None, low=None, qty=10.0, turnover=None, trades=3):
    open_ = close or 100 if open_ is None else open_
    return {'trade_date': day.replace('-', ''), 'close_price': close, 'open_price': open_,
            'high_price': max(open_, close or open_) if high is None else high,
            'low_price': min(open_, close or open_) if low is None else low,
            'quantity': qty, 'turnover': qty * (close or 0) if turnover is None else turnover, 'trade_count': trades}


def weekdays(count, start='2022-01-03'):
    day, days = date.fromisoformat(start), []
    while len(days) < count:
        if day.weekday() < 5:
            days.append(day.isoformat())
        day += timedelta(days=1)
    return days


# §4б -------------------------------------------------------------------------

def test_a_split_restates_prices_and_shares_once_and_leaves_the_money():
    """§8.28, on the closes of the exchange around 26.11.2024."""
    found = sessions.build([row('2024-11-15', 15300, qty=200), row('2024-11-18', 15399, open_=15000, qty=100),
                            row('2024-11-26', 3100, open_=3086, qty=500)], actions=SPLIT, ticker='AAAA')
    assert [c[0] for c in found.candles] == ['2024-11-15', '2024-11-18', '2024-11-26']
    assert found.candles[1] == ['2024-11-18', 3000, 3079.8, 3000, 3079.8, 500, 1539900, 3]
    assert found.candles[2] == ['2024-11-26', 3086, 3100, 3086, 3100, 500, 1550000, 3]
    assert [(a['ex_date'], a['ratio']) for a in found.adjustments] == [('2024-11-26', 5.0)]
    assert found.unverified_days == []


@pytest.mark.parametrize('first_open, flagged', [
    (3086, False),      # near K: the prices were as printed
    (15400, True),      # near 1: restated before they came here
    (7700, True),       # neither
])
def test_a_split_the_prices_do_not_confirm_is_flagged(first_open, flagged):
    found = sessions.build([row('2024-11-18', 15399), row('2024-11-26', first_open)], actions=SPLIT, ticker='AAAA')
    assert found.unverified_days == (['2024-11-26'] if flagged else [])


# 5760 → 2880 at 3 for 1: a rise of half in today's shares.
MOVED = [row('2026-04-20', 5760), row('2026-04-21', 2880), row('2026-04-22', 3456)]


@pytest.mark.parametrize('filed, flagged', [(['2026-04-21'], []), ([], ['2026-04-21'])])
def test_a_split_with_its_own_filing_is_not_doubted_for_the_price_of_its_day(filed, flagged):
    """§4б asks for a check by hand where the ratio is neither K nor 1: the filing is that check."""
    found = sessions.build(MOVED, actions=(ShareAction('2026-04-21', 3.0, 'bonus', ''),), ticker='AAAA', filed=filed)
    assert found.unverified_days == flagged
    assert [c[4] for c in found.candles] == [1920, 2880, 3456]


@pytest.mark.parametrize('ratio', [1.5, 2.0, 5.0])
@pytest.mark.parametrize('dated', ['2024-01-03', '2024-01-04', '2024-01-08', '2024-01-09'])
def test_a_filed_split_on_the_wrong_session_is_still_caught(ratio, dated):
    """The prices change on 05.01: with any other date the step is left there, unexplained."""
    rows = [row(day, 90.0) for day in ('2024-01-02', '2024-01-03', '2024-01-04')] + [
        row(day, 90 / ratio) for day in ('2024-01-05', '2024-01-08', '2024-01-09')]
    wrong = sessions.build(rows, actions=(ShareAction(dated, ratio, 'bonus', ''),), ticker='AAAA', filed=[dated])
    assert '2024-01-05' in wrong.unverified_days
    right = sessions.build(rows, actions=(ShareAction('2024-01-05', ratio, 'bonus', ''),), ticker='AAAA', filed=['2024-01-05'])
    assert right.unverified_days == []


def test_a_filing_excuses_its_own_day_only():
    later = [*MOVED, row('2026-04-23', 1700)]
    actions = (ShareAction('2026-04-21', 3.0, 'bonus', ''),)
    assert sessions.build(later, actions=actions, ticker='AAAA', filed=['2026-04-21']).unverified_days == ['2026-04-23']


def test_two_splits_multiply_and_a_consolidation_works_the_same_way():
    actions = (ShareAction('2024-02-01', 4.0, 'split', ''), ShareAction('2024-03-01', 0.5, 'split', ''))
    found = sessions.build([row('2024-01-31', 200, qty=1), row('2024-02-01', 50, qty=4), row('2024-03-01', 100, qty=2)],
                           actions=actions, ticker='AAAA')
    assert [(c[4], c[5], c[6]) for c in found.candles] == [(100, 2, 200), (100, 2, 200), (100, 2, 200)]
    assert found.unverified_days == []


def test_a_move_over_40_percent_without_a_split_waits_for_a_check():
    found = sessions.build([row('2024-01-01', 100), row('2024-01-02', 140), row('2024-01-03', 197), row('2024-01-04', 117)],
                           actions=(), ticker='AAAA')
    assert found.unverified_days == ['2024-01-03', '2024-01-04']
    listed = sessions.build([row('2024-01-01', 100), row('2024-01-08', 100)], actions=(), ticker='AAAA', unplaced=['2024-01-05'])
    assert listed.unverified_days == ['2024-01-08']


# §4в.2 -----------------------------------------------------------------------

@pytest.mark.parametrize('bad', [
    row('2024-01-02', 0), row('2024-01-02', None), row('2024-01-02', -5), row('2024-01-02', 100, low=0),
    {**row('2024-01-02'), 'open_price': None},
    row('2024-01-02', 100, low=120, high=110), row('2024-01-02', 130, open_=100, high=110),
    row('2024-01-02', 100, open_=90, high=110, low=95),
])
def test_a_day_with_an_impossible_price_is_left_out_and_counted(bad, caplog):
    good = [row('2024-01-01', 100), row('2024-01-03', 101)]
    found = sessions.build([good[0], bad, good[1]], actions=(), ticker='AAAA')
    assert found.candles == sessions.build(good, actions=(), ticker='AAAA').candles
    assert found.rejected == 1 and 'AAAA' in caplog.text


def test_a_low_kept_in_single_precision_is_no_error():
    found = sessions.build([row('2024-01-01', 4147.2, open_=4200, low=4147.2001953)], actions=(), ticker='AAAA')
    assert found.rejected == 0 and found.candles[0][3] == 4147.2


def test_a_day_the_exchange_only_carried_forward_is_no_candle():
    found = sessions.build([row('2024-01-01', 100), row('2024-01-02', 100, qty=0), row('2024-01-03', 100)], actions=(), ticker='AAAA')
    assert [c[0] for c in found.candles] == ['2024-01-01', '2024-01-03'] and found.rejected == 0


def test_an_unknown_number_of_trades_stays_unknown():
    assert sessions.build([row('2024-01-01', trades=None)], actions=(), ticker='AAAA').candles[0][7] is None


@pytest.fixture
def store(monkeypatch, tmp_path):
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    return market_store


def stored(store, isin='UZ7000000001'):
    return store.get_quote_history([isin], 3650)[isin]


def test_a_day_sent_twice_keeps_its_last_version(store):
    """§8.30, through the store the collectors write to."""
    day = {'isin': 'UZ7000000001', 'trade_date': '2024-01-02', 'open': 100, 'high': 110, 'low': 99, 'quantity': 5, 'turnover': 500}
    store.bulk_upsert_quote_history([{**day, 'close': 100}, {**day, 'close': 105}])
    store.bulk_upsert_quote_history([{**day, 'close': 108}])
    found = sessions.build(stored(store), actions=(), ticker='AAAA')
    assert [c[4] for c in found.candles] == [108] and found.rejected == 0


def test_a_negotiated_deal_changes_neither_the_candle_nor_the_level(store):
    """§8.27: from the executions of a day to the candle."""
    import trade_stats

    def deal(at, price, qty, board='G1'):
        return {'issue_code': 'UZ7000000001', 'trade_date': '20240102', 'trade_datetime': f'2024-01-02 11:0{at}:00', 'trade_number': at,
                'trade_price': price, 'trade_quantity': qty, 'trading_value': price * qty, 'board_id': board, 'market_id': 'STK'}
    session = [deal(1, 100, 10), deal(2, 104, 20), deal(3, 102, 5)]
    answers = []
    for deals in (session, [*session, deal(4, 500, 2_000_000, board='T1')]):
        store.bulk_upsert_quote_history(store.trade_stats_as_history(trade_stats.aggregate_by_day('UZ7000000001', deals)))
        found = sessions.build(stored(store), actions=(), ticker='AAAA')
        answers.append((found.candles, liquidity.level_at(found.candles, ['2024-01-02'], None)))
    assert answers[0] == answers[1]
    assert answers[0][0][0][5] == 35


# §4а -------------------------------------------------------------------------

def candle(day, turnover=2e8, trades=30):
    return [day, 1, 1, 1, 1, turnover, turnover, trades]


def test_the_level_counts_the_exchange_s_days_with_a_trading_saturday():
    """§8.31: 12.12.2026 was a Saturday with trades."""
    days = [d for d in weekdays(70, '2026-09-21') if d < '2026-12-12'] + ['2026-12-12']
    every = liquidity.level_at([candle(d) for d in days], days, None)
    assert (every['traded'], every['days'], every['level']) == (60, 60, 3)
    without = liquidity.level_at([candle(d) for d in days[:-1]], days, None)
    assert (without['traded'], without['days']) == (59, 60)


def test_a_level_knows_only_the_days_before():
    days = weekdays(90)
    candles = [candle(d, 2e8 if i < 60 else 1e5) for i, d in enumerate(days)]
    assert liquidity.level_at(candles, days, days[60]) == liquidity.level_at(candles[:60], days[:60], days[60])
    assert liquidity.level_at(candles, days, days[60])['level'] == 3


def test_a_level_without_the_number_of_trades_rests_on_the_other_two():
    days = weekdays(60)
    known = liquidity.level_at([candle(d, trades=None) for d in days], days, None)
    assert known['trades'] is None and known['level'] == 3


def test_the_screen_and_the_server_measure_alike():
    """The same cases are checked by tests/backtest-liquidity.test.js."""
    cases = json.loads((FIXTURES / 'backtest_levels.json').read_text())
    assert len(cases) >= 6
    for case in cases:
        found = liquidity.level_at(case['candles'], case['market_days'], case['date'])
        assert {k: found[k] for k in case['expected']} == pytest.approx(case['expected']), case['name']


# §5б -------------------------------------------------------------------------

def filing(**over):
    return {'filing_id': 1, 'ticker': 'AAAA', 'decision_date': '2022-06-17', 'pub_date': '2022-06-20', 'ordinary_amount': 1.32,
            'ordinary_start': '2022-06-27', 'ordinary_end': '2022-08-15', 'preferred_amount': 4.0, 'preferred_start': None, 'preferred_end': None, **over}


def payout(item, days=None, candles=(), actions=(), **over):
    days = days or weekdays(200)
    args = {'preferred': False, 'actions': actions, 'market_days': days, 'candles': list(candles), 'today': '2022-12-31', **over}
    return dividends.build([item], **args)


def test_a_dividend_goes_to_who_held_three_trading_days_before_the_decision():
    """§8.34: the dates of the decision of 17.06.2022."""
    one, = payout(filing(), candles=[candle('2022-06-16')])
    assert one == {'decision': '2022-06-17', 'decision_estimated': False, 'record': '2022-06-14', 'record_estimated': True,
                   'pay': '2022-08-15', 'pay_estimated': False, 'amount': 1.32, 'yield_pct': 132.0}


def test_a_payment_without_a_period_comes_60_days_after_the_decision():
    one, = payout(filing(), preferred=True)
    assert (one['amount'], one['pay'], one['pay_estimated']) == (4.0, '2022-08-16', True)
    backwards, = payout(filing(ordinary_end='2002-08-15'))
    assert (backwards['pay'], backwards['pay_estimated']) == ('2022-08-16', True)


def test_a_dividend_before_a_split_is_restated_with_the_price():
    one, = payout(filing(), candles=[['2022-06-16', *[2.64] * 4, 1, 1, 1]], actions=(ShareAction('2022-09-01', 2.0, 'split', ''),))
    assert (one['amount'], one['yield_pct']) == (0.66, 25.0)


def test_a_decision_with_an_impossible_date_counts_from_its_publication():
    one, = payout(filing(decision_date='2108-10-02'))
    assert (one['decision'], one['decision_estimated']) == ('2022-06-20', True)


@pytest.mark.parametrize('item', [filing(ordinary_amount=None), filing(ordinary_amount=0), filing(decision_date='2023-06-17', pub_date='2023-06-17')])
def test_no_amount_or_no_decision_yet_is_no_dividend(item):
    assert payout(item) == []


def event(published, period, income, profit, kind='revenue'):
    year, quarter = int(period[:4]), period[5:]
    end = f'{year}-{["03-31", "06-30", "09-30"][int(quarter) - 1]}' if quarter else f'{year}-12-31'
    return {'type': 'report', 'date': published, 'period': period, 'period_end': end,
            'income': {'kind': kind, 'value': income} if income is not None else None, 'net_income': profit}


def test_a_report_states_its_change_from_the_same_period_a_year_before():
    found = reports.build([event('2024-05-01', '2024Q1', 150.0, 13.0), event('2023-05-01', '2023Q1', 100.0, 10.0),
                           event('2024-08-01', '2024Q2', 300.0, 30.0), {'type': 'dividend', 'date': '2024-01-01'}])
    assert [r['date'] for r in found] == ['2023-05-01', '2024-05-01', '2024-08-01']
    assert found[1] == {'date': '2024-05-01', 'period': '2024Q1', 'income': 150.0, 'income_kind': 'revenue', 'net_income': 13.0,
                        'income_yoy': 50.0, 'net_income_yoy': 30.0}
    assert found[2]['income_yoy'] is None


def test_a_report_has_no_change_from_a_loss_another_line_or_a_later_filing():
    loss = reports.build([event('2023-05-01', '2023Q1', 100.0, -10.0), event('2024-05-01', '2024Q1', 120.0, 5.0, kind='total_income')])
    assert (loss[1]['net_income_yoy'], loss[1]['income_yoy']) == (None, None)
    late = reports.build([event('2024-06-01', '2023Q1', 100.0, 10.0), event('2024-05-01', '2024Q1', 120.0, 12.0)])
    assert late[0]['period'] == '2024Q1' and late[0]['net_income_yoy'] is None


def test_the_settings_are_the_specification_s():
    assert settings() == {
        'liquidity': {'window_days': 60, 'participation_pct': 10, 'buy_days': 14,
                      'levels': {'turnover': [1e8, 1e7], 'share': [90, 60], 'trades': [20, 5]},
                      'slippage_pct': {'high': 0, 'medium': 1, 'low': 2.5}},
        'record_lag_days': 3, 'pay_lag_days': 60, 'settlement_days': 0, 'dividend_tax_pct': None,
        'min_traded_of_60': 20, 'min_history_days': 60, 'jump_pct': 40}
