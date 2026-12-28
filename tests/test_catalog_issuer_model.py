"""The server's issuer indicators (ТЗ «каталог эмитентов — общее»).

`catalog_issuers_model.json` is what the page's client model returned on the
same real filings before the calculation moved to the server: the port must
match it number for number, period for period.
"""
import json
import math
from pathlib import Path

import pytest

from server.catalog import issuer_model as m

FIXTURES = Path(__file__).parent / 'fixtures'
FIXTURE = json.loads((FIXTURES / 'catalog_issuers.json').read_text(encoding='utf-8'))
EXPECTED = json.loads((FIXTURES / 'catalog_issuers_model.json').read_text(encoding='utf-8'))
# The client model was recorded for the issuers it drew; the insurer came after it.
TICKERS = [t for t in FIXTURE if t in EXPECTED]


def load(ticker):
    f = FIXTURE[ticker]
    return m.issuer(ticker, f['kind'], f['columns'], f['lines'])


def same(actual, expected, where):
    if isinstance(expected, dict):
        assert actual is not None, where
        assert set(actual) >= set(expected), where
        for key, value in expected.items():
            same(actual[key], value, f'{where}.{key}')
    elif isinstance(expected, float) or isinstance(actual, float):
        assert actual is not None and expected is not None, f'{where}: {actual} vs {expected}'
        assert math.isclose(actual, expected, rel_tol=1e-9, abs_tol=1e-9), f'{where}: {actual} vs {expected}'
    else:
        assert actual == expected, f'{where}: {actual!r} vs {expected!r}'


@pytest.mark.parametrize('ticker', TICKERS)
def test_indicators_match_the_page_model_on_real_filings(ticker):
    co, want = load(ticker), EXPECTED[ticker]
    for key in ('keys', 'ytd', 'months', 'ytdDate'):
        assert co.grid[key] == want['grid'][key]
    for i, row in enumerate(want['history']):
        same(m.history(co)[i], row, f'{ticker}[{co.grid["keys"][i]}]')
    assert m.avail_years(co) == want['avail']
    assert m.auto_year(co) == want['auto']
    assert [m.bad_bal(co, i) for i in range(co.grid['n'])] == want['badBal']
    if co.kind == 'bank':
        assert [m.bank_pl_ok(co, i) for i in range(co.grid['n'])] == want['plOk']
        for i, row in enumerate(want['checked']):
            same(m.bank_checked(co)[i], row, f'{ticker} checked[{i}]')
    assert [{k: c[k] for k in ('lvl', 'row', 'y')} for c in m.dq_checks(co)] == want['dq']


def test_abkz_2025_equals_the_prototype_and_nine_months_are_annualised():
    h = m.history(load('ABKZ'))
    assert round(h[5]['roe'], 2) == 10.24 and round(h[5]['de'], 2) == 0.38
    assert (h[5]['gp'], h[5]['op']) == (28355.21, 12615.413)
    assert h[5]['ebitda'] == pytest.approx(12615.413 + 88871.507 - 83075.726, abs=0.5)
    assert h[6]['roe'] == pytest.approx(6317.281 * 4 / 3 / ((94790.492 + 88552.998) / 2) * 100, rel=1e-6)
    assert h[6]['rg'] is None and h[6]['ebitda'] is None


def test_the_record_gives_the_unfinished_year_its_revenue_growth_and_nothing_else():
    co, bare = load('ABKZ'), load('ABKZ')
    co.twelve = {'end': '2026-09-30', 'metrics': {}, 'growth': {'value': 16.12, 'end': '2026-09-30', 'base_end': '2025-09-30', 'reason': None}}
    assert m.history(co)[6] == {**m.history(bare)[6], 'rg': 16.12} and m.history(co)[:6] == m.history(bare)[:6]
    co = load('ABKZ')
    co.twelve = {'end': '2026-06-30', 'metrics': {}, 'growth': {'value': 16.12}}
    assert m.history(co)[6]['rg'] is None, 'a record of another report is not laid over this one'


@pytest.mark.parametrize('opening,grown', [({'year': 2019, 'v': 90_850_679.5, 'reason': None}, 100.0), ({'year': 2019, 'v': 0, 'reason': None}, None),
                                           ({'year': 2019, 'v': None, 'reason': 'SOURCE_GROSS_PROFIT_MISMATCH'}, None), (None, None)])
