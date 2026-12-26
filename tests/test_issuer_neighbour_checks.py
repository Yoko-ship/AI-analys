"""The page's checks against the hidden totals and the reports next door (ТЗ §6, defects 1–4, 6, 8)."""
from server.catalog import filing_checks as F
from server.catalog import issuer_model as m
from server.catalog.issuer_view import joined_checks
from tests.test_filed_lines import cbsk, cell

YEARS = ['2020', '2021', '2022', '2023']


def industry(assets, held=None, **lines):
    n = len(assets)
    rows = {'F1:400': assets, 'F1:480': [a and a * .8 for a in assets], 'F1:770': [a and a * .2 for a in assets], 'F2:010': [1000.] * n, **lines}
    return m.issuer('X', 'industry', YEARS[:n], rows, held or {}, {})


def codes(checks, *wanted):
    return [(c['code'], c['y']) for c in checks if c['code'] in wanted]


def test_a_hidden_total_a_hundred_times_off_is_a_jump_and_the_return_is_not():
    co = industry([96e6, None, 150e6, 156e6], {'F1:400': [None, 13860e6, None, None], 'F1:770': [None, 38e6, None, None], 'F1:480': [None, 9978e6, None, None]})
    found = m.dq_checks(co)
    assert codes(found, 'assets_jump') == [('assets_jump', 1)]
    assert set(m.bad_periods(co, found)) == {1}


def test_a_company_that_grew_ninefold_and_stayed_is_flagged_once():
    assert codes(m.dq_checks(industry([10e6, 90e6, 95e6, 99e6])), 'assets_jump') == [('assets_jump', 1)]


def test_profit_before_tax_of_nought_under_a_net_profit():
    assert codes(m.dq_checks(industry([10e6] * 4, **{'F2:240': [500., 0., 500., None], 'F2:270': [400., 300., -10., 100.]})), 'pretax_below_net') == [('pretax_below_net', 1)]


def bank(term):
    n = len(term)
    total = 1000e6
    return m.issuer('B', 'bank', YEARS[:n], {
        'BANK_BS:14': [total] * n, 'BANK_BS:25': [800e6] * n, 'BANK_BS:30': [200e6] * n, 'BANK_BS:15': [100e6] * n, 'BANK_BS:16': [0.] * n,
        'BANK_BS:17': term, 'DERIVED:customer_funds': [100e6 + (t or 0) for t in term]}, {}, {})


def test_a_nought_of_term_deposits_beside_filled_reports_is_no_data():
    shares = [h['tdsh'] for h in m.bank_history(bank([300e6, 0., 310e6, 320e6]))]
    assert shares[1] is None and shares[0] == 75.0
    assert codes(m.dq_checks(bank([300e6, 0., 310e6, 320e6])), 'line_zero_gap') == [('line_zero_gap', 1)]
    assert [h['tdsh'] for h in m.bank_history(bank([0., 0., 0., 0.]))] == [0.] * 4     # a bank that takes none


def test_the_page_says_what_the_next_years_reports_say():
    found = F.neighbour_entries(m.build_grid(YEARS), cbsk())
    assert [(c['code'], c['lvl'], c['y']) for c in found] == [('close_shifted', 'block', 1)]
    args = found[0]['args']
    assert (args['factor'], args['reports'], args['count']) == (100, 4, 7) and args['agreed'] == 138606.123


def test_a_rounding_is_not_an_error_of_the_issuer():
    assert F._rounding({'filed': 1000.4, 'computed': 1000.0})
    assert not F._rounding({'filed': 1002.0, 'computed': 1000.0})
    assert not F._rounding({'filed': 0.0, 'computed': 1000.0})
    assert not F._rounding({'line': '14'})


def balance(end, now, before):
    return {'period_end': end, 'rows': [{'source_form': 'BANK_BS', 'source_code': str(n), 'current': cell(now), 'previous': cell(before)} for n in range(14)]}


def test_a_report_without_figures_is_not_a_missing_report():
    grid = m.build_grid(YEARS)
    assert [(c['code'], c['y']) for c in F.neighbour_entries(grid, [balance('2023-12-31', 0, 0)])] == [('report_unreadable', 3)]
    assert F.neighbour_entries(grid, [balance('2023-12-31', 0, 55)]) == []   # the balance stands in the left column
    page = [{'code': 'no_report', 'row': 'have', 'y': 3}, {'code': 'no_report', 'row': 'have', 'y': 2}]
    assert [(c['code'], c['y']) for c in joined_checks(page, [{'code': 'report_unreadable', 'row': 'have', 'y': 3}])] == [('no_report', 2), ('report_unreadable', 3)]
