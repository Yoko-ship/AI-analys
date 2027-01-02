"""A bank's balance lines at each quarter end, as the catalogue reads them.

The catalogue reads a filing by its form (`financial_columns`) and checks the
lines against each other (`issuer_model.bank_checked`). A text that takes them
from the workbook itself names other amounts: Turonbank's nine months of 2026
stand in two parts, one per column, and the last column alone is half the loans.
"""
from __future__ import annotations

from typing import Any

from catalogue.read_batch import scope as read_scope
from financial_columns.service import load
from server.catalog import issuer_forms, issuer_model as m, issuer_twelve
from server.catalog.table_rows import _values

# The report's fields and the lines of the form they are filed on.
FILED = {
    'cash': 'BANK_BS:1', 'central_bank_balances': 'BANK_BS:2', 'due_from_banks': 'BANK_BS:3', 'total_assets': 'BANK_BS:14',
    'demand_deposits': 'BANK_BS:15', 'savings_deposits': 'BANK_BS:16', 'term_deposits': 'BANK_BS:17',
    'share_capital': 'BANK_BS:26', 'additional_capital': 'BANK_BS:27', 'retained_earnings': 'BANK_BS:29',
}
NET_LOANS, LOAN_PARTS = 'BANK_BS:7г', 'BANK_BS:7а+7б-7в'


def balances(ticker: str, *, from_year: int) -> dict[str, dict[str, dict[str, Any]]]:
    """{day: {field: {'value': thousands of sum | None, 'line': line of the form}}}.

    Only days whose balance adds up are here. None is a line the catalogue
    leaves out of such a balance: it is not known, which is not nought."""
    with read_scope():
        table = load(ticker, view='full', freq='quarter', form='NSBU', scope='separate',
                     include_sources=False, include_ratios=False, from_year=from_year)
    own = table.get('template')
    if not own or issuer_forms.drawn_kind(own) != 'bank':
        return {}
    co, _ = issuer_twelve._quarters(ticker, own, 'bank', table)
    filed = issuer_forms.as_drawn(own, _values(table, set(FILED.values()))[0])
    out = {}
    for i, (day, held) in enumerate(zip(co.grid['keys'], m.bank_checked(co))):
        if not held['bal']:
            continue
        out[day] = {field: {'value': (filed.get(line) or {}).get(f'asof:{day}'), 'line': line} for field, line in FILED.items()}
        out[day].update(
            loan_portfolio={'value': _thousands(held['NL']), 'line': NET_LOANS if held['NL'] == co.g('NL', i) else LOAN_PARTS},
            loan_reserves={'value': _thousands(held['RES']), 'line': 'BANK_BS:7в'},
            customer_funds={'value': _thousands(held['DEP']), 'line': 'BANK_BS:15+16+17'})
    return out


def _thousands(millions: float | None) -> float | None:
    """The page counts in millions; a filing's thousands have two decimals at most."""
    return None if millions is None else round(millions / m.THOUSAND_TO_BASE, 2)