def test_the_first_year_of_the_page_grows_from_the_year_before_it(opening, grown):
    f = FIXTURE['ABKZ']
    co, bare = m.issuer('ABKZ', f['kind'], f['columns'], f['lines'], opening=opening), load('ABKZ')
    assert co.grid['keys'][0] == '2020' and co.d == bare.d, 'the page has no column of 2019'
    assert m.history(co)[0]['rg'] == (None if grown is None else pytest.approx(grown))
    assert [{**row, 'rg': None} for row in m.history(co)] == [{**row, 'rg': None} for row in m.history(bare)]
    assert m.dq_checks(co) == m.dq_checks(bare)


def test_a_units_slip_is_flagged_with_its_amounts_for_the_page_to_word():
    checks = [c for c in m.dq_checks(load('CBSK')) if c['y'] == 1]
    gap = next(c for c in checks if c['code'] == 'balance_gap')
    assert gap['lvl'] == 'block' and gap['args']['pct'] > 3
    assert any(c['code'] == 'assets_jump' and c['args']['times'] > 8 for c in checks)


@pytest.mark.parametrize('ticker, assets', [('HMKB', 'BANK_BS:14'), ('ABKZ', 'F1:400')])
def test_zero_total_assets_beside_filed_liabilities_is_a_balance_gap_not_a_crash(ticker, assets):
    """A bank in the local catalogue filed total assets of 0 beside its liabilities
    and equity: the registry of every issuer failed with ZeroDivisionError and
    the comparison tabs answered 500. The gap has no percentage: it is blocked
    and the answer stays valid JSON (no Infinity or NaN)."""
    from server.catalog import issuer_view as v
    f = json.loads(json.dumps(FIXTURE[ticker]))
    f['lines'][assets][5] = 0
    co = m.issuer(ticker, f['kind'], f['columns'], f['lines'])
    gap = next(c for c in m.dq_checks(co) if c['y'] == 5 and c['row'] == 'bal')
    assert gap['lvl'] == 'block' and gap['args']['pct'] is None
    json.dumps(v.statement_view(co), allow_nan=False)
    assert m.dq_summary(co)['block'] >= 1


def test_a_missing_year_is_empty_never_zero_and_ttm_is_not_a_period():
    co = load('AGMKP')
    assert co.g('F2010', 4) is None
    assert m.slot_key('ttm:2026-09-30') is None
    assert m.slot_key('2026-09-30') == 'asof:2026-09-30'
    assert m.build_grid(['2025', '2026', '2026-09-30'])['ytd'] == -1


def test_a_bank_year_with_a_filed_but_unusable_pnl_stays_choosable():
    """SQBN filed its 2024 P&L in single sums against trillions around it. The
    year stays on the «Год» bar (its report exists), and each tab falls back
    to the nearest usable year with the yellow line, as in the prototype."""
    co = load('SQBN')
    y2024 = co.grid['keys'].index('2024')
    assert not m.bank_pl_ok(co, y2024)
    assert y2024 in m.avail_years(co)


# ------------------------------------------------------------ net loans
def _bank(**lines):
    """HMKB's 2025 balance with some loan lines replaced."""
    co = load('HMKB')
    j = co.grid['keys'].index('2025')
    a = co.g('A', j) / 100000  # the tests' numbers are in units of 1/100 000 of total assets
    for code, value in lines.items():
        co.d.setdefault(code, [None] * co.grid['n'])[j] = None if value is None else value * a
    co._ok = None
    return co, j


def test_net_loans_come_from_their_parts_when_line_7g_is_empty():
    # AGBA 9 мес. 2026, INFB, GRBK 2025: 7г is filed as 0 although 7а and 7в are there.
    co, j = _bank(NL=0, L7A=30000, L7B=500, RES=1200)
    assert m.bank_checked(co)[j]['NL'] == pytest.approx(co.g('L7A', j) + co.g('L7B', j) - co.g('RES', j))
    assert m.bank_checked(co)[j]['RES'] == pytest.approx(co.g('RES', j))


def test_a_reserve_filed_with_a_minus_sign_is_still_taken_off():
    # ORFI 9 мес. 2026, GRBK 9 мес. 2026: 7в = −204 167 and 7г = 7а − 204 167.
    co, j = _bank(NL=0, L7A=30000, L7B=0, RES=-1200)
    assert m.bank_checked(co)[j]['NL'] == pytest.approx(co.g('L7A', j) + co.g('RES', j))
    assert m.bank_checked(co)[j]['RES'] == pytest.approx(-co.g('RES', j))


