"""Interest-earning assets estimated from bank form No. 1 lines.

Loan amounts are the banks' own 2025 annual form lines (thousand UZS): line 7
is filed gross by some banks and net by others, 7г is sometimes 0 or a stray
figure, and 7в is filed with either sign, so the gross loan amount must be
tied to the form before it is trusted.
"""
from decimal import Decimal

import pytest

from financial_columns import ratios
from financial_columns.derived import EARNING_ASSET_LINES, LOAN_LINES, bank_earning_assets, enrich

CODES = {**EARNING_ASSET_LINES, **LOAN_LINES, '1': 'cash', '14': 'total_assets'}


def line(code, value, *, end='2025-12-31', quality='valid', **extra):
    return {'standard': 'NSBU', 'scope': 'separate', 'issuer_id': '1', 'source_version': 'v-' + end,
            'source_url': 'https://openinfo.uz/report', 'period_start': end, 'period_end': end,
            'kind': 'stock', 'role': 'PRIMARY', 'unit': 'UZS_thousand', 'source_form': 'BANK_BS',
            'source_code': code, 'metric_id': CODES[code], 'raw_label': CODES[code], 'raw_value': value,
            'value': None if value is None else str(value), 'quality': quality, **extra}


def form(loans, **others):
    """Lines 2 and 3 plus the given loan lines; cash and totals never count."""
    base = {'1': 900, '2': 1000, '3': 500, '14': 99999, **others}
    return [line(code, value) for code, value in {**base, **loans}.items()]


def estimate(rows):
    result = bank_earning_assets(rows)
    return None if result is None else (Decimal(result['value']), result['quality'], result.get('reason'), result['formula'])


@pytest.mark.parametrize('bank,loans,gross,basis', [
    # Line 7 net, 7г net: 7а − 7в = 7г.
    ('AGBA', {'7': 79885989474, '7а': 81107968630, '7б': 0, '7в': 1221979156, '7г': 79885989474}, 81107968630, '7а + 7б'),
    # Line 7 gross.
    ('ALKB', {'7': 18810049437, '7а': 18810049437, '7б': 0, '7в': 107948947, '7г': 18702100490}, 18810049437, '7а + 7б'),
    # 7г is a stray figure; line 7 is gross less the allowance.
    ('BRBN', {'7': 24228071253, '7а': 24551958261, '7б': 0, '7в': 323887008, '7г': 74949374}, 24551958261, '7а + 7б'),
    # The allowance is filed negative.
    ('DRBK', {'7': 8811728906, '7а': 8891763706, '7б': 0, '7в': -80034800, '7г': 8811728906}, 8891763706, '7а + 7б'),
    # Loans and leases both filed.
    ('HMKB', {'7': 23564198034, '7а': 23274799997, '7б': 690321249, '7в': 400923212, '7г': 23564198034}, 23965121246, '7а + 7б'),
    # 7г left at zero; line 7 still ties.
    ('INFB', {'7': 9426653785, '7а': 9479821925, '7б': 0, '7в': 53168140, '7г': 0}, 9479821925, '7а + 7б'),
    # Line 7 left at zero; 7г ties.
    ('IPKY', {'7': 0, '7а': 16074035111, '7б': 0, '7в': 185345081, '7г': 15888690030}, 16074035111, '7а + 7б'),
])
def test_gross_loans_are_tied_to_the_form_whichever_way_line_7_is_filed(bank, loans, gross, basis):
    value, quality, reason, formula = estimate(form(loans))
    assert value == 1000 + 500 + gross, bank
    assert quality == 'valid' and reason is None
    assert f'({basis})' in formula and '(оценка)' in formula


def test_blocked_loan_breakdown_falls_back_to_net_plus_allowance_when_line_7_states_it():
    # SQBN: 7а/7б are blocked as an unreconciled breakdown; 7г + |7в| = line 7.
    rows = form({'7': 64935569833, '7в': 2435622410, '7г': 62499947423})
    rows += [line('7а', 0, quality='blocked', reason='UNRECONCILED_LOAN_BREAKDOWN'),
             line('7б', Decimal('-0.03'), quality='blocked', reason='UNRECONCILED_LOAN_BREAKDOWN')]
    value, quality, _, formula = estimate(rows)
    assert value == 1500 + 64935569833 and quality == 'valid' and '(7г + |7в|)' in formula


def test_untied_loan_sum_is_kept_as_an_unconfirmed_estimate():
    # GRBK: lines 7, 7в and 7г are all zero beside a filed 7а.
    value, quality, reason, _ = estimate(form({'7': 0, '7а': 1456492638, '7б': 0, '7в': 0, '7г': 0}))
    assert value == 1500 + 1456492638
    assert quality == 'warn' and reason == 'BANK_LOANS_UNCONFIRMED'


