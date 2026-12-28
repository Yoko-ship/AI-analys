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


# ---------------------------------------------- the three rules of 27.12.2026
def test_reserves_above_half_of_the_loans():
    # GRBK 2024: 791 bn of reserves on 803 bn of loans; every other bank is at 6% or less.
    grbk = {'BANK_BS:7а': 803_000_000, 'BANK_BS:7б': 0, 'BANK_BS:7в': 791_000_000}
    assert F.reserve_share(grbk) == {'loans': 803_000_000, 'reserves': 791_000_000, 'share': pytest.approx(98.505, abs=.001)}
    assert F.reserve_share({'BANK_BS:7а': 100_000, 'BANK_BS:7в': -6_000}) is None
    assert F.reserve_share({'BANK_BS:7а': 100_000, 'BANK_BS:7в': 50_000}) is None, 'half is the bound itself'
    # A bank that files the amount in the header line alone (TRSB 9 months of 2026).
    assert F.reserve_share({'BANK_BS:7': 100_000, 'BANK_BS:7а': 0, 'BANK_BS:7б': 0, 'BANK_BS:7в': 60_000})['share'] == 60
    assert F.reserve_share({'BANK_BS:7в': 60_000}) is None and F.reserve_share({}) is None


YEARS = ['2023', '2024', '2025']


def trsb(year=18_375_081, before=635_000_000, after=647_167_408):
    return {'BANK_PL:7з': [before, year, after], 'BANK_PL:1л': [1_800_000_000, 2_215_694_489, 2_157_028_985], 'BANK_BS:14': [9e9, 14.3e9, 22.9e9]}


def test_one_line_ten_times_away_from_both_neighbours():
    # TRSB's staff and running costs: 635, 18.4 and 647 bn.
    [found] = F.line_jumps('bank', ['2024', '2025', '2026-09-30'], trsb())
    assert (found['line'], found['year'], found['before'], found['filed'], found['after']) == ('BANK_PL:7з', '2025', 635_000_000, 18_375_081, 647_167_408)
    # GRBK's term deposits: 760, 0.25 and 925 bn.
    grbk = {'BANK_BS:17': [760_000_000, 250_000, 925_000_000], 'BANK_BS:14': [4e9, 4.2e9, 4.36e9]}
    assert [(x['line'], x['year']) for x in F.line_jumps('bank', YEARS, grbk)] == [('BANK_BS:17', '2024')]
    # The same the other way: a line ten times above both.
    assert [x['line'] for x in F.line_jumps('industry', YEARS, {'F1:210': [50_000, 600_000, 55_000], 'F1:400': [1e6, 1.5e6, 1e6]})] == ['F1:210']


@pytest.mark.parametrize('kind,lines,why', [
    ('bank', trsb(year=70_000_000), 'nine times is not ten'),
    ('bank', trsb(before=150_000_000), 'the neighbours are more than three times apart: a line that swings'),
    ('bank', trsb(year=0), 'a nought is the business of the rule of noughts'),
    ('bank', trsb(year=None), 'an unread year is not a jump'),
    ('bank', {**trsb(), 'BANK_PL:1л': [90e9, 90e9, 90e9]}, 'below one percent of the interest income at both neighbours'),
    ('industry', {'F1:210': [500, 10, 600], 'F1:400': [1e6, 1e6, 1e6]}, 'below one percent of the assets'),
    ('industry', {'F1:210': [50_000, 600_000, 580_000], 'F1:400': [1e6, 1e6, 1e6]}, 'it grew and stayed'),
    ('industry', {'DERIVED:x': [50_000, 600_000, 55_000], 'F1:400': [1e6, 1e6, 1e6]}, 'a sum of our own'),
])
def test_what_is_no_jump_of_one_line(kind, lines, why):
    years = ['2024', '2025', '2026-09-30'] if kind == 'bank' else YEARS
    assert F.line_jumps(kind, years, lines) == [], why


def test_a_year_off_in_every_line_is_one_cause_and_a_gap_of_years_no_neighbour():
    five = {f'F1:{n}': [100_000, 9_000_000, 120_000] for n in (210, 220, 230, 240, 250)}
    assert F.line_jumps('industry', YEARS, {**five, 'F1:400': [1e6, 1e6, 1e6]}) == [], 'FIN-06 names the whole statement'
    assert F.line_jumps('bank', ['2022', '2025', '2026-09-30'], trsb()) == []


def test_two_years_filed_alike():
    # BNGP 2019 and 2020: gross profit of 1 770 mn and net of 4 845 mn in both.
    bngp = {'F2:010': [9_000_000, 9_000_000, 9_500_000], 'F2:030': [1_770_000, 1_770_000, 2_000_000], 'F2:270': [4_845_000, 4_845_000, 100_000]}
    [found] = F.years_alike('industry', ['2019', '2020', '2021'], bngp)
    assert (found['years'], found['year']) == (['2019', '2020'], '2020') and [x['line'] for x in found['lines']] == ['F2:010', 'F2:030', 'F2:270']
    assert F.years_alike('industry', ['2019', '2020', '2021'], {**bngp, 'F2:270': [4_845_000, 4_845_002, 1]}) == []
    assert F.years_alike('industry', ['2019', '2020', '2021'], {**bngp, 'F2:030': [0, 0, 1]}) == [], 'three noughts are not a likeness'
    assert F.years_alike('industry', ['2018', '2020', '2021'], bngp) == [], 'years apart are not the same upload'
    # A bank files no gross profit: its interest income, profit before tax and net profit stand for it.
    bank = {'BANK_PL:1л': [5.0e6, 5.0e6], 'BANK_PL:9': [7e5, 7e5], 'BANK_PL:11': [6e5, 6e5]}
    assert len(F.years_alike('bank', ['2023', '2024'], bank)) == 1