def test_line_7g_that_skipped_the_reserve_gives_way_to_the_sum_line_7_confirms():
    # AGBA 2024: 7г = 7а = 59 436 048 while line 7 = 7а − 7в = 58 445 900.
    co, j = _bank(NL=30000, L7A=30000, L7B=0, RES=1200, L7=28800)
    assert m.bank_checked(co)[j]['NL'] == pytest.approx(co.g('L7', j))


def test_a_filed_7g_that_agrees_with_its_parts_is_kept():
    co = load('HMKB')
    j = co.grid['keys'].index('2025')
    filed = co.g('NL', j)
    assert filed and m.bank_checked(co)[j]['NL'] == pytest.approx(filed)


def test_line_7_alone_is_not_taken_as_net_loans():
    # Line 7 is gross at some banks (TRSB 9 мес. 2026) and net at others (AGBA): alone it decides nothing.
    co, j = _bank(NL=0, L7A=None, L7B=None, RES=1200, L7=30000)
    assert m.bank_checked(co)[j]['NL'] is None


def test_a_small_loan_book_its_parts_confirm_is_kept():
    # OCBK 2025: loans are 4% of assets, 7г = 7а − 7в exactly.
    co, j = _bank(NL=3990, L7A=4000, L7B=0, RES=10, L7=4000)
    assert m.bank_checked(co)[j]['NL'] == pytest.approx(co.g('NL', j))


def test_a_stray_7g_gives_way_to_its_parts():
    # BRBN 2025: 7г = 74 949 against 7а − 7в = 24 228 071.
    co, j = _bank(NL=200, L7A=60000, L7B=0, RES=800)
    assert m.bank_checked(co)[j]['NL'] == pytest.approx(co.g('L7A', j) - co.g('RES', j))


def test_a_small_7g_nothing_confirms_is_not_taken():
    co, j = _bank(NL=3990, L7A=None, L7B=None, RES=None)
    assert m.bank_checked(co)[j]['NL'] is None


# ------------------------------------------------- the data check (problem report 20.12.2026, §4)
BANK_TOTALS = ('BANK_BS:14', 'BANK_BS:25', 'BANK_BS:30')


def bank(columns, **lines):
    """A bank of the given lines, amounts in millions as the report quotes them
    (the statement store holds thousands)."""
    return m.issuer('X', 'bank', columns, {k: [None if v is None else v * 1000 for v in vs] for k, vs in lines.items()})


def balance_checks(co, i):
    return [(c['lvl'], c['code']) for c in m.dq_checks(co) if c['y'] == i and c['row'] == 'bal']


@pytest.mark.parametrize('assets, liabilities, equity, want', [
    # OCBK, 9 months 2026: 1.03 trillion (7% of assets) apart — an error, not a «!».
    (14_620_711, 12_000_000, 1_589_285, [('block', 'bank_balance_gap')]),
    # TNBN, 9 months 2026: 266 bn (2.9%) apart, its equity line filed as 0.
    (9_165_004, 8_899_076, 0, [('block', 'bank_balance_gap')]),
    # Just over 1% is an error; between 0.5% and 1% a warning stays a warning.
    (1_000_000, 900_000, 89_000, [('block', 'bank_balance_gap')]),
    (1_000_000, 900_000, 93_000, [('warn', 'balance_drift')]),
    # DRBK 2023: 484 m of 6.1 trillion is rounding, nothing to show.
    (6_130_029, 5_000_000, 1_130_513, []),
])
def test_a_bank_balance_more_than_one_percent_apart_is_an_error(assets, liabilities, equity, want):
    co = bank(['2025', '2026-09-30'], **{'BANK_BS:14': [assets, assets], 'BANK_BS:25': [liabilities, liabilities],
                                        'BANK_BS:30': [equity, equity]})
    i = co.grid['index']['asof:2026-09-30']
    assert balance_checks(co, i) == want


