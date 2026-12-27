"""A bank's total income: one definition for every page.

Total income is what the form files: interest income (1л) plus non-interest
income (4е). The customer's specification of 19.12.2026 sets it, with the
figures it is accepted by (Agrobank 9M 2026: 29 213 bn; SQB 2025: 17 828 bn),
and tests/test_bank_income_definition.py holds them. Changing it is the
customer's decision.

Banks file currency operations gross: the gains in line 4б of 4е, the losses
in 5б of non-interest expense (5е). HMKB 2024 filed 6 155 bn of gains against
5 497 bn of losses. The net result (`fx_result`) is therefore shown beside the
totals and changes neither of them. The catalogue (server.catalog.issuer_model),
the company page (financial_columns.bank_history), the statement columns'
margin chart (financial_columns.derived) and the price chart's report badge
(server.company.chart_events) all read it from here.
"""

# Total income's lines (BANK_PL) and the metric names the filings store gives them.
LINES = {'interest_income': '1л', 'noninterest_income': '4е'}
FORMULA = 'BANK_PL:1л + BANK_PL:4е'


def total_income(*, interest, noninterest):
    """Interest income plus non-interest income; None without either."""
    if interest is None or noninterest is None:
        return None
    return interest + noninterest


def fx_result(*, ni, ne, gain, loss):
    """The net result of currency dealing, 4б − 5б. None without both lines, or
    with one above the non-interest total (NI, NE) it is part of."""
    if gain is None or loss is None or ni is None or ne is None or not 0 <= gain <= ni or not 0 <= loss <= ne:
        return None
    return gain - loss
