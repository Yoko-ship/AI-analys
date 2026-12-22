"""«Наличность в кассе»: the cash the balance sheet itself totals.

The figure is the roll-up «Денежные средства, всего», which sums the till
(5000), the settlement account (5100), the foreign-currency accounts (5200) and
the other cash and equivalents (5500/5600/5700). The settlement account alone
left out everything a company keeps anywhere else: CBSK's 2026 Q3 balance holds
5 159 180 in cash, almost all of it in the till, and 5100 reads 0.

The line is found by its wording, never by its number: the joint-stock form
prints it as стр.320, the insurance form as стр.410, and a bilingual export puts
the Uzbek «Пул маблаглари, жами» in front of it. The bank and microfinance forms
have no such line; their own cash line stays with their readers.

All three filing readers (the structured-JSON reconciler, the xlsx parse and
the PDF fallback) take the line from here, so they cannot drift apart again.
"""
from __future__ import annotations

import re
from collections.abc import Iterable

# The accounts the roll-up sums, as each one's label names them.
CASH_ACCOUNT_CODES = ("(5000)", "(5100)", "(5200)", "(5500")

_TOTAL_RE = re.compile(r"денежные\s*средства\s*,?\s*всего|пул\s*маблаглари\s*,?\s*жами")


def _norm(label: object) -> str:
    return str(label or "").lower().replace("ё", "е")


def is_cash_total(label: object) -> bool:
    """True for the «Денежные средства, всего» line, on any NSBU form."""
    return bool(_TOTAL_RE.search(_norm(label)))


def is_cash_account(label: object) -> bool:
    """True for one of the accounts the roll-up sums (5000, 5100, 5200, 5500…)."""
    text = str(label or "")
    return not is_cash_total(text) and any(code in text for code in CASH_ACCOUNT_CODES)


def cash_position(total: float | None, accounts: Iterable[float | None]) -> float | None:
    """The cash a filing states at its reporting date.

    The published roll-up, unless the issuer left it blank or at nought while
    filling in the accounts under it (Openinfo jsc report 19239, 2026 Q3: total
    0, accounts 1 796 685). Then the accounts are the only figure the filing
    gives, and their sum stands in. A roll-up with no breakdown under it stands
    as filed (AGMK 2026 Q2), and a nought everywhere is a real nought.
    """
    filed = [a for a in accounts if a is not None]
    if total:
        return total
    if any(filed):
        return float(sum(filed))
    if total is not None:
        return total
    return 0.0 if filed else None
