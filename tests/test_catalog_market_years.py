"""«Оценка рынком» and «На акцию» of the past years: struck on the price and the share count of each year's end."""
import json
from datetime import date

import pytest

import corporate_actions
import financial_columns.share_disclosures as share_disclosures  # before a test counts connections: it keeps its own name of them
from corporate_actions import ShareAction
from server.catalog import issuer_compare as cmp, market_years
from tests.test_catalog_coefficients import made_up

# The made-up enterprise of 2024: profit 0.06, equity 0.6, revenue 1.0, charter capital 0.1, net debt 0.1 (millions).
CLASSES = [{'ticker': 'AAAA', 'isin': 'UZ7000010001', 'preferred': False, 'shares': 1000.0, 'par': 100.0, 'traded': True}]
PREFERRED = {'ticker': 'AAAAP', 'isin': 'UZ700001K001', 'preferred': True, 'shares': 100.0, 'par': 100.0, 'traded': True}
KEYS = ('pe', 'pb', 'dy', 'ps', 'eve', 'eps', 'bvps', 'payout')


def paid(day, ordinary, preferred=None):
    return {'decision_date': day, 'pub_date': day, 'ordinary_amount': ordinary, 'preferred_amount': preferred}


def close(price, day, isin='UZ7000010001', year=2024):
    return {(isin, year): {'close': price, 'date': day}}


def acted(monkeypatch, **by):
    monkeypatch.setattr(corporate_actions, 'actions_for', lambda ticker: by.get(ticker, ()))


def years(closes, payments=(), classes=CLASSES, disclosed=None, only=(2024,)):
    return market_years.of_issuer({'isin': 'UZ7000010001', 'ticker': 'AAAA', 'share_type': 'ordinary', 'share_classes': classes}, payments, closes, only, disclosed or {})


def view(prepared, template='industry', first=None, last=None, **today):
    co, _ = made_up(last, first, template)
    co.ticker = 'AAAA'
    row = {'issuer_shares': 1000.0, 'issuer_par': 100_000.0, 'pe': 9.0, 'market_cap': 1_200_000.0, **today, 'market_years': prepared}
    return cmp.compare_view(co, 'x', {'AAAA': co}, {'AAAA': 'x'}, {'AAAA': row}), co


def of_2024(*args, **kw):
    got, co = view(*args, **kw)
    return got['coef']['priced'][co.grid['keys'].index('2024')]


def test_every_figure_of_a_past_year_by_hand():
    row = of_2024(years(close(1200.0, '2024-12-27'), [paid('2024-06-20', 30.0), paid('2023-06-20', 99.0), paid('2025-01-15', 77.0)]))
    v = row['v']
    assert v['pe'] == pytest.approx(1.2 / .06) and v['pb'] == pytest.approx(1.2 / .6) and v['ps'] == pytest.approx(1.2 / 1.0)
    assert v['eps'] == pytest.approx(60) and v['bvps'] == pytest.approx(600)
    assert v['payout'] == pytest.approx(30_000 / 60_000 * 100) and v['dy'] == pytest.approx(30 / 1200 * 100), 'only what was decided in the year'
    assert row['say']['eve'] == 'ebitda', 'the first year has no depreciation to add'
    assert row['price'] == [{'ticker': 'AAAA', 'date': '2024-12-27', 'close': 1200.0}]


def test_ev_to_ebitda_of_a_past_year():
    co, _ = made_up()
    row = {'issuer_shares': 1000.0, 'issuer_par': 100_000.0, 'market_years': years(close(1200.0, '2025-12-29', year=2025), only=(2025,))}
    # A later period holds today's figure; 2025 is then a past year.
    i = co.grid['keys'].index('2025')
    assert market_years.priced(co, i, row)['v']['eve'] == pytest.approx((1.2 + .1) / .12)


@pytest.mark.parametrize('day, known', [('2024-10-02', True), ('2024-10-01', False)])
def test_a_price_of_ninety_days_before_the_year_s_end_is_the_last_one_taken(day, known):
    row = of_2024(years(close(1200.0, day)))
    assert ('pe' in row['v']) is known and row['v']['eps'] == pytest.approx(60) and row['v']['bvps'] == pytest.approx(600)
    if not known:
        assert {row['say'][k] for k in ('pe', 'pb', 'dy', 'ps', 'eve')} == {'price_then'}


