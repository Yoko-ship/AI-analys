"""A bank balance filed in two parts, one per amount column (TNBN, 9 months of 2026, Openinfo 1304)."""
from financial_columns.nsbu import cell
from financial_columns.observations import _split_bank_columns


def rows(**lines):
    return [{'source_form': 'BANK_BS', 'source_code': code.strip('_'), 'previous': cell(left), 'current': cell(right)} for code, (left, right) in lines.items()]


def current(result):
    return {r['source_code']: r['current']['value'] for r in result}


def test_two_parts_of_one_balance_are_added():
    got = _split_bank_columns(rows(_2=(584355456, 47284720), _14=(13360362298, 9165004164), _25=(10899278410, 8899075879),
                                   _30=(2727012173, 0), _31=(13626290583, 8899075879)))
    assert current(got) == {'2': '631640176', '14': '22525366462', '25': '19798354289', '30': '2727012173', '31': '22525366462'}
    assert all(r['previous']['value'] is None for r in got)
    assert got[1]['current']['parts'] == ['13360362298', '9165004164']


def test_an_opening_and_a_closing_balance_stay_apart():
    filed = rows(_14=(21543314119, 21951295898), _25=(19443707709, 19837146773), _30=(2099606410, 2114149125), _31=(21543314119, 21951295898))
    assert _split_bank_columns(filed) == filed


def test_a_balance_that_is_simply_wrong_is_not_repaired():
    filed = rows(_14=(1000, 1100), _25=(800, 950), _30=(150, 150), _31=(1000, 1100))
    assert _split_bank_columns(filed) == filed


def test_a_balance_of_one_column_is_left_alone():
    filed = rows(_14=(1000, 0), _25=(800, 0), _30=(200, 0), _31=(1000, 0))
    assert _split_bank_columns(filed) == filed