def test_every_earning_line_counts_once_and_an_absent_line_is_zero():
    rows = form({'7': 100, '7а': 100}, **{'4а': 10, '5а': 20, '6': 30, '8а': 40, '9': 50})
    assert estimate(rows)[0] == 1000 + 500 + 10 + 20 + 30 + 40 + 50 + 100
    assert estimate(form({'7': 0, '7а': 0, '7б': 0, '7г': 0}))[0:2] == (1500, 'valid')
    assert estimate(form({}))[0:2] == (1500, 'valid')


@pytest.mark.parametrize('problem', ['blocked_line', 'negative_line', 'duplicate_line', 'unreadable_loans', 'other_unit'])
def test_an_unreadable_filed_line_leaves_no_estimate(problem):
    rows = form({'7': 100, '7а': 100})
    if problem == 'blocked_line':
        rows.append(line('5а', 70, quality='blocked'))
    elif problem == 'negative_line':
        rows.append(line('6', -70))
    elif problem == 'duplicate_line':
        rows.append(line('3', 600))
    elif problem == 'unreadable_loans':
        rows = form({'7': 100, '7г': 100}) + [line('7а', 100, quality='blocked')]
    else:
        rows = [{**r, 'unit': 'UZS'} if r['source_code'] in {'7', '7а'} else r for r in rows]
        assert estimate(rows)[0] == 1500  # Lines in another unit are not read at all...
        rows.append(line('7г', 100, quality='blocked'))  # ...and a blocked one that is read stops it.
    assert estimate(rows) is None


def test_estimate_joins_each_balance_sheet_through_enrich():
    rows = form({'7': 100, '7а': 100}) + form({'7': 80, '7а': 80}, **{'2': 10, '3': 5})
    for row in rows[len(rows) // 2:]:
        row.update(period_start='2024-12-31', period_end='2024-12-31', source_version='v-2024')
    derived = [r for r in enrich(rows) if r['metric_id'] == 'earning_assets_estimate']
    assert sorted((r['period_end'], r['value']) for r in derived) == [('2024-12-31', '95'), ('2025-12-31', '1600')]
    assert all(r['source_form'] == 'DERIVED' and r['origin'] == 'UZStock_calculated' for r in derived)


def _nim_rows(*, disclosed=(), opening=True):
    rows = [{'standard': 'NSBU', 'scope': 'separate', 'issuer_id': '1', 'source_version': 'pl',
             'period_start': '2025-01-01', 'period_end': '2025-12-31', 'kind': 'flow', 'role': 'PRIMARY',
             'unit': 'UZS_thousand', 'source_form': 'BANK_PL', 'source_code': '3',
             'metric_id': 'net_interest_before_ecl', 'raw_label': 'net interest', 'value': '150', 'quality': 'valid'}]
    rows += form({'7': 1500, '7а': 1500})                                # closing estimate 3000
    if opening:
        rows += [{**r, 'period_start': '2024-12-31', 'period_end': '2024-12-31', 'source_version': 'v-2024'}
                 for r in form({'7': 500, '7а': 500})]                    # opening estimate 2000
    for end, value in disclosed:
        rows.append({**line('2', value, end=end), 'source_form': 'BS', 'source_code': None,
                     'metric_id': 'earning_assets'})
    return rows


def nim(rows):
    return next(r for r in ratios.calculate(rows, ticker='T', template='bank', end='2025-12-31', basis='annual')
                if r['metric_id'] == 'nim')


def test_nim_uses_disclosed_earning_assets_first_and_the_estimate_only_at_both_dates():
    estimated = nim(_nim_rows())
    assert Decimal(estimated['value']) == Decimal(150) / Decimal(2500) * 100
    assert 'earning_assets_estimate' in estimated['formula']
    disclosed = nim(_nim_rows(disclosed=[('2024-12-31', 1000), ('2025-12-31', 2000)]))
    assert Decimal(disclosed['value']) == Decimal(10)
    assert 'average(earning_assets)' in disclosed['formula']
    # One disclosed date never pairs with an estimate at the other.
    mixed = nim(_nim_rows(disclosed=[('2025-12-31', 2000)]))
    assert {c['metric_id'] for c in mixed['components'][1:]} == {'earning_assets_estimate'}
    # Without an opening balance sheet there is no average and no NIM.
    missing = nim(_nim_rows(opening=False))
    assert missing['value'] is None and missing['reason'] == 'AVERAGE_EARNING_ASSETS_MISSING'
