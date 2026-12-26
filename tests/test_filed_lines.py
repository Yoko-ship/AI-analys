"""An issuer's reports held to each other (audit.filed_lines)."""
import pytest

from audit import filed_lines as F


def cell(value, raw=None):
    return {'value': str(value), 'raw_value': raw if raw is not None else value, 'quality': 'valid'}


def report(end, **lines):
    return {'period_end': end, 'rows': [
        {'source_form': 'F1', 'source_code': code.strip('_'), 'raw_label': code, 'previous': cell(before), 'current': cell(now)}
        for code, (before, now) in lines.items()]}


# CBSK, thousands of sum, as filed on Openinfo (report 3871 and the four of 2022).
CBSK = {'_010': (100383310.1, 11466983100, 114669831), '_012': (78056652.6, 8871070750, 88710707.5), '_130': (83830333.1, 11057847130, 110578471.3),
        '_140': (747437.8, 32605650, 326056.5), '_320': (917729.7, 82137330, 821373.3), '_400': (96096564.2, 13860612300, 138606123),
        '_480': (88752192.1, 9978228230, 99782282.3), '_770': (7344372.2, 38823840.7, 38823840.7)}


def cbsk(raw=None):
    year = report('2021-12-31', **{k: (a, b) for k, (a, b, _) in CBSK.items()})
    if raw:
        for row in year['rows']:
            row['current']['raw_value'] = raw(row['current']['value'])
    openings = {k: (c, c) for k, (_, _, c) in CBSK.items()}
    return [year, *(report(end, **openings) for end in ('2022-03-31', '2022-06-30', '2022-09-30')),
            report('2022-12-31', **{k: (int(c), c) for k, (_, _, c) in CBSK.items()})]


def test_a_statement_that_slipped_a_hundredfold_is_told_by_the_next_years_reports():
    found = F.year_closes(cbsk())
    assert [x['year'] for x in found] == ['2021']
    year = found[0]
    assert year['factor'] == 100 and year['compared'] == 8 and len(year['lines']) == 7
    assets = next(x for x in year['lines'] if x['line'] == 'F1:400')
    assert assets['agreed'] == 138606123 and len(assets['reports']) == 4
    equity = next(x for x in year['lines'] if x['line'] == 'F1:480')
    assert equity['agreed'] == 99782282.3                       # the exact opening, not the annual's rounded one
    assert 'F1:770' not in {x['line'] for x in year['lines']}   # the right line is left alone


def test_the_error_is_the_issuers_when_the_filing_prints_it_and_ours_when_it_does_not():
    assert F.year_closes(cbsk())[0]['culprit'] == 'issuer'
    assert F.year_closes(cbsk(raw=lambda v: f'{float(v) / 100:.2f}'.replace('.', ',')))[0]['culprit'] == 'ours'


def test_a_few_lines_off_by_ten_get_no_diagnosis():
    docs = cbsk()
    keep = {'010', '012', '130'}
    for row in docs[0]['rows']:
        if row['source_code'] not in keep:
            row['current'] = docs[1]['rows'][[r['source_code'] for r in docs[1]['rows']].index(row['source_code'])]['previous']
    year = F.year_closes(docs)[0]
    assert year['factor'] is None and year['culprit'] == 'unclear' and len(year['lines']) == 3


def test_one_report_is_no_majority_and_a_split_vote_decides_nothing():
    docs = cbsk()
    assert F.year_closes(docs[:2]) == []
    assert F.agreed([('a', 1.0), ('b', 1.0), ('c', 5000.0), ('d', 5000.0)]) is None
    assert F.agreed([('a', 17856.0), ('b', 17856.7), ('c', 90000.0)]) == (17856.7, ['a', 'b'], 3)


@pytest.mark.parametrize('filed, right, factor', [(13860612300, 138606123, 100), (1.5, 1500, -1000), (120, 100, None), (0, 5, None), (-100, 1, None)])
def test_power_of_ten(filed, right, factor):
    assert F.power_of_ten(filed, right) == factor
    if factor:
        assert F.shifted(filed, factor) == pytest.approx(right)


def test_a_jump_needs_both_neighbours_and_five_lines():
    years = ['2020', '2021', '2022']
    five = {f'F1:{n}': [100_000, 9_000_000, 120_000] for n in range(5)}
    assert [(x['year'], len(x['lines'])) for x in F.scale_jumps(years, five)] == [('2021', 5)]
    assert F.scale_jumps(years, dict(list(five.items())[:4])) == []
    grown = {line: [100_000, 9_000_000, 9_500_000] for line in five}   # a company that grew and stayed
    assert F.scale_jumps(years, grown) == []


def test_a_nought_beside_filled_periods_is_a_gap():
    assets = [100, 100, 100, 100, 100]
    assert F.zero_runs([20, 0, 30, 20, 0], assets) == [([1], 0, 2), ([4], 3, None)]     # AGBA's term deposits
    assert F.zero_runs([20, 0, 0, 0, 0], assets) == [([1, 2, 3, 4], 0, None)]           # BRBN's
    assert F.zero_runs([0, 0, 0, 0, 0], assets) == []                                   # never held
    assert F.zero_runs([.5, 0, 30, 20, 20], assets) == []                               # a small amount that ran out
    assert F.zero_runs([20, None, 30, 20, 20], assets) == []                            # unread is not nought


def test_profit_before_tax_under_a_net_profit():
    assert F.pretax_below_net(0, 236_040_000)
    assert F.pretax_below_net(-5_000, 100_000)
    assert not F.pretax_below_net(100_000, 100_000)
    assert not F.pretax_below_net(-100_000, -120_000)
    assert not F.pretax_below_net(None, 100_000)
    assert not F.pretax_below_net(100_000, 100_050)