def test_without_any_price_the_figures_per_share_stand():
    row = of_2024(years({}, [paid('2024-06-20', 30.0)]))
    assert set(row['v']) == {'eps', 'bvps', 'payout'} and row['say']['pe'] == 'price_then' and row['price'] == []


def test_a_free_issue_after_the_year_restates_price_and_count_once(monkeypatch):
    """URTS: five shares for one on 2024-11-26, 2023 is the raw price times the old count."""
    acted(monkeypatch, AAAA=(ShareAction('2025-11-26', 5.0, 'bonus', 'https://new-api.openinfo.uz/'),))
    now = {'issuer_shares': 5000.0, 'issuer_par': 500_000.0}
    prepared = years(close(1200.0, '2024-12-27'), [paid('2024-06-20', 30.0)], [{**CLASSES[0], 'shares': 5000.0}])
    v = of_2024(prepared, last={'F1:410': 500.0}, **now)['v']
    assert v['pe'] == pytest.approx(1200 * 1000 / 60_000) and v['dy'] == pytest.approx(30 / 1200 * 100) and v['payout'] == pytest.approx(50)
    assert v['eps'] == pytest.approx(60 / 5) and v['bvps'] == pytest.approx(600 / 5), 'in today\'s shares: no jump at the split'


def test_a_new_par_value_leaves_the_capital_and_counts_the_same(monkeypatch):
    acted(monkeypatch, AAAA=(ShareAction('2025-05-19', 2.0, 'split', 'https://new-api.openinfo.uz/'),))
    prepared = years(close(1200.0, '2024-12-27'), classes=[{**CLASSES[0], 'shares': 2000.0, 'par': 50.0}])
    v = of_2024(prepared, issuer_shares=2000.0)['v']
    assert v['pe'] == pytest.approx(20) and v['eps'] == pytest.approx(30)


@pytest.mark.parametrize('charter, known', [(100.0, True), (50.0, True), (70.0, False)])
def test_a_split_of_the_exchange_s_list_is_told_by_the_charter_capital(monkeypatch, charter, known):
    """The list does not say whether it was a new par value or a free issue."""
    acted(monkeypatch, AAAA=(ShareAction('2025-05-19', 2.0, 'split', 'https://uzse.uz/isu_infos/STK?isu_cd=UZ7000010001'),))
    row = of_2024(years(close(1200.0, '2024-12-27')), first={'F1:410': charter})
    assert ('pe' in row['v']) is known and (known or row['say']['pe'] == 'shares_then')


def test_a_listed_split_no_price_confirms_leaves_the_count_unknown(monkeypatch):
    split = corporate_actions.ExchangeSplit('AAAA', 'UZ7000010001', '2025-03-01', 3.0)
    monkeypatch.setattr(corporate_actions, 'unrestated_splits', lambda: [split])
    assert set(of_2024(years(close(1200.0, '2024-12-27')))['say'].values()) >= {'shares_then'}
    monkeypatch.setattr(corporate_actions, 'unrestated_splits', lambda: [corporate_actions.ExchangeSplit('AAAA', 'UZ7000010001', '2023-03-01', 3.0)])
    assert 'pe' in of_2024(years(close(1200.0, '2024-12-27')))['v'], 'one before the year changes nothing of it'


def test_a_paid_issue_since_gives_no_figure_until_the_report_s_own_count_is_known():
    sold = {'F1:410': 80.0}
    row = of_2024(years(close(1200.0, '2024-12-27'), [paid('2024-06-20', 30.0)]), first=sold)
    assert set(row['v']) == {'dy'} and {row['say'][k] for k in KEYS if k != 'dy'} == {'shares_then'}, 'the yield is of one share'
    filed = {2024: {'ordinary_shares': '800', 'ordinary_only_at_end': True}}
    v = of_2024(years(close(1200.0, '2024-12-27'), [paid('2024-06-20', 30.0)], disclosed=filed), first=sold)['v']
    assert v['pe'] == pytest.approx(1200 * 800 / 60_000) and v['eps'] == pytest.approx(75) and v['payout'] == pytest.approx(40)
    part = {2024: {'ordinary_shares': '800', 'ordinary_only_at_end': False}}
    assert of_2024(years(close(1200.0, '2024-12-27'), disclosed=part), first=sold)['say']['pe'] == 'shares_then', 'a count of one class is not the whole'


