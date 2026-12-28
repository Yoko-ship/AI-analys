"""Acceptance 13 of the auditor's ТЗ: twenty errors are planted in reports that
are otherwise sound, one at a time, and at least eighteen must be found, each
under the rule and the period it is in. One the rules let pass by design (a
balance half a percent apart) is among them, so the count is an honest one."""
import copy
from datetime import date

import pytest

from audit import bank_table
from audit.checks import AuditContext, registry
from server.audit import statements

TODAY = date(2026, 12, 28)
COLUMNS = ['2022', '2023', '2024', '2025', 'asof:2025-09-30', 'asof:2026-09-30']
# Thousands of sum; every period adds up and grows a little.
GROWTH = {'2022': 1.0, '2023': 1.1, '2024': 1.25, '2025': 1.4, 'asof:2025-09-30': 1.3, 'asof:2026-09-30': 1.5}
FLOW_PART = {'asof:2025-09-30': .7, 'asof:2026-09-30': .72}
FIRM = {'F1:012': 4e7, 'F1:130': 4e7, 'F1:140': 2e7, 'F1:210': 1e7, 'F1:320': 1e7, 'F1:390': 4e7, 'F1:400': 8e7, 'F1:410': 1e7, 'F1:450': 4e7, 'F1:480': 5e7, 'F1:770': 3e7,
        'F2:010': 6e7, 'F2:020': 4e7, 'F2:030': 2e7, 'F2:240': 1e7, 'F2:270': 8.5e6}
BANK = {'BANK_BS:1': 5e7, 'BANK_BS:2': 4e7, 'BANK_BS:3': 3e7, 'BANK_BS:7': 6e8, 'BANK_BS:7а': 6e8, 'BANK_BS:7в': 2e7, 'BANK_BS:7г': 5.8e8, 'BANK_BS:14': 8e8, 'BANK_BS:15': 2e8, 'BANK_BS:17': 3e8, 'BANK_BS:25': 7e8, 'BANK_BS:30': 1e8,
        'BANK_PL:1л': 9e7, 'BANK_PL:9': 2e7, 'BANK_PL:11': 1.7e7}
KIND = {'FIRM': 'industry', 'BANKX': 'bank'}


def sound():
    """{ticker: {line: [amount per column]}}, with a little life of its own in every year."""
    return {t: {line: [round(v * GROWTH[c] * (FLOW_PART.get(c, 1) if line[:2] == 'F2' or line.startswith('BANK_PL') else 1)) for c in COLUMNS] for line, v in base.items()}
            for t, base in (('FIRM', FIRM), ('BANKX', BANK))}


def documents(lines):
    """The filings those columns were read from; each opens with the last year's close."""
    out = []
    for n, column in enumerate(COLUMNS):
        end = f'{column}-12-31' if len(column) == 4 else column.removeprefix('asof:')
        before = COLUMNS.index(str(int(end[:4]) - 1)) if str(int(end[:4]) - 1) in COLUMNS else None
        rows = [{'source_form': line.split(':')[0], 'source_code': line.split(':')[1], 'raw_label': line, 'current': {'value': values[n], 'quality': 'valid'},
                 **({'previous': {'value': values[before], 'quality': 'valid'}} if before is not None and not line.startswith(('F2', 'BANK_PL')) else {})} for line, values in lines.items()]
        out.append({'period_end': end, 'rows': rows})
    return out


def at(column):
    return COLUMNS.index(column)


def put(ticker, line, column, change):
    def plant(world):
        values = world['lines'][ticker][line]
        values[at(column)] = change(values[at(column)])
    return plant


def whole_year_in_sums(world):
    for values in world['lines']['FIRM'].values():
        values[at('2023')] *= 1000


def loaded_twice(world):
    for values in world['lines']['FIRM'].values():
        values[at('2025')] = values[at('2024')]


def closed_in_other_units(world):
    """The page keeps the right amounts; two later reports open with others than this filing closes on."""
    world['docs'] = {'FIRM': documents(world['lines']['FIRM'])}
    for doc in world['docs']['FIRM']:
        if doc['period_end'] == '2024-12-31':
            for row in doc['rows']:
                row['current']['value'] *= 1000


def report_of_noughts(world):
    world['docs'] = {'FIRM': documents(world['lines']['FIRM'])}
    for doc in world['docs']['FIRM']:
        if doc['period_end'] == '2024-12-31':
            for row in doc['rows']:
                row['current']['value'] = 0
                row.get('previous', {})['value'] = 0


def stops_filing(world):
    for values in world['lines']['FIRM'].values():
        for column in ('2025', 'asof:2025-09-30', 'asof:2026-09-30'):
            values[at(column)] = None


def thousand_fold_shares(world):
    world['board'][0]['shares_outstanding'] /= 1000


def table_says_otherwise(world):
    world['table'][0]['equity'] = (150_000.0, 0.5)


