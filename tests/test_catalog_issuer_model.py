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
    assert h[5]['ebitda'] == pytest.approx(12615.413 + 88871.507 - 83075.726, abs=0.5)
    assert h[6]['roe'] == pytest.approx(6317.281 * 4 / 3 / ((94790.492 + 88552.998) / 2) * 100, rel=1e-6)
    assert h[6]['rg'] is None and h[6]['ebitda'] is None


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