def test_a_count_today_s_own_capital_denies_proves_no_earlier_one():
    row = of_2024(years(close(1200.0, '2024-12-27')), issuer_par=150_000.0)
    assert row['say']['eps'] == row['say']['pe'] == 'shares_then'


def test_a_preferred_class_without_a_fresh_price_follows_today_s_rule():
    classes = [{**CLASSES[0], 'shares': 900.0}, PREFERRED]
    stale = close(500.0, '2024-03-01', 'UZ700001K001')
    v = of_2024(years({**close(1200.0, '2024-12-27'), **stale}, classes=classes))['v']
    assert v['pe'] == pytest.approx(1200 * 900 / 60_000) and v['eps'] == pytest.approx(60), 'an idle preferred class is out of the value, not of the count'
    unknown = of_2024(years(close(1200.0, '2024-12-27'), classes=classes))
    assert unknown['say']['pe'] == 'cap_then', 'one that has traded since, with no price of then, is not known'
    never = [classes[0], {**PREFERRED, 'traded': False}]
    assert 'pe' in of_2024(years(close(1200.0, '2024-12-27'), classes=never))['v']
    both = of_2024(years({**close(1200.0, '2024-12-27'), **close(500.0, '2024-12-20', 'UZ700001K001')}, classes=classes))
    assert both['v']['pe'] == pytest.approx((1200 * 900 + 500 * 100) / 60_000) and len(both['price']) == 2


def test_a_loss_negative_equity_and_a_multiple_over_a_hundred_have_today_s_words():
    row = of_2024(years(close(1200.0, '2024-12-27')), first={'F2:270': -5.0})
    assert row['marks']['pe']['status'] == 'loss' and row['say']['payout'] == 'loss' and row['v']['eps'] == pytest.approx(-5)
    row = of_2024(years(close(1200.0, '2024-12-27')), first={'F1:480': -10.0, 'F1:770': 1010.0})
    assert row['marks']['pb']['status'] == 'negative_equity' and row['v']['bvps'] == pytest.approx(-10)
    row = of_2024(years(close(1200.0, '2024-12-27')), first={'F2:270': 1.0})
    assert 'pe' not in row['v'] and row['marks']['pe'] == {'value': pytest.approx(1200), 'status': 'over_100', 'marks': ['over_100']}


def test_a_year_whose_report_does_not_close_gives_no_figure():
    row = of_2024(years(close(1200.0, '2024-12-27')), first={'F1:770': 900.0})
    assert not set(row['v']) - {'dy'} and row['say']['pb'] == row['say']['pe'] == 'report'


def test_a_type_of_company_gets_its_own_rows_alone():
    got, co = view(years(close(1200.0, '2024-12-27')), template='finance')
    row = got['coef']['priced'][co.grid['keys'].index('2024')]
    assert not {'ps', 'eve'} & {*row['v'], *row['say'], *row['marks']} and {'pe', 'pb', 'eps'} <= set(row['v'])


def grouped(closes, only=(2022, 2023, 2024), decided=(), **mine):
    """AAAA beside three enterprises of today, its past years at their own prices."""
    from tests.test_catalog_coefficients import ENTERPRISE, struck
    names, cos = ['2022', '2023', '2024', '2025'], {}
    for ticker in ('AAAA', 'BBBB', 'CCCC', 'DDDD'):
        cos[ticker], _ = struck('industry', {line: dict.fromkeys(names, v) for line, v in ENTERPRISE.items()}, names, ticker=ticker)
    priced = {k: v for y, p in closes.items() for k, v in close(p, f'{y}-12-20', year=y).items()}
    row = lambda pe, dy, **more: {'issuer_shares': 1000.0, 'issuer_par': 100_000.0, 'pe': pe, 'pb': 1.0, 'dy': dy, 'ps': 1.0, 'market_cap': 1_200_000.0, **more}
    market = {'AAAA': {**row(15.0, 4.0, market_years=years(priced, decided, only=only)), **mine}, 'BBBB': row(5.0, 1.0), 'CCCC': row(18.0, 2.0), 'DDDD': row(25.0, 9.0)}
    return cmp.compare_view(cos['AAAA'], 'x', cos, dict.fromkeys(cos, 'x'), market)