def test_an_enterprise_balance_more_than_one_percent_apart_is_an_error_and_leaves_the_ratios():
    """BNGP 2018: 107.89 bn of assets against 109.86 bn of liabilities and equity
    (1.8%) passed the former 3% bound. It is an error now, and like every year
    whose balance is an error it is kept out of the ratios."""
    lines = {'F1:400': [107_890_000, 107_890_000], 'F1:770': [23_440_000, 23_440_000], 'F1:480': [86_420_000, 84_450_000]}
    co = m.issuer('X', 'industry', ['2024', '2025'], lines)
    y2024, y2025 = co.grid['index']['2024'], co.grid['index']['2025']
    assert balance_checks(co, y2024) == [('block', 'balance_gap')]
    assert m.bad_bal(co, y2024) and not m.bad_bal(co, y2025)
    assert balance_checks(co, y2025) == []


def zero_runs(co):
    return [(co.grid['keys'][c['y']], c['args']['line']) for c in m.dq_checks(co) if c['code'] == 'line_zero_gap']


def test_a_zero_between_filled_years_is_flagged_on_every_zero_year():
    """TRSB's securities (line 4а) were 0 in 2022 and 2023 between 1 160 bn in
    2021 and 1 610 bn in 2024 — the amount sat in another line."""
    years = ['2021', '2022', '2023', '2024']
    co = bank(years, **{'BANK_BS:14': [9_000_000, 9_500_000, 10_000_000, 10_867_595], 'BANK_BS:4а': [1_159_794, 0, 0, 1_610_148],
                        # A line outside the checked ones may start or end at nought (REPO).
                        'BANK_BS:6': [0, 0, 0, 6_417_110],
                        # Under 1% of the assets on a side, a zero is unremarkable.
                        'BANK_BS:1': [50_000, 0, 60_000, 70_000]})
    assert zero_runs(co) == [('2022', 'TS'), ('2023', 'TS')]
    gap = next(c for c in m.dq_checks(co) if c['code'] == 'line_zero_gap')
    assert gap['lvl'] == 'warn' and gap['args']['before'] == pytest.approx(1_159_794) and gap['args']['after'] == pytest.approx(1_610_148)


def test_a_zero_at_either_end_of_the_series_counts_when_the_other_side_is_filled():
    """In the catalogue's years TRSB's and UNVB's securities open the series at 0
    (2022–2023), and INFB's loans close it at 0 from 2024 after 6.4 trillion
    (67% of assets). A year with no report in between is skipped, not a zero."""
    co = bank(['2021', '2022', '2023', '2024', '2025'], **{
        'BANK_BS:14': [None, 8_231_824, 9_449_984, 10_867_595, 14_332_294],
        'BANK_BS:4а': [None, 0, 0, 1_610_148, 2_517_085],
        'BANK_BS:7г': [None, 6_418_511, 7_000_000, 0, 0],
        # Interbank placements at nought beside 0.5% of the assets: a business without them.
        'BANK_BS:3': [None, 0, 41_000, 50_000, 60_000]})
    # Net loans are judged as the card shows them: an unreadable balance leaves them unknown, not 0.
    assert zero_runs(co) == [('2022', 'TS'), ('2023', 'TS')]
    after = next(c for c in m.dq_checks(co) if c['code'] == 'line_zero_gap')
    assert after['args']['before'] is None and after['args']['after'] == pytest.approx(1_610_148)


def test_a_line_never_filled_is_not_a_zero_gap():
    co = bank(['2024', '2025'], **{'BANK_BS:14': [1_000_000, 1_100_000], 'BANK_BS:4а': [0, 0]})
    assert zero_runs(co) == []


def test_a_filed_period_missing_from_the_balance_tab_is_flagged():
    """SQBN 2024 and its nine months of 2026: the income statement was read, the
    bank balance was not, so the period vanished from «Баланс» while the check
    showed «Баланс сходится ✓»."""
    from server.catalog import issuer_view as v
    co = bank(['2024', '2025', '2026-09-30'], **{
        'BANK_BS:14': [None, 102_438_660, None], 'BANK_BS:25': [None, 90_563_494, None], 'BANK_BS:30': [None, 11_875_166, None],
        'BANK_PL:1л': [10, 10_798_148, 8_093_862], 'BANK_PL:11': [13, 1_880_069, 1_207_043]})
    keys = co.grid['keys']
    shown = {k for k, p in zip(keys, v.balance_view(co)['periods']) if p is not None}
    assert shown == {'2025'}
    flagged = {keys[c['y']]: (c['lvl'], c['code']) for c in m.dq_checks(co) if c['row'] == 'bal'}
    # Years with no report at all stay «нет отчёта», not «не показан».
    assert flagged == {'2024': ('warn', 'balance_not_shown'), 'asof:2026-09-30': ('warn', 'balance_not_shown')}


