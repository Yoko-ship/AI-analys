"""Errors in the issuers' own filings, shown in the data check, never repaired.

The filings are real (tests/fixtures/issuer_filing_arithmetic.json, the local
catalogue copy of 2026-12-21). Trastbank's nine months of 2026 carry every
error the problem report of 20.12.2026 lists for it (§6); the other filings
pin what the checks must leave alone.
"""
import json
from pathlib import Path

import pytest

from server.catalog import filing_checks as fc, issuer_model

FILINGS = json.loads((Path(__file__).parent / 'fixtures' / 'issuer_filing_arithmetic.json').read_text(encoding='utf-8'))


def doc(name):
    f = FILINGS[name]
    cell = lambda v, q: None if v is None and q is None else {'value': v, 'quality': q}  # noqa: E731
    return {'period_end': f['period_end'], 'template': f['template'],
            'rows': [{'source_form': form, 'source_code': code, 'raw_label': label,
                      'current': cell(cv, cq), 'previous': cell(pv, pq)} for form, code, label, cv, cq, pv, pq in f['rows']]}


def found(name):
    return {(f['code'], f['form'], f['col'], f['line']): f for f in fc.check_filing(doc(name))}


def test_trastbank_nine_months_2026_shows_every_error_of_its_own_filing():
    got = found('TRSB_2026-09-30')
    assert set(got) == {
        # Asset lines 161.8 bn above their own total (line 14).
        ('filing_sum', 'BANK_BS', 'current', '14'),
        # The investment reserve added instead of subtracted: 619.1 bn for 617.8.
        ('filing_reserve_added', 'BANK_BS', 'current', '5в'),
        # Gross loans (7а) filed as 0 with 9 666 bn in the header line 7.
        ('filing_gross_in_header', 'BANK_BS', 'current', '7а'),
        # The opening column filed at nought on every line.
        ('filing_opening_empty', 'BANK_BS', 'previous', None),
        # Total interest expense 966.3 bn against 965.3 bn of its lines; line 3
        # is built from the lines, so it misses the filed total by the same 1.0 bn.
        ('filing_sum', 'BANK_PL', 'current', '2л'),
        ('filing_sum', 'BANK_PL', 'current', '3'),
    }
    assert got[('filing_sum', 'BANK_BS', 'current', '14')]['filed'] - got[('filing_sum', 'BANK_BS', 'current', '14')]['computed'] \
        == pytest.approx(-161_765_686)
    added = got[('filing_reserve_added', 'BANK_BS', 'current', '5в')]
    assert (added['filed'], added['computed'], added['reserve']) == (619_088_408, 617_761_592, 663_408)
    assert got[('filing_gross_in_header', 'BANK_BS', 'current', '7а')]['header_value'] == 9_666_305_346
    expense = got[('filing_sum', 'BANK_PL', 'current', '2л')]
    assert (expense['filed'], expense['computed']) == (966_290_351, 965_290_351)


def test_trastbank_2025_operating_expenses_are_the_issuers_own_total():
    """§5: the site showed 18.4 bn of operating expenses for TRSB 2025. That is
    the filing's own line 7з; its lines add up to 740.7 bn."""
    got = found('TRSB_2025-12-31')
    opex = got[('filing_sum', 'BANK_PL', 'current', '7з')]
    assert (opex['filed'], opex['computed']) == (18_375_081, 740_667_456)
    # A bank's annual form has no opening column: nothing was filed empty.
    assert not any(code == 'filing_opening_empty' for code, *_ in got)


def test_net_loans_disagreeing_with_gross_minus_reserve_are_the_issuers():
    """§2.3: AGBA 2024 files net loans 990 bn above gross minus reserve."""
    net = found('AGBA_2024-12-31')[('filing_net', 'BANK_BS', 'current', '7г')]
    assert net['filed'] - net['computed'] == pytest.approx(990_148_691)


def test_securities_filed_in_the_header_line_are_named():
    """§2.4: UNVB's securities «0» in 2023 — the issuer filed them in line 4, not 4а."""
    assert ('filing_gross_in_header', 'BANK_BS', 'current', '4а') in found('UNVB_2023-12-31')


def test_a_gross_profit_filed_as_a_loss_is_found_on_form_2():
    """QATT, nine months 2026: revenue 43.3 m less cost 31.2 m is a profit of
    12.1 m, filed in the loss column. Form 2's printed formula (стр.010-020)
    is read from the label; an expense filed negative is the same arithmetic."""
    got = found('QATT_2026-09-30')
    gross = got[('filing_sum', 'F2', 'current', '030')]
    assert (gross['filed'], gross['computed']) == (-12_052_880, 12_052_880)


@pytest.mark.parametrize('name', ['INFB_2025-12-31', 'UZPN_2025-12-31'])
def test_a_filing_whose_arithmetic_holds_has_no_finding(name):
    assert found(name) == {}