def points_of(view, sel=5):
    pool = view['sel'][sel]['pools']['all']
    assert {x['k'] for x in (*pool['good'], *pool['bad'])} == {p['k'] for p in pool['quad']}
    return {p['k']: p for p in pool['quad']}


@pytest.mark.parametrize('closes, place', [({}, None), ({2024: 1200.0}, None), ({2023: 1200.0, 2024: 600.0}, 50.0), ({2022: 1800.0, 2023: 1200.0, 2024: 600.0}, 200 / 3)])
def test_today_s_valuation_is_set_against_the_company_s_own_past_years_from_two_of_them(closes, place):
    """P/E of 20 and 10, then of 30 as well, beside today's 15: cheaper than the dear years, dearer than the cheap one."""
    got = points_of(grouped(closes)).get('pe')
    assert (got and got['self']) == (place and pytest.approx(place))
    if got:
        assert got['peer'] == pytest.approx(200 / 3) and got['lv'] == 15.0 and got['today'] is True


def test_a_yield_above_its_usual_is_the_better_one():
    decided = [paid(f'{y}-06-20', 12.0) for y in (2022, 2023, 2024)]
    view = grouped({2022: 1200.0, 2023: 1200.0, 2024: 200.0}, decided=decided)  # 1 %, 1 % and 6 %, today 4 %
    assert points_of(view)['dy']['self'] == pytest.approx(200 / 3) and points_of(view)['dy']['peer'] == pytest.approx(200 / 3)
    word = {x['k']: x['word'] for x in view['sel'][5]['pools']['all']['good']}
    assert word['dy'] == 'better' and word['pe'] == 'cheaper'


def test_today_s_valuation_has_no_point_without_a_market_or_under_a_mark_and_the_same_one_beside_an_earlier_year():
    closes = {2022: 1800.0, 2023: 1200.0, 2024: 600.0}
    view = grouped(closes)
    assert points_of(view, 4)['pe'] == points_of(view)['pe'], 'it is of today whatever year is chosen'
    assert 'pe' not in points_of(grouped(closes, pe=None)) and 'pe' not in points_of(grouped(closes, issuer_par=150_000.0))


def test_no_past_price_moves_today_s_figures_medians_or_places():
    def drop(view):
        """All but the company's own history: its colours, and the points that are set against it."""
        pools = lambda e: {name: {k: v for k, v in pool.items() if k not in ('quad', 'good', 'bad')} for name, pool in e['pools'].items()}
        return json.dumps({**view, 'coef': {k: v for k, v in view['coef'].items() if k != 'priced'}, 'sel': {s: {**{k: v for k, v in e.items() if k != 'self'}, 'pools': pools(e)} for s, e in view['sel'].items()}}, default=str)
    plain, _ = view({})
    got, co = view(years(close(1200.0, '2024-12-27')))
    assert drop(plain) == drop(got)
    assert co.grid['keys'].index('2025') not in got['coef']['priced'], 'the latest column holds today\'s figure'
    plain, got = grouped({}, only=()), grouped({2022: 1800.0, 2023: 1200.0, 2024: 600.0})
    assert drop(plain) == drop(got) and set(points_of(got)) - set(points_of(plain)) == {'pe', 'pb', 'ps', 'eve'}
    assert all(points_of(got)[k] == p for k, p in points_of(plain).items()), 'the other points stand where they did'


def test_the_history_is_coloured_by_what_is_usual_for_the_company():
    keys = (2022, 2023, 2024)
    from tests.test_catalog_coefficients import ENTERPRISE, struck
    names = [*map(str, keys), '2025']
    co, _ = struck('industry', {line: dict.fromkeys(names, v) for line, v in ENTERPRISE.items()}, names)
    co.ticker = 'AAAA'
    closes = {k: v for y, p in zip(keys, (600.0, 1200.0, 2400.0)) for k, v in close(p, f'{y}-12-20', year=y).items()}
    row = {'issuer_shares': 1000.0, 'issuer_par': 100_000.0, 'market_years': years(closes, only=keys)}
    got = cmp.compare_view(co, 'x', {'AAAA': co}, {'AAAA': 'x'}, {'AAAA': row})
    own = got['sel'][max(got['sel'])]['self']
    heat = dict(zip((co.grid['keys'][i] for i in got['sel'][max(got['sel'])]['ys']), own['pe']['heat']))
    assert heat['2022'] > 0 > heat['2024'] and heat['2023'] == 0 and heat['2025'] is None, 'dearer than usual is worse'
    assert own['pe']['trend'] is None and set(own['eps']['heat']) == {None}


