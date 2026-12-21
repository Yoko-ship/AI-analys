"""What the Quality tab counts, and the registry reads the same.

The tab's «Аудитор сайта» counts only what it can place in a column of its
table: a balance the table marks ✕ (FIN-01) and the statement rules run on the
page's own lines (audit.checks.STATEMENT_RULES). The stored run's other
findings — a missing source link (SRC-03), a sector two registers disagree on
(MKT-11), a daily change (XSC-02) — read data the table does not show and name
no period of it (GRBK: «У показателей за 6 мес. 2022 (выручка, валовая
прибыль…) нет ссылки на исходный отчёт», counted as a third error beside two
✕). The registry row of an issuer is read off the same view.
"""
import json
from datetime import date
from pathlib import Path

from server.catalog import issuer_compare, issuer_forms, issuer_model, issuer_view

TODAY = date(2026, 12, 21)
ISSUERS = json.loads((Path(__file__).parent / 'fixtures' / 'catalog_issuers.json').read_text('utf-8'))


def issuer(ticker):
    f = ISSUERS[ticker]
    return issuer_model.issuer(ticker, issuer_forms.drawn_kind(f['kind']), f['columns'], issuer_forms.as_drawn(f['kind'], f['lines']))


def test_a_balance_the_table_marks_is_a_counted_error_of_its_period():
    """CBSK's real 2021 balance does not add up (27.7%): the table marks it ✕
    and the summary counts it, in that column."""
    co = issuer('CBSK')
    dq = issuer_model.dq_checks(co)
    marked = sorted({c['y'] for c in dq if c['row'] == 'bal' and c['lvl'] == 'block'})
    found = issuer_view.audit_findings(co, dq, TODAY)
    assert [(a['rule'], a['lvl'], a['y']) for a in found if a['lvl'] == 'block'] == [('FIN-01', 'block', y) for y in marked]
    assert marked == [co.grid['index']['2021']]
    assert all(0 <= a['y'] < co.grid['n'] for a in found)


def test_a_drift_or_a_note_in_the_balance_row_is_not_an_error():
    co = issuer('CBSK')
    y = co.grid['index']['2022']
    dq = [{'lvl': 'warn', 'row': 'bal', 'y': y, 'code': 'balance_drift', 'args': {}},
          {'lvl': 'info', 'row': 'bal', 'y': y, 'code': 'balance_from_next_opening', 'args': {}}]
    assert [a for a in issuer_view.audit_findings(co, dq, TODAY) if a['rule'] == 'FIN-01'] == []


def test_the_registry_reads_the_numbers_of_the_issuers_own_tab():
    """Two balances marked ✕ (one cell holding two checks), two part checks
    marked !, a note, a missing report and a report outside the table that mark
    nothing: the row says 2 / 0 for the auditor, 2 cells ✕ and 2 cells ! — what
    the tab shows. Its main reason is the table's first ✕."""
    view = {'kind': 'bank', 'dq': [
        {'lvl': 'block', 'row': 'bal', 'y': 3, 'code': 'bank_balance_total_missing', 'args': {}},
        {'lvl': 'block', 'row': 'bal', 'y': 3, 'code': 'bank_balance_gap', 'args': {'pct': 30}},
        {'lvl': 'block', 'row': 'bal', 'y': 5, 'code': 'bank_balance_gap', 'args': {'pct': 12}},
        {'lvl': 'warn', 'row': 'part', 'y': 3, 'code': 'loans_unfilled', 'args': {}},
        {'lvl': 'warn', 'row': 'part', 'y': 4, 'code': 'loans_unfilled', 'args': {}},
        {'lvl': 'info', 'row': 'have', 'y': 1, 'code': 'no_report', 'args': {}},
        {'lvl': 'info', 'row': 'filing', 'y': 4, 'code': 'filing_catch_all', 'args': {}},
        {'lvl': 'warn', 'row': 'filing', 'y': -1, 'code': 'filing_sum', 'args': {}}],
        'audit': [{'rule': 'FIN-01', 'lvl': 'block', 'y': 3, 'args': {}}, {'rule': 'FIN-01', 'lvl': 'block', 'y': 5, 'args': {}}],
        'grid': {'keys': ['2020', '2021', '2022', '2023', '2024', '2025']}}
    row = issuer_compare.registry_row('GRBK', view)
    assert {k: row[k] for k in ('t', 'bank', 'blocking', 'warnings', 'block', 'warn')} == {
        't': 'GRBK', 'bank': True, 'blocking': 2, 'warnings': 0, 'block': 2, 'warn': 2}
    assert row['top']['code'] == 'bank_balance_total_missing' and row['top']['keys'] == view['grid']['keys']
