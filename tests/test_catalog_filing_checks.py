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


def test_m_k_leasing_nine_months_2026_cash_is_five_million_above_its_lines():
    """§6, the real filing: M K Leasing (Openinfo organisation 944, bonds
    MKLS3B2; not in the local catalogue, report 19091 read from Openinfo).
    Form 1 line 320 is 42 616 185 thousand, lines 330–360 add up to 42 611 185;
    the 2 thousand its opening liabilities miss line 780 by is rounding."""
    got = found('MKLS_2026-09-30')
    cash = got[('filing_sum', 'F1', 'current', '320')]
    assert (cash['filed'], cash['computed'], cash['parts']) == (42_616_185, 42_611_185, ['330', '340', '350', '360'])
    assert ('filing_sum', 'F1', 'previous', '780') not in got


def test_form_2_profit_before_tax_is_held_to_its_signed_formula():
    """Form 2 prints line 240 as «стр.220+/-230»; the «+/-» kept the formula
    from being read, so line 240 was never checked. Biokimyo 2024 files 240
    at 38 215 481 thousand beside 220 at 53 585 360 and nothing in 230 — its
    220 repeats the previous year's figure to the thousand."""
    pretax = found('BIOK_2024-12-31')[('filing_sum', 'F2', 'current', '240')]
    assert (pretax['filed'], pretax['computed'], pretax['parts']) == (38_215_481, 53_585_360, ['220', '230'])


def test_an_insurers_arithmetic_is_judged_against_its_total_assets():
    """The insurer's total assets are line 490; the scale was read from line
    400, which an insurer leaves at nought, so no insurer's filing was judged.
    Kafolat 2025, opening column: insurance income (line 010) 360 552 914
    thousand where its lines 011–019 add up to 460 552 934."""
    got = found('KFSK_2025-12-31')
    income = got[('filing_sum', 'INSURANCE_PL', 'previous', '010')]
    assert income['filed'] == pytest.approx(360_552_913.6) and income['computed'] == pytest.approx(460_552_933.6)
    assert fc.TOTAL_ASSETS == {'BANK_BS': '14', 'F1': '400', 'INSURANCE_BS': '490'}


def test_alskom_reserve_changes_are_revenue_by_the_insurers_form_and_agree_with_its_balance():
    """§6, Alskom's nine months of 2026: +32 124 m of reserve changes in its
    revenue. The insurer's form defines line 010 as 011 − 012 + 013 ± 014 … ± 018
    + 019: premiums earned, the reserve changes included; the site's revenue
    is line 060 (010 + 020 … 050), as the form has it. The changes match the
    balance: net reserves (line 720) fell from 169 295 201 to 137 171 019
    thousand, 32 124 183 released. Nothing in the filing contradicts itself."""
    rows = {(r['source_form'], r['source_code']): r for r in doc('ALSM_2026-09-30')['rows']}

    def v(form, code, column='current'):
        return float(rows[(form, code)][column]['value'])
    changes = sum(v('INSURANCE_PL', c) for c in ('014', '015', '016', '017', '018'))
    assert changes == pytest.approx(32_124_182.64, abs=0.01)
    assert changes == pytest.approx(v('INSURANCE_BS', '720', 'previous') - v('INSURANCE_BS', '720'), abs=0.01)
    assert changes / v('INSURANCE_PL', '060') == pytest.approx(0.148, abs=0.001)
    assert [f for f in fc.check_filing(doc('ALSM_2026-09-30')) if f['form'] == 'INSURANCE_PL'] == []


def disclosed(name):
    return {(f['form'], f['line']): f for f in fc.check_disclosure(doc(name))}


def test_a_catch_all_line_holding_most_of_its_total_is_a_disclosure_warning():
    """§6: Biokimyo's «Прочие операционные расходы» (form 2 line 070) are
    7 706 m of 11 938 m of period expenses (line 040), 65%, with no breakdown."""
    got = disclosed('BIOK_2026-09-30')
    assert set(got) == {('F2', '070')}
    other = got[('F2', '070')]
    assert (other['code'], other['total'], other['filed'], other['base']) == ('filing_catch_all', '040', -7_706_093, -11_938_178)
    assert other['pct'] == pytest.approx(64.55, abs=0.01)


def test_other_operating_income_a_tenth_of_revenue_is_a_disclosure_warning():
    """§6: M K Leasing's «Прочие доходы от основной деятельности» (line 090),
    19 970 m beside 181 780 m of revenue (line 010), 11%, in one line. Line 090
    is no part of a sum: it is measured against revenue."""
    got = disclosed('MKLS_2026-09-30')
    other = got[('F2', '090')]
    assert (other['total'], other['filed'], other['base']) == ('010', 19_970_244, 181_780_147)
    assert other['pct'] == pytest.approx(10.99, abs=0.01)