def test_the_trace_of_a_header_line_in_a_total_is_not_an_error():
    """ALKB 2024 totals line 4 (2 113 773 086) where its net line 4г reads
    2 113 772 835: 251 thousand of 23.3 trillion is below what is shown."""
    assert ('filing_sum', 'BANK_BS', 'current', '14') not in found('ALKB_2024-12-31')


def leasing(cash, parts, liabilities_side=(400_000_000, 199_999_998)):
    """M K Leasing's balance (§6): line 320 against its lines 330–360."""
    rows = [('400', 'Всего по активу баланса (стр.130+390)', 600_000_000),
            ('130', 'Итого по разделу I', 0), ('390', 'Итого по разделу II', 600_000_000),
            ('320', 'Денежные средства, всего (стр.330+340+350+360), в том числе:', cash),
            *[(code, 'часть', value) for code, value in zip(('330', '340', '350', '360'), parts)],
            ('480', 'Итого по разделу I', liabilities_side[0]), ('770', 'Итого по разделу II', liabilities_side[1]),
            ('780', 'Всего по пассиву баланса (стр.480+770)', 600_000_000)]
    return {'period_end': '2026-09-30', 'rows': [{'source_form': 'F1', 'source_code': c, 'raw_label': label,
                                                  'current': {'value': v, 'quality': 'valid'}} for c, label, v in rows]}


def test_a_total_five_million_off_its_lines_is_shown_and_two_thousand_is_rounding():
    got = {(f['code'], f['line']): f for f in fc.check_filing(leasing(42_616_185, (42_000_000, 611_185, 0, 0)))}
    # Line 320 is 5 000 thousand (5 m sum) above lines 330–360.
    assert got[('filing_sum', '320')]['filed'] - got[('filing_sum', '320')]['computed'] == 5_000
    # The liabilities side 2 thousand short of 780 is the rounding of its two lines.
    assert ('filing_sum', '780') not in got


def test_findings_land_in_the_report_column_attributed_to_the_issuer():
    grid = issuer_model.build_grid(['2024', '2025', 'asof:2026-09-30'])
    entries = fc.dq_entries(grid, [doc('TRSB_2026-09-30'), {**doc('INFB_2025-12-31'), 'period_end': '2018-12-31'},
                                   {**doc('TRSB_2025-12-31'), 'period_end': '2025-06-30'}])
    nine = [e for e in entries if e['args']['period'] == 'asof:2026-09-30']
    assert {e['y'] for e in nine} == {grid['index']['asof:2026-09-30']}
    assert all(e['row'] == 'filing' and e['lvl'] == 'warn' and e['src'] == 'issuer' for e in entries)
    total = next(e for e in nine if e['code'] == 'filing_sum' and e['args']['line'] == '14')
    # Millions, as every amount of the page's checks.
    assert total['args']['diff'] == pytest.approx(-161_765.686)
    # A report outside the grid (an earlier interim) keeps its own period label.
    assert {e['y'] for e in entries if e['args']['period'] == 'asof:2025-06-30'} == {-1}


def with_loans(net, reserve='990148691'):
    """AGBA 2024 with its net loans (7г) and reserve (7в) replaced."""
    filing = doc('AGBA_2024-12-31')
    for row in filing['rows']:
        if row['source_form'] == 'BANK_BS' and row['source_code'] == '7г':
            row['current'] = {'value': str(net), 'quality': 'valid'}
        if row['source_form'] == 'BANK_BS' and row['source_code'] == '7в':
            row['current'] = {'value': str(reserve), 'quality': 'valid'}
    return {(f['code'], f['line']) for f in fc.check_filing(filing)}


GROSS, ASSETS = 59_436_048_199, 79_403_828_637


@pytest.mark.parametrize('reserve', ['990148691', '-990148691'])
def test_net_loans_equal_to_gross_minus_reserve_pass_whatever_the_reserve_sign(reserve):
    # ORFI 9M 2026, GRBK 9M 2026 and DRBK 2025 file 7в with a minus sign; read
    # literally, the report's 408 334, 40 648 and 160 070 m gaps are that sign.
    assert ('filing_net', '7г') not in with_loans(GROSS - 990_148_691, reserve)


def test_a_stray_net_loans_figure_is_found():
    # BRBN 2025: 7г of 74 949 m beside gross minus reserve of 24 228 071 m.
    assert ('filing_net', '7г') in with_loans(74_949_000)


def test_the_net_loans_bound_is_a_millionth_of_assets():
    # A gap below a millionth of total assets (79 m here) is rounding; above it
    # is the issuer's. Every other local bank period agrees to the thousand.
    bound = ASSETS * fc.MATERIAL
    assert ('filing_net', '7г') not in with_loans(GROSS - 990_148_691 + int(bound * 0.9))
    assert ('filing_net', '7г') in with_loans(GROSS - 990_148_691 + int(bound * 1.1))