# (what was done, who, rule, period, planting); None: below the bound the rules are set to.
SEEDS = [
    ('a digit slipped in total assets', 'FIRM', 'FIN-01', '2024A', put('FIRM', 'F1:400', '2024', lambda v: v * 1.1)),
    ('equity of another report', 'BANKX', 'FIN-01', '2026Q3', put('BANKX', 'BANK_BS:30', 'asof:2026-09-30', lambda v: v * .2)),
    ('equity was not read', 'FIRM', 'FIN-01', '2025A', put('FIRM', 'F1:480', '2025', lambda v: None)),
    ('a year filed in sums', 'FIRM', 'FIN-06', '2023A', whole_year_in_sums),
    ('one line a hundred times over', 'FIRM', 'FIN-27', '2023A', put('FIRM', 'F1:210', '2023', lambda v: v * 100)),
    ('one line ten times under', 'BANKX', 'FIN-27', '2024A', put('BANKX', 'BANK_BS:15', '2024', lambda v: v / 12)),
    ('last year loaded under this one', 'FIRM', 'FIN-28', '2025A', loaded_twice),
    ('gross profit above revenue', 'FIRM', 'FIN-04', '2024A', put('FIRM', 'F2:030', '2024', lambda v: v * 4)),
    ('net profit above gross profit', 'FIRM', 'FIN-05', '2023A', put('FIRM', 'F2:270', '2023', lambda v: v * 3)),
    ('profit before tax lost', 'BANKX', 'FIN-15', '2023A', put('BANKX', 'BANK_PL:9', '2023', lambda v: 0)),
    ('nine months above their year', 'FIRM', 'FIN-07', '2025Q3', put('FIRM', 'F2:010', 'asof:2025-09-30', lambda v: v * 2)),
    ('revenue with a minus', 'FIRM', 'FIN-20', '2022A', put('FIRM', 'F2:010', '2022', lambda v: -v)),
    ('a close the next reports deny', 'FIRM', 'FIN-21', '2024A', closed_in_other_units),
    ('cash left empty', 'BANKX', 'FIN-14', '2024A', put('BANKX', 'BANK_BS:1', '2024', lambda v: 0)),
    ('reserves of nearly all loans', 'BANKX', 'FIN-26', '2025A', put('BANKX', 'BANK_BS:7в', '2025', lambda v: 8e8)),
    ('a report of noughts', 'FIRM', 'FIN-24', '2024-12-31', report_of_noughts),
    ('nothing filed for years', 'FIRM', 'FIN-08', '2024A', stops_filing),
    ('the bank’s own equity is another', 'BANKX', 'FIN-22', '2025A', table_says_otherwise),
    ('shares counted in thousands', 'FIRM', 'MUL-05', None, thousand_fold_shares),
    ('a balance half a percent apart', 'FIRM', None, '2024A', put('FIRM', 'F1:400', '2024', lambda v: v * 1.005)),
]


@pytest.fixture
def audited(monkeypatch):
    def run(plant=None):
        world = {'lines': sound(), 'board': [{'ticker': 'FIRM', 'last_price': 1000.0, 'shares_outstanding': 5e6, 'market_cap': 5e9}],
                 'table': [{'ticker': 'BANKX', 'period': '2025A', 'equity': (140_000.0, 0.5), 'assets': (1_120_000.0, 0.5)}]}
        if plant:
            plant(world)
        docs = {t: (world.get('docs') or {}).get(t) or documents(lines) for t, lines in world['lines'].items()}
        monkeypatch.setattr(statements.filing_checks, 'issuer_docs', docs.get)
        found = {t: {**statements.periods(KIND[t], COLUMNS, lines), 'line_checks': statements.line_checks(t, KIND[t], COLUMNS, copy.deepcopy(lines))} for t, lines in world['lines'].items()}
        sums = {p['period']: {'equity': p['equity'], 'assets': p['assets']} for p in found['BANKX']['periods']}
        ctx = AuditContext(today=TODAY, statements=found, board=world['board'], bank_table=bank_table.compare(world['table'], {'BANKX': sums}, {'BANKX': 'BANKX'}))
        return {(f.rule_code, f.ticker, (f.input or {}).get('period')) for code, rule in registry().items() if code.startswith(('FIN', 'MUL')) for f in rule(ctx) or ()}
    return run


def test_the_reports_are_sound_before_anything_is_planted(audited):
    assert audited() == set()


def test_at_least_eighteen_of_twenty_planted_errors_are_found(audited):
    assert len(SEEDS) == 20
    missed = [what for what, ticker, rule, period, plant in SEEDS if (rule, ticker, period) not in audited(plant)]
    assert missed == ['a balance half a percent apart']  # inside the bound of 1%: registered as a small gap, not as an error


@pytest.mark.parametrize('what,ticker,rule,period,plant', [s for s in SEEDS if s[2]], ids=[s[0] for s in SEEDS if s[2]])
def test_an_error_is_laid_at_the_door_of_its_own_company(audited, what, ticker, rule, period, plant):
    assert {t for _, t, _ in audited(plant)} == {ticker}