@pytest.mark.parametrize('name, why', [
    # Alskom: other operating expenses 6% of its operating expenses, other income 7% of revenue.
    ('ALSM_2026-09-30', 'small shares'),
    # Janubsanoatmontaj 2024: other finance costs are all of line 170, 0.6% of total assets.
    ('JASM_2024-12-31', 'immaterial'),
    # Trastbank's «другие» lines are small parts of their totals.
    ('TRSB_2026-09-30', 'bank'),
])
def test_a_small_or_immaterial_catch_all_line_is_left_alone(name, why):
    got = disclosed(name)
    assert ('F2', '210') not in got and ('INSURANCE_PL', '120') not in got and ('INSURANCE_PL', '140') not in got, why
    if why != 'immaterial':
        assert got == {}, why


def test_a_banks_other_noninterest_income_holding_most_of_its_total_is_a_disclosure_warning():
    """Review of 21.12.2026: SQBN's nine months of 2026 put 9 553 bn of its
    11 913 bn of non-interest income (line 4е) in line 4д «Другие
    беспроцентные доходы», 80%, with no breakdown. A bank's form prints no
    formulas; its sums are the form's own (BANK_SUMS). SQBN files that
    period's balance in the second column and nought in the first, so the
    filing's total assets are read from whichever column holds them."""
    got = disclosed('SQBN_2026-09-30')
    assert set(got) == {('BANK_PL', '4д')}
    other = got[('BANK_PL', '4д')]
    assert (other['code'], other['total'], other['filed'], other['base']) == ('filing_catch_all', '4е', 9_552_876_459, 11_912_927_732)
    assert (other['metric'], other['total_metric']) == ('other_noninterest_income', 'noninterest_income')
    assert other['pct'] == pytest.approx(80.19, abs=0.01)


def test_a_disclosure_warning_is_shown_beside_the_issuers_errors_but_is_not_one():
    grid = issuer_model.build_grid(['2024', '2025', 'asof:2026-09-30'])
    entries = fc.dq_entries(grid, [doc('BIOK_2026-09-30')])
    note = next(e for e in entries if e['code'] == 'filing_catch_all')
    assert (note['row'], note['lvl'], note['src'], note['y']) == ('filing', 'info', 'issuer', grid['index']['asof:2026-09-30'])
    # Amounts in millions, as every amount of the page's checks; the share stays a percentage.
    assert note['args']['filed'] == pytest.approx(-7_706.093) and note['args']['base'] == pytest.approx(-11_938.178)
    assert note['args']['pct'] == pytest.approx(64.55, abs=0.01)
    assert all(e['lvl'] == 'warn' for e in entries if e['code'] != 'filing_catch_all')


def test_a_closing_balance_filed_in_the_left_column_is_judged_as_the_periods_own(monkeypatch, tmp_path):
    """SQBN's nine months of 2026 file the 30.09 balance in the form's left
    column and nought in the right one; the statement layer reads it as the
    period's balance (observations._bank_column_plan). Its line 25, 91 220 bn
    against 79 971 bn of lines 15–24, is the issuer's error at 30.09, not one
    of the «на начало периода» column (review of 21.12.2026)."""
    from catalogue.storage import get_catalog_conn
    from financial_columns import source_store
    monkeypatch.setenv('CATALOG_DB_PATH', str(tmp_path / 'catalog.db'))
    with get_catalog_conn() as conn:
        conn.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES ('SQBN','Uzsanoatqurilishbank','sqbn')")
    for name, year, quarter in (('sqbn_2025_bank_form.json', 2025, 0), ('sqbn_2026q3_bank_form.json', 2026, 3)):
        book = json.loads((Path(__file__).parent / 'fixtures' / 'openinfo' / name).read_text(encoding='utf-8'))
        source_store.record_nsbu(ticker='SQBN', issuer_id='sqbn', year=year, quarter=quarter, template='bank',
                                 data={'ok': True, 'income': book, 'balance': book},
                                 urls={'excel_url': book['source_url'], 'published_at': '2026-10-12'})
    grid = issuer_model.build_grid(['2025', 'asof:2026-09-30'])
    nine = [e for e in fc.for_issuer('SQBN', grid) if e['args']['period'] == 'asof:2026-09-30' and e['args'].get('form') == 'BANK_BS']
    gap = next(e for e in nine if e['code'] == 'filing_sum' and e['args']['line'] == '25')
    assert (gap['lvl'], gap['src'], gap['y'], gap['args']['col']) == ('warn', 'issuer', grid['index']['asof:2026-09-30'], 'current')
    assert (gap['args']['filed'], gap['args']['computed']) == (pytest.approx(91_220_068.501), pytest.approx(79_970_999.655))
    # No finding of this filing is put in a column it did not fill.
    assert all(e['args']['col'] == 'current' for e in nine), nine
