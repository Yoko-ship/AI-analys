"""The catalogue's Quality tab and the company page settle one balance the same way.

Biokimyo's 2024 annual report (Openinfo 5494) repeats 2023's assets, 94 799 303
thousand, line for line, beside liabilities 26 207 266 and equity 111 178 602
(137 385 868). Every 2025 filing opens with 137 385 868. The company page takes
that opening (catalogue.snapshots._corroborate_annual_assets, the
ASSETS_FROM_NEXT_OPENING note); the catalogue hid the 2024 balance as not
adding up. Both now read the one rule: the catalogue asks the company page's
series which year-ends it settled.
"""
import pytest

from server.catalog import issuer_lines, issuer_model, issuer_service, issuer_view
from server.audit import statements

COLUMNS = ['2022', '2023', '2024', '2025', 'asof:2026-09-30']
# BIOK's real lines as the catalogue reads them (thousands of sum); the 2024
# totals are refuted by the statement layer, so they stand in `refuted`.
LINES = {
    'F1:130': [25_651_936, 24_860_365, 24_860_365, 66_267_494, 60_356_184],
    'F1:390': [53_647_652, 69_938_938, 69_938_938, 62_260_957, 107_161_298],
    'F1:011': [28_559_886, 30_973_652, 30_973_652, 37_979_326, 45_434_046],
    'F1:320': [3_275_236, 17_454_336, 17_454_336, 20_111_255, 21_153_363],
    'F1:400': [79_299_588, 94_799_303, None, 128_528_451, 167_517_482],
    'F1:480': [64_212_316, 93_730_989, None, 118_581_051, 130_595_895],
    'F1:770': [15_087_272, 1_068_314, None, 9_947_400, 36_921_587],
    'F1:780': [79_299_588, 94_799_303, None, 128_528_451, 167_517_482],
}
REFUTED = {'F1:400': [None, None, 94_799_303, None, None], 'F1:480': [None, None, 111_178_602, None, None],
           'F1:770': [None, None, 26_207_266, None, None], 'F1:780': [None, None, 137_385_868, None, None]}
REASONS = {'F1:400': [None, None, 'SOURCE_BALANCE_MISMATCH', None, None],
           'F1:480': [None, None, 'SOURCE_BALANCE_MISMATCH', None, None],
           'F1:770': [None, None, 'SOURCE_BALANCE_MISMATCH', None, None],
           'F1:780': [None, None, 'SOURCE_PASSIVE_TOTAL_MISMATCH', None, None]}
# What catalogue.snapshots.get_financials_series('BIOK', 'NSBU') returns for 2024.
SERIES = {'2023': {'total_assets': 94_799_303.0},
          '2024': {'total_assets': 137_385_868.0, 'total_equity': 111_178_602.0, 'total_liabilities': 26_207_266.0,
                   'assets_confirmed_by': {'filed': 94_799_303.0, 'periods': ['2025Q1', '2025Q3'], 'withheld': ['cash']}},
          '2025': {'total_assets': 128_528_451.0}}


def settle(monkeypatch, series=SERIES):
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: series)
    return issuer_lines.settled_assets('BIOK', 'industry', COLUMNS, LINES, REFUTED, REASONS)


def test_the_catalogue_asks_the_company_pages_series(monkeypatch):
    from catalogue import snapshots
    asked = []
    monkeypatch.setattr(snapshots, 'get_financials_series', lambda ticker, form: asked.append((ticker, form)) or {})
    assert issuer_lines._company_series('BIOK') == {} and asked == [('BIOK', 'NSBU')]


def test_biok_2024_takes_the_assets_of_the_next_opening(monkeypatch):
    lines, refuted, reasons, notes = settle(monkeypatch)
    at = COLUMNS.index('2024')
    assert lines['F1:400'][at] == 137_385_868
    # The filed equity, liabilities and passive total stand: they agree with the opening.
    assert (lines['F1:480'][at], lines['F1:770'][at], lines['F1:780'][at]) == (111_178_602, 26_207_266, 137_385_868)
    assert all(refuted[line][at] is None for line in REFUTED) and all(reasons[line][at] is None for line in REASONS)
    # The asset side that gave way is 2023's to the thousand: none of its lines is shown.
    assert all(lines[line][at] is None for line in ('F1:130', 'F1:390', 'F1:011', 'F1:320'))
    assert notes == [{'slot': '2024', 'filed': 94_799_303.0, 'assets': 137_385_868.0, 'periods': ['2025Q1', '2025Q3']}]
    # Nothing else moves.
    assert lines['F1:400'][COLUMNS.index('2023')] == 94_799_303 and LINES['F1:400'][at] is None


def test_a_year_the_company_page_leaves_as_filed_stays_as_filed(monkeypatch):
    lines, refuted, reasons, notes = settle(monkeypatch, {'2024': {'total_assets': 94_799_303.0}})
    assert (lines, refuted, reasons, notes) == (LINES, REFUTED, REASONS, [])


def test_the_quality_tab_says_where_the_balance_comes_from_and_does_not_hide_it(monkeypatch):
    lines, refuted, reasons, notes = settle(monkeypatch)
    co = issuer_model.issuer('BIOK', 'industry', COLUMNS, lines, refuted, reasons)
    co.settled = issuer_service.settled_on_grid(co, notes)
    view = issuer_view.statement_view(co)
    y = co.grid['index']['2024']
    assert not [c for c in view['dq'] if c['y'] == y and c['row'] == 'bal' and c['lvl'] == 'block']
    note = [c for c in view['dq'] if c['code'] == 'balance_from_next_opening']
    assert note == [{'lvl': 'info', 'row': 'bal', 'y': y, 'code': 'balance_from_next_opening', 'src': 'site',
                     'args': {'filed': 94_799.303, 'assets': 137_385.868, 'periods': ['2025Q1', '2025Q3']}}]
    assert view['bs']['periods'][y] and not [a for a in view['audit'] if a['rule'] == 'FIN-01' and a['y'] == y]


def test_the_audit_judges_the_settled_balance_too(monkeypatch):
    """FIN-01 reads the same lines (server.audit.statements._issuer), so the
    auditor no longer calls BIOK 2024's balance broken."""
    tables = {view: {'template': 'industry', 'columns': [{'key': k} for k in COLUMNS],
                     'rows': [{'id': line, 'cells': {k: ({'value': r, 'quality': 'blocked'} if v is None and r is not None
                                                         else {'value': v}) for k, v, r in zip(COLUMNS, values, REFUTED.get(line, [None] * 5))}}
                              for line, values in LINES.items()]} for view in ('template', 'full')}
    monkeypatch.setattr(statements.peer_pack, 'load_columns', lambda ticker, view, **kw: tables[view])
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: SERIES)
    found = statements._issuer('BIOK')
    year = next(p for p in found['periods'] if p['period'] == '2024A')
    assert (year['assets'], year['liabilities'], year['equity']) == pytest.approx((137_385.868, 26_207.266, 111_178.602))
    assert year['refuted'] == []
    monkeypatch.setattr(issuer_lines, '_company_series', lambda ticker: {})
    year = next(p for p in statements._issuer('BIOK')['periods'] if p['period'] == '2024A')
    assert year['assets'] == pytest.approx(94_799.303) and year['refuted'] == ['400', '770', '480']