def test_dollars_take_the_rates_of_the_year_itself():
    got, co = view(years(close(1200.0, '2024-12-27')))
    i = co.grid['keys'].index('2024')
    rates = [{'flow': 10.0, 'stock': 20.0} if j == i else {'flow': 1.0, 'stock': 1.0} for j in range(co.grid['n'])]
    row = cmp.convert_compare(got, rates)['coef']['priced'][i]
    assert row['v']['eps'] == pytest.approx(6) and row['v']['bvps'] == pytest.approx(30) and row['v']['pe'] == pytest.approx(20)
    assert row['price'][0]['close'] == 1200.0, 'the deal was in sums'


# ------------------------------------------------------------------ the store
@pytest.fixture
def store(tmp_path, monkeypatch):
    import catalogue.storage as storage
    import reports_catalog as rc
    monkeypatch.setattr(rc, 'CATALOG_DB', str(tmp_path / 'catalog.db'), raising=False)
    monkeypatch.setattr(storage, 'APP_DATA_DIR', tmp_path, raising=False)
    storage.get_catalog_conn().close()
    return storage


def test_the_last_traded_close_of_every_year_is_one_question(store, monkeypatch):
    import catalogue.market_store as market
    conn = store.get_catalog_conn()
    with conn:
        conn.executemany('INSERT INTO catalog_quote_history (isin, trade_date, close_price, quantity) VALUES (?,?,?,?)', [
            ('A', '20231228', 10, 5), ('A', '2023-12-29', 11, 5), ('A', '20231230', 12, 0), ('A', '20240105', 99, 5), ('A', '20241230', None, 5), ('A', '20241227', 20, 1), ('B', '20240301', 7, 1)])
    conn.close()
    asked, real = [], store.get_catalog_conn

    class Counted:
        def __init__(self): self.conn = real()
        def execute(self, *a): asked.append(a[0]); return self.conn.execute(*a)
        def close(self): self.conn.close()
    monkeypatch.setattr(store, 'get_catalog_conn', Counted)
    got = market.year_closes(['A', 'B', 'C'], 2024)
    assert got == {('A', 2023): {'close': 11, 'date': '2023-12-29'}, ('A', 2024): {'close': 20, 'date': '2024-12-27'}, ('B', 2024): {'close': 7, 'date': '2024-03-01'}}
    assert len(asked) == 1 and set(market.year_closes(['A'], 2023)) == {('A', 2023)} and market.year_closes([], 2024) == {}


def test_the_years_are_those_that_have_ended():
    assert market_years.ended(date(2026, 12, 31))[-1] == 2025 and market_years.ended(date(2027, 1, 1))[-1] == 2026


# ----------------------------------------------------------- with the market table
def rows_of(n):
    return [{'ticker': f'T{i}', 'tickers': [f'T{i}'], 'org_id': str(i), 'isin': f'I{i}', 'share_type': 'ordinary',
             'share_classes': [{**CLASSES[0], 'ticker': f'T{i}', 'isin': f'I{i}'}]} for i in range(n)]


def test_every_issuer_and_year_is_read_in_the_same_few_questions(store, monkeypatch):
    import catalogue.market_store as market
    import catalogue.storage as storage
    market.bulk_upsert_quote_history([{'isin': f'I{i}', 'trade_date': f'{y}1220', 'close_price': 10 + i, 'quantity': 1} for i in range(40) for y in range(2020, 2026)])
    asked, real = [0], storage.get_catalog_conn

    class Counted:
        def __init__(self): self.conn = real()
        def execute(self, *a): asked[0] += 1; return self.conn.execute(*a)
        def close(self): self.conn.close()
        def __getattr__(self, name): return getattr(self.conn, name)
    for module in (storage, share_disclosures):
        monkeypatch.setattr(module, 'get_catalog_conn', Counted)

    def cost(n):
        asked[0] = 0
        got = market_years.of_all(rows_of(n), {f'T{i}': [paid('2024-06-20', 1.0)] for i in range(n)}, date(2026, 12, 31))
        assert len(got) == n and list(got['T0']) == [2020, 2021, 2022, 2023, 2024, 2025]
        return asked[0], got
    few, got = cost(2)
    many, _ = cost(40)
    assert few == many <= 4, 'the closes, and the disclosures with the names of their tables'
    assert got['T1'][2024]['today']['market_cap'] == 11 * 1000.0 and got['T1'][2024]['dy'] == pytest.approx(100 / 11)
    assert got['T1'][2022]['dy_why'] == 'no_dividend_data', 'before the first decision the store has, none is not known'
    assert got['T1'][2025]['dy_why'] == 'no_dividend'


