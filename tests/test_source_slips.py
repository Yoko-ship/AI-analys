"""A slip the filing itself disproves costs its own line, not the lines beside it."""
import pytest

from financial_columns.observations import check


def filing(end, form='F1', **amounts):
    return [{'metric_id': k, 'value': str(v), 'quality': 'valid', 'period_end': end, 'scope': 'separate', 'standard': 'NSBU',
             'source_version': 1, 'source_form': form, 'period_start': end if form == 'F1' else end[:4] + '-01-01'} for k, v in amounts.items()]


def quality(rows):
    check(rows)
    return {r['metric_id']: r['quality'] for r in rows}


# KVTS, nine months of 2026: line 780 left at nought.
KVTS = dict(total_assets='517639225.5', total_equity='265775925.36', total_liabilities='251863300.14')
# QATT, nine months of 2026: gross profit entered on the loss side.
QATT = dict(revenue=43301357, cost_of_sales=-31248477, gross_profit=-12052880, operating_expenses=-10930797, other_operating_income=661543, operating_income=1783626)


def test_it_still_refuses_a_filed_total_that_differs_and_a_balance_that_does_not_add_up():
    assert quality(filing('2026-09-30', **KVTS, total_equity_liabilities=500000000))['total_assets'] == 'blocked'
    off = {**KVTS, 'total_equity': '260000000'}  # nothing bears the assets out
    assert quality(filing('2026-09-30', **off, total_equity_liabilities=0))['total_assets'] == 'blocked'


def test_an_amount_on_the_wrong_side_is_withheld_alone():
    found = quality(filing('2026-09-30', 'F2', **QATT))
    assert found.pop('gross_profit') == 'blocked'
    assert set(found.values()) == {'warn'}


def test_a_doubled_minus_before_tax_leaves_the_net_loss():  # UZML, nine months of 2026
    found = quality(filing('2026-09-30', 'F2', profit_before_tax='373805.84', income_tax=0, other_profit_payments='-2069.3', net_income='-375875.1'))
    assert found['profit_before_tax'] == 'blocked' and found['net_income'] == 'warn'


@pytest.mark.parametrize('lines', [
    dict(profit_before_tax=100, income_tax=0, other_profit_payments=0, net_income=-100),  # either may be the wrong one
    dict(profit_before_tax=330377558, income_tax=-64278292, other_profit_payments=0, net_income=284061318),  # last year's tax repeated (UZMK 2025)
])
def test_where_no_single_sign_explains_it_every_line_is_refused(lines):
    assert set(quality(filing('2026-09-30', 'F2', **lines)).values()) == {'blocked'}


def test_a_finished_year_stays_as_it_was():
    assert quality(filing('2025-12-31', 'F2', **QATT))['revenue'] == 'blocked'
