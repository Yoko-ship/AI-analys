"""Field units and data contracts shared by catalogue readers and collectors."""
from __future__ import annotations

import catalogue.codecs as catalogue_codecs


_MIN_PLAUSIBLE = 10_000


_FIN_FIELDS = ("revenue", "gross_profit", "cash", "total_liabilities", "net_income",

               "operating_income", "operating_expenses", "total_assets", "total_equity")


_FIN_CURRENT_FIELDS = ("current_assets", "current_liabilities", "inventories")


_RATIO_FIELDS = ("roe", "roa", "net_profit_margin", "debt_to_equity", "current_ratio",
                 "quick_ratio", "debt_ratio", "total_asset_turnover",
                 "return_to_capital_employed", "total_equity", "total_assets")


NSBU_THOUSANDS_UZS = 1000.0


_IFRS_BANK_FIELDS = ("interest_income", "interest_expense")


# Every income line of the commercial form №2 (стр.010+090+110): the top line
# of an investment fund or holding, which sells nothing (catalogue.parsing).
_FIN_INCOME_FIELDS = ("total_income",)

FIN_MONEY_FIELDS = (_FIN_FIELDS + ("noninterest_income",) + _FIN_CURRENT_FIELDS + _IFRS_BANK_FIELDS
                    + _FIN_INCOME_FIELDS)


# What every financials push sends for a period (the admin push contract,
# /api/admin/financials): the money fields, the organisation's form and the
# filed-balance block, which carries the stated passive total the balance is
# held to. The latest-filing push and every backfill build the row here, so
# no push can leave a key out.
PUSH_KEYS = (*FIN_MONEY_FIELDS, "org_type", "balance")


def push_row(ticker, year, quarter, values):
    """One period's row for the financials push, from a parse's values."""
    return {"ticker": ticker, "year": year, "quarter": quarter, **{k: values.get(k) for k in PUSH_KEYS}}


RATIO_MONEY_FIELDS = ("total_equity", "total_assets")


# The lines a filed statement is judged by, in thousands of UZS.
FILING_MONEY_KEYS = (
    "revenue", "net_income", "total_assets", "total_equity", "total_liabilities",
    "gross_profit", "operating_income", "operating_expenses", "cash",
)


def filing_problem(values: dict | None) -> dict | None:
    """Why a parsed filing carries no usable statement, or None when it does.

    Three shapes, each seen on openinfo (docs/catalog-terminal/02-data.md,
    R-D1): every line nought (UZNGP's 2024/2025 workbooks, KSCM 2021); a
    balance whose total is nought or negative (SQBN's 2024 annual states
    «Итого активов 0»); and the form's line numbers typed into the amount
    column (the same SQBN filing: «Итого процентных доходов 1», «Чистая
    прибыль 13»; UZNGP 2021–2023: 10, 270, 400) — every amount below the
    plausibility floor. The same rule judges a filing when it is loaded and a
    stored row when it is read, so the two can never disagree.
    """
    if not values:
        return {"code": "missing"}
    money = [catalogue_codecs._financials_num(values.get(key)) for key in FILING_MONEY_KEYS]
    money = [value for value in money if value is not None]
    if not money or not any(money):
        return {"code": "empty_filing"}
    assets = catalogue_codecs._financials_num(values.get("total_assets"))
    if assets is not None and assets <= 0:
        return {"code": "no_balance"}
    if max(abs(value) for value in money) < _MIN_PLAUSIBLE:
        return {"code": "implausible_scale"}
    return None


def balance_mismatch(assets, equity, liabilities) -> bool:
    """Total assets disagree with equity + liabilities beyond line rounding.

    The tolerance is the statement table's (financial_columns.observations,
    0.1% of the larger side): lines are rounded one by one, so a bank's −28
    million UZS on 4.36 trillion (GRBK 2025) is rounding, while BIOK's 2024
    annual — 2023's assets beside 2024's funding, 31% apart — is not. A side
    that is not stated is not judged.
    """
    from financial_columns.observations import RECONCILIATION_RELATIVE_LIMIT

    if assets is None or equity is None or liabilities is None:
        return False
    funding = equity + liabilities
    return abs(assets - funding) > float(RECONCILIATION_RELATIVE_LIMIT) * max(abs(assets), abs(funding))


# From this share of the assets a balance is wrong, not rounded: the auditor's
# and the catalogue's bound, and since 27.12.2026 of every page that hides one.
BALANCE_REFUSED_FROM = 0.01


def balance_refused(assets, equity, liabilities) -> bool:
    """Whether a balance disagrees enough to be withheld from readers. Finer
    disagreements (ORGS 0.2%, NGQS 0.7%) are shown as filed; `balance_mismatch`
    stays the bound for settling one filing by another."""
    if assets is None or equity is None or liabilities is None:
        return False
    return abs(assets - equity - liabilities) > BALANCE_REFUSED_FROM * abs(assets)


def passive_asset_total(assets, liabilities, equity, passive):
    """A bank balance's asset total where «14. Итого активов» is blank or nought.

    The bank form ties its two sides: «31. Итого обязательств и собственного
    капитала» = «25. Итого обязательств» + «30. Итого собственного капитала»,
    and line 14 states the same amount. TNBN's 2017 annual (to_pdf7696) types
    its asset total a row too high, into «13. Другие активы», and leaves 14 at
    0 while 25 + 30 = 1 195 931 408 + 368 869 364 = 31 = 1 564 800 772: the
    balance is stated, one cell is misplaced. Line 31 stands in only where
    both sections are filled and add up to it within line rounding
    (balance_mismatch). GRBK's 2024 annual (to_pdf25104) moves its
    liabilities total a row up as well — 25 is 0, so 25 + 30 = 546 908 188 is
    not 31 = 1 941 579 982 — and settles nothing. A stated line 14 is never
    replaced: one that disagrees is a contradiction, not a blank. The same
    rule as form №1's 780 for a nought line 400 (catalogue.parsing).
    """
    if assets is not None and assets > 0:
        return None
    if passive is None or passive <= 0 or liabilities is None or liabilities <= 0 or not equity:
        return None
    if balance_mismatch(passive, equity, liabilities):
        return None
    return passive


# The balance lines a filing's «Итого активов 0» leaves without a figure.
UNFILLED_BALANCE_KEYS = ("total_assets", "total_equity", "equity", "total_liabilities", "cash",
                      "current_assets", "current_liabilities", "inventories")


def usable_filing(values: dict | None) -> tuple[dict, dict | None]:
    """A filing's figures with what it does not state removed, and why.

    No usable statement at all: every amount goes. A nought balance beside a
    real income statement (ORGS 2025, TNBN 2017): the income lines stand and
    the balance is a gap, not a company with nothing on it. Measured on every
    period production serves (2026-10-17): the smallest real filing states
    20 682 thousand UZS, the junk ones 777 and 918, so the 10 000 floor has
    room on both sides.
    """
    values = dict(values or {})
    problem = filing_problem(values)
    if not problem or problem["code"] == "missing":
        return values, None
    keys = UNFILLED_BALANCE_KEYS if problem["code"] == "no_balance" else FIN_MONEY_FIELDS + ("equity",)
    for key in keys:
        if key in values:
            values[key] = None
    return values, problem


BALANCE_MONEY_KEYS = catalogue_codecs._BALANCE_KEYS


FACT_MONEY_FIELDS = ("net_revenue", "net_profit", "total_assets", "total_liabilities",
                     "total_equity")


FACT_PERCENT_FIELDS = ("roe", "roa", "debt_ratio")


FACT_SHARE_FIELDS = ()