def test_a_disclosed_count_reaches_the_year_of_its_own_company(store):
    share_disclosures.record({'issuer_id': '1', 'ticker': 'T1', 'scope': 'separate', 'period_start': '2024-01-01', 'period_end': '2024-12-31', 'unit': 'shares',
                              'source_url': 'https://openinfo.uz/a.xlsx', 'source_standard': 'NSBU', 'ordinary_shares': '800', 'ordinary_only_at_end': True,
                              'source_lines': {'ordinary_shares': 'Form 5', 'ordinary_only_at_end': 'Form 5'}}, actor='test', reason='test')
    found = share_disclosures.at_year_ends()
    assert found[('1', 'T1', 2024)] == share_disclosures.read('1', 'T1', '2024-12-31', 'separate')
    for org, ticker, year in found:  # the reviewed ones too, one by one or all at once
        assert found[(org, ticker, year)] == share_disclosures.read(org, ticker, f'{year}-12-31', 'separate')
    got = market_years.of_all(rows_of(2), {}, date(2026, 12, 31))
    assert got['T1'][2024]['filed']['issuer_shares'] == 800 and got['T0'][2024]['filed'] is None


def test_the_past_years_reach_the_comparison_and_no_reader_of_the_table():
    from server.catalog import issuer_service as svc
    from server.terminal import market_table
    table = {'rows': [{'ticker': 'AAAA', 'tickers': ['AAAA', 'AAAAP']}, {'ticker': 'BBBB'}], 'market_years': {'AAAA': years(close(1200.0, '2024-12-27'))}}
    rows = svc.market_map(table)
    assert rows['AAAAP']['market_years'][2024]['price'][0]['close'] == 1200.0 and 'market_years' not in rows['BBBB']
    assert 'market_years' not in market_table.sent(table) and market_table.sent(table)['rows'] is table['rows']
    changed = {**table, 'market_years': {'AAAA': years(close(1300.0, '2024-12-27'))}}
    assert len({svc.market_digest(svc.market_map(t)) for t in (table, dict(table), changed)}) == 2, 'an old close filled in makes the comparison anew'


def test_the_shared_table_alone_carries_them(monkeypatch):
    import asyncio
    from server.terminal import service
    seen = []

    async def series(ticker, *_):
        return {'periods': ['2025'], 'series': {}}
    monkeypatch.setattr(service, 'universe', lambda **_: [{'ticker': 'UP', 'kind': 'industry', 'tickers': ['UP']}])
    monkeypatch.setattr(service, 'market_context', lambda: {'UP': {'market_cap': 1.0}})
    monkeypatch.setattr(service.cbu, 'context', lambda **_: {'banks': {}})
    monkeypatch.setattr(service.dividends, 'read_snapshot', lambda _t: [paid('2024-06-20', 1.0)])
    monkeypatch.setattr(service, '_history', series)
    monkeypatch.setattr(market_years, 'of_all', lambda rows, payments: seen.append((len(rows), payments)) or {'UP': {}})
    assert asyncio.run(service.screener())['market_years'] == {'UP': {}} and seen == [(1, {'UP': [paid('2024-06-20', 1.0)]})]
    for asked in ({'year': '2025'}, {'form': 'MSFO'}, {'peer_ticker': 'UP'}):
        assert 'market_years' not in asyncio.run(service.screener(**asked))
    assert 'market_years' not in asyncio.run(service.own_row('UP')) and len(seen) == 1

    def broken(*_):
        raise RuntimeError('store')
    monkeypatch.setattr(market_years, 'of_all', broken)
    assert asyncio.run(service.screener())['rows'][0]['ticker'] == 'UP', 'today\'s table stands without them'