def test_a_bank_balance_off_by_more_than_the_error_bound_is_not_used():
    # TNBN 9 мес. 2026: 2.9% apart is an error on the quality tab, so ratios must not stand on it.
    co, j = _bank()
    a = co.g('A', j)
    co.d['L'][j] = a - co.g('E', j) - 0.029 * a
    co._ok = None
    assert m.bank_checked(co)[j]['bal'] is False


def test_net_loans_the_card_fills_from_their_parts_are_not_a_zero_gap():
    # INFB 2024–2026: 7г filed as 0, 7а − 7в = 7.9 / 9.4 / 12.8 trillion shown on «Баланс».
    co, j = _bank(NL=0, L7A=60000, L7B=0, RES=800)
    assert not [c for c in m.dq_checks(co) if c['code'] == 'line_zero_gap' and c['args']['line'] == 'NL']


def test_net_investments_filed_while_the_gross_line_is_nought_are_not_a_zero_gap():
    # HMKB 2020–2021: 5а = 0, 5в = 42.7 / 50.8 bn.
    co = load('HMKB')
    assert not [c for c in m.dq_checks(co) if c['code'] == 'line_zero_gap' and c['args']['line'] == 'INVG']


def test_securities_and_investments_fall_back_to_the_lines_a_bank_filed():
    # BRBN, OCBK 2024, GRBK 2025 leave 4 and 4г blank and file 4а; AGBA and SQBN leave 5в blank.
    co, j = _bank(TSN=None, S4=None, TS=2000, INV=None, INVG=1554, INVR=-3)
    assert m.bank_securities(co, j) == pytest.approx(co.g('TS', j))
    assert m.bank_investments(co, j) == pytest.approx(co.g('INVG', j) - abs(co.g('INVR', j)))
    co, j = _bank(TSN=900, S4=950, TS=1000, INV=700, INVG=800)
    assert m.bank_securities(co, j) == pytest.approx(co.g('TSN', j))
    assert m.bank_investments(co, j) == pytest.approx(co.g('INV', j))


def refuted_bank(live, refuted, profit=None):
    """A bank whose 2025 balance stands and whose nine-month totals the statement
    layer refuted (quality `blocked`): absent from the lines, held as filed."""
    cols = ['2025', '2026-09-30']
    lines = {'BANK_BS:14': [12_201_759_000, live[0]], 'BANK_BS:25': [11_180_788_000, live[1]],
             'BANK_BS:30': [1_020_971_000, live[2]], 'BANK_PL:11': [200_000_000, profit]}
    return m.issuer('X', 'bank', cols, lines, {k: [None, v] for k, v in zip(('BANK_BS:14', 'BANK_BS:25', 'BANK_BS:30'), refuted)})


def test_refuted_totals_are_named_with_their_filed_amounts_not_called_unread():
    """OCBK, nine months of 2026 (review of §4.1): the three totals were refuted
    (14 620 711 against 13 322 925 + 266 360, line 30 being the period's net
    income). The table said «баланс не прочитан» while the auditor said
    «не сходится на 7,1%»: both now read the filed amounts by the same rule."""
    co = refuted_bank((None, None, None), (14_620_710_893, 13_322_924_733, 266_359_743), profit=266_359_743)
    i = co.grid['index']['asof:2026-09-30']
    found = [c for c in m.dq_checks(co) if c['y'] == i and c['row'] == 'bal']
    assert [(c['lvl'], c['code']) for c in found] == [('block', 'balance_refuted')]
    a = found[0]['args']
    assert a['pct'] == pytest.approx(7.05, abs=0.01) and a['equity_is_profit'] and a['refuted'] == ['14', '25', '30']
    assert a['assets'] == pytest.approx(14_620_710.893) and a['sides'] == pytest.approx(13_589_284.476)
    # The period stays off the tabs; 2025 stands.
    assert not m.bank_checked(co)[i]['bal'] and m.bank_checked(co)[co.grid['index']['2025']]['bal']


@pytest.mark.parametrize('refuted, pct', [
    ((0, 0, 546_908_188), None),                                   # GRBK 2024: assets filed as 0
    ((1_000_000_000, 900_000_000, 98_000_000), 0.2),               # refuted on other grounds, closes within 1%
])
def test_a_refuted_balance_is_an_error_whatever_its_gap(refuted, pct):
    co = refuted_bank((None, None, None), refuted)
    found = [c for c in m.dq_checks(co) if c['y'] == co.grid['index']['asof:2026-09-30'] and c['row'] == 'bal']
    assert [(c['lvl'], c['code']) for c in found] == [('block', 'balance_refuted')]
    assert found[0]['args']['pct'] == (None if pct is None else pytest.approx(pct, abs=0.01))
    assert not found[0]['args']['equity_is_profit']


