"""Banks against an outside table (audit.bank_table)."""
import io

import pytest

from audit import bank_table as B

CSV = 'Тикер;Период;Активы, млрд;Капитал, млрд;Чистый процентный доход;Чистая прибыль\nTNBN;9М2026;22 525;2 727;;38,6\nIPTB;2025;54 728,5;7 734,7;2 358,2;399,9\n'
SITE = {'TNBN': {'2026Q3': {'assets': 22525366.5, 'equity': 2727012.2, 'nii': 1, 'net_income': 38640.0}},
        'IPTB': {'2025A': {'assets': 54728498.2, 'equity': 7734691.3, 'nii': 2358224.9, 'net_income': 399925.5}}, 'HMKB': {'2025A': {'assets': 1}}}
NAMES = {'TNBN': 'TNBN', 'TNBNP': 'TNBN', 'IPTB': 'IPTB', 'HMKB': 'HMKB'}


def test_a_table_is_read_and_its_rounding_is_not_a_difference():
    rows = B.parse('banks.csv', CSV.encode('cp1251'))
    assert rows[0] == {'ticker': 'TNBN', 'period': '2026Q3', 'assets': [22525000.0, 500.0], 'equity': [2727000.0, 500.0], 'net_income': [38600.0, 50.0]}
    got = B.compare(rows, SITE, NAMES)
    assert {k: got[k] for k in ('off', 'matched', 'unverified', 'skipped')} == {'off': [], 'matched': 7, 'unverified': ['HMKB'], 'skipped': []}
    assert [(b['ticker'], b['period'], {f: x['state'] for f, x in b['fields'].items()}) for b in got['banks']] == [
        ('TNBN', '2026Q3', {'assets': 'matched', 'equity': 'matched', 'nii': 'absent', 'net_income': 'matched'}),
        ('IPTB', '2025A', dict.fromkeys(('assets', 'equity', 'nii', 'net_income'), 'matched'))]


def test_a_difference_over_a_thousandth_is_named():
    wrong = {**SITE, 'TNBN': {'2026Q3': {**SITE['TNBN']['2026Q3'], 'assets': 9165004.0, 'equity': None}}}
    got = B.compare(B.parse('banks.csv', CSV.encode()), wrong, NAMES)
    off = got['off']
    assert got['banks'][0]['fields']['assets'] == {'state': 'differs', 'site': 9165004.0, 'table': 22525000.0}, 'both numbers are said'
    assert [(x['field'], x['site'], x['table']) for x in off] == [('assets', 9165004.0, 22525000.0), ('equity', None, 2727000.0)]


def test_an_excel_table_with_numbers():
    import openpyxl
    book = openpyxl.Workbook()
    book.active.append(['Ticker', 'Period', 'Assets', 'Equity', 'NII', 'Net income'])
    book.active.append(['IPTB', 2025, 54728498.2, 7734691.3, 2358224.9, 399925.5])
    out = io.BytesIO()
    book.save(out)
    assert B.compare(B.parse('t.xlsx', out.getvalue(), 'mn'), SITE, NAMES)['matched'] == 4


@pytest.mark.parametrize('raw, key', [('2025', '2025A'), ('31.12.2025', '2025A'), ('2026-09-30', '2026Q3'), ('9М2026', '2026Q3'), ('9 мес. 2026', '2026Q3'), ('2026Q1', '2026Q1')])
def test_periods(raw, key):
    assert B.period_key(raw) == key


@pytest.mark.parametrize('name, body, says', [('a.csv', b'x;y\n1;2', 'Нужны столбцы'), ('a.xlsx', b'nope', 'не открывается'), ('a.csv', b'', 'нет строк'),
                                              ('a.csv', 'Тикер;Период;Активы\nIPTB;2025;много'.encode(), 'Строка 2'), ('a.csv', 'Тикер;Период;Активы\nIPTB;вчера;1'.encode(), 'Строка 2')])
def test_a_broken_table_says_what_is_wrong(name, body, says):
    with pytest.raises(B.TableError, match=says):
        B.parse(name, body)


def test_a_row_nobody_can_check_is_said():
    rows = [{'ticker': 'ZZZZ', 'period': '2025-12-31', 'assets': [1, 1]}, {'ticker': next(iter(NAMES)), 'period': '1999-12-31', 'assets': [1, 1]}]
    assert [(x['ticker'], x['known']) for x in B.compare(rows, SITE, NAMES)['skipped']] == [('ZZZZ', False), (next(iter(NAMES)), True)]