def test_only_the_refuted_total_is_named_when_the_others_stand():
    co = refuted_bank((14_620_710_893, 13_322_924_733, None), (None, None, 266_359_743))
    found = [c for c in m.dq_checks(co) if c['y'] == co.grid['index']['asof:2026-09-30'] and c['row'] == 'bal']
    assert [(c['code'], c['args']['refuted']) for c in found] == [('balance_refuted', ['30'])]


def test_a_refuted_asset_total_names_its_reason_and_the_period_keeps_its_report():
    """UZAL 2025: line 400 filed equal to the current assets (390), section I
    left out; the statement layer refuted it. The table said «нет отчёта» for
    the year beside an error for it; now it is one error, with the reason."""
    cols = ['2024', '2025']
    lines = {'F1:400': [7_000_000_000, None], 'F1:480': [3_000_000_000, 3_200_000_000], 'F1:770': [4_000_000_000, 4_300_000_000]}
    co = m.issuer('X', 'industry', cols, lines, {'F1:400': [None, 7_500_582_824]},
                  {'F1:400': [None, 'SOURCE_ASSET_SUBTOTAL_MISMATCH']})
    y = co.grid['index']['2025']
    found = [(c['row'], c['code']) for c in m.dq_checks(co) if c['y'] == y]
    assert found == [('bal', 'balance_refuted')]
    args = next(c['args'] for c in m.dq_checks(co) if c['y'] == y)
    assert args['refuted'] == ['400'] and args['reasons'] == {'400': 'SOURCE_ASSET_SUBTOTAL_MISMATCH'}
    assert args['pct'] == pytest.approx(0.0, abs=0.01)


# ------------------------------------------------- non-interest income as filed, the currency result beside it
# Banks file currency dealing gross: the gains in line 4б, the losses in 5б
# (problem report 20.12.2026 §5). HMKB 2024 on Openinfo (report 360):
# 4б 6 155 438 451 and 5б 5 496 941 603 thousand sum, 4е 7 587 296 069,
# 5е 5 826 948 504.
HMKB_2024_FX = (6_155_438.451, 5_496_941.603)


def fx_bank(fx_income, fx_loss, ticker='HMKB', key='2024', ni=None, ne=None):
    """The fixture bank with lines 4б and 5б (millions) filed for one year."""
    co = load(ticker)
    j = co.grid['keys'].index(key)
    for code, value in (('FXI', fx_income), ('FXE', fx_loss), ('NI', ni), ('NE', ne)):
        if value is not None or code in ('FXI', 'FXE'):
            co.d.setdefault(code, [None] * co.grid['n'])[j] = value
    co._ok = co._hist = None
    return co, j


def test_the_currency_result_stands_beside_the_filed_non_interest_lines():
    co, j = fx_bank(*HMKB_2024_FX)
    row = m.bank_checked(co)[j]
    assert row['FX'] == pytest.approx(6_155_438.451 - 5_496_941.603)
    assert row['NI'] == pytest.approx(7_587_296.069)
    assert row['NE'] == pytest.approx(5_826_948.504)


def test_a_net_currency_loss_leaves_the_filed_lines_too():
    """GRBK 2024 lost on currency: 4б 118 402 m against 5б 140 727 m."""
    co, j = fx_bank(118_402.0, 140_727.0, ni=273_326.0, ne=165_317.0)
    row = m.bank_checked(co)[j]
    assert row['FX'] == pytest.approx(-22_325.0)
    assert (row['NI'], row['NE']) == (273_326.0, 165_317.0)


def test_without_both_currency_lines_non_interest_income_stays_as_filed():
    co = load('HMKB')
    j = co.grid['keys'].index('2024')
    row = m.bank_checked(co)[j]
    assert (row['NI'], row['NE'], row['FX']) == (co.g('NI', j), co.g('NE', j), None)
    co, j = fx_bank(6_155_438.451, None)
    assert m.bank_checked(co)[j]['NI'] == co.g('NI', j)


def test_currency_lines_above_their_totals_give_no_result():
    # A 4б above 4е is not part of it: the lines do not belong together.
    co, j = fx_bank(9_000_000.0, 5_496_941.603)
    row = m.bank_checked(co)[j]
    assert (row['NI'], row['NE'], row['FX']) == (co.g('NI', j), co.g('NE', j), None)


def test_the_non_interest_share_and_cost_income_do_not_move_with_the_presentation():
    before = m.history(load('HMKB'))
    co, j = fx_bank(*HMKB_2024_FX)
    after = m.history(co)
    for key in ('nis', 'cir', 'nim', 'roe'):
        assert after[j][key] == pytest.approx(before[j][key]), key


# ------------------------------------------- form 2 lines that do not add up
def pl_checks(refuted=None, reason=None, **lines):
    """The «Арифметика ОПУ» checks of one filed year, amounts in thousands."""
    named = {f'F2:{code[1:]}': [x] for code, x in lines.items()}
    held = {f'F2:{code[1:]}': [x] for code, x in (refuted or {}).items()}
    co = m.issuer('X', 'industry', ['2025'], {'F1:400': [9_000_000], 'F1:480': [5_000_000], 'F1:770': [4_000_000], **named},
                  held, {line: [reason] for line in held})
    return [(c['lvl'], c['code'], c['args']) for c in m.dq_checks(co) if c['row'] == 'pl' and c['y'] == co.grid['index']['2025']]


def test_a_profit_the_statement_layer_refuted_is_named_whatever_its_share_of_revenue():
    """QZSM, nine months of 2026: 6 403 562 less no tax is not 4 691 715, a gap
    of 0.25% of revenue. The refuted lines left the check nothing to compare."""
    found = pl_checks({'l240': 6_403_562, 'l250': 0, 'l260': 0, 'l270': 4_691_715}, 'SOURCE_NET_PROFIT_MISMATCH', l010=682_158_199)
    assert found == [('warn', 'net_profit', {'computed': pytest.approx(6403.562), 'filed': pytest.approx(4691.715), 'other': 0})]


def test_a_gross_profit_the_statement_layer_refuted_is_named_once():
    """UZMK, nine months of 2026."""
    found = pl_checks({'l010': 5_430_335_106, 'l020': -3_847_324_463, 'l030': 942_389_976}, 'SOURCE_GROSS_PROFIT_MISMATCH')
    assert found == [('warn', 'gross_profit', {'computed': pytest.approx(1583010.643), 'filed': pytest.approx(942389.976)})]


def test_an_operating_profit_the_statement_layer_refuted_is_named():
    found = pl_checks({'l030': 1_000_000, 'l040': -300_000, 'l090': 50_000, 'l100': 900_000}, 'SOURCE_OPERATING_PROFIT_MISMATCH',
                      l010=3_000_000, l020=-2_000_000)
    assert found == [('warn', 'operating_profit', {'computed': pytest.approx(750.0), 'filed': pytest.approx(900.0)})]


def test_lines_that_add_up_or_differ_by_rounding_raise_nothing():
    sound = dict(l010=3_000_000, l020=-2_000_000, l030=1_000_000, l240=500_000, l250=-60_000, l270=440_000)
    assert pl_checks(**sound) == []
    assert pl_checks(**{**sound, 'l030': 1_000_001, 'l270': 439_999}) == []
    # Line 260 is part of the equation: a payment from the profit is not a mistake.
    assert pl_checks(**{**sound, 'l260': -40_000, 'l270': 400_000}) == []
    # A line that is not filed is not a nought to name.
    [(_, code, args)] = pl_checks(**{**sound, 'l270': 300_000})
    assert code == 'net_profit' and args['other'] is None


def test_a_line_refused_for_another_reason_is_not_an_arithmetic_error():
    assert pl_checks({'l270': 4_691_715, 'l240': 6_403_562, 'l250': 0}, 'CONFLICTING_SOURCE_VALUES', l010=682_158_199) == []


def test_a_year_with_only_refuted_revenue_is_not_called_unreported():
    co = m.issuer('X', 'industry', ['2024', '2025'], {'F1:400': [1_000, None]}, {'F2:010': [None, 27_742_719]}, {'F2:010': [None, 'SOURCE_GROSS_PROFIT_MISMATCH']})
    assert not [c for c in m.dq_checks(co) if c['y'] == co.grid['index']['2025'] and c['code'] == 'no_annual_report']
