"""A bank's non-interest and total income: one definition for every page.

Banks file currency operations gross: the gains in line 4б of non-interest
income (4е), the losses in 5б of non-interest expense (5е). HMKB 2024 filed
6 155 bn of gains against 5 497 bn of losses, so 4е read 7 587 bn beside
4 354 bn of interest income (problem report 20.12.2026 §5). The net result
4б − 5б is income when it is a gain and an expense when it is a loss (GRBK
2024), so income less expense, and every figure struck on it, is what the
form gives. The catalogue (server.catalog.issuer_model), the company page
(financial_columns.bank_history), the statement columns' margin chart
(financial_columns.derived) and the price chart's report badge
(server.company.chart_events) all read it from here.
"""

# The form's lines (BANK_PL) and the metric names the filings store gives them.
LINES = {'interest_income': '1л', 'noninterest_income': '4е', 'fx_income': '4б',
         'noninterest_expense': '5е', 'fx_expense': '5б'}
FORMULA = 'BANK_PL:1л + BANK_PL:4е − BANK_PL:4б + max(BANK_PL:4б − BANK_PL:5б, 0)'
NONINTEREST_FORMULA = 'BANK_PL:4е − BANK_PL:4б + max(BANK_PL:4б − BANK_PL:5б, 0)'
# Without usable currency lines the filed totals stand (fx_net).
GROSS_FORMULA = 'BANK_PL:1л + BANK_PL:4е'


def fx_net(*, ni, ne, gain, loss) -> dict:
    """Non-interest income (NI) and expense (NE) with currency dealing net (FX).

    Without both currency lines, or with one above its own total, the totals
    stand as filed and FX is None.
    """
    if gain is None or loss is None or ni is None or ne is None or not 0 <= gain <= ni or not 0 <= loss <= ne:
        return {'NI': ni, 'NE': ne, 'FX': None}
    fx = gain - loss
    zero = fx - fx
    return {'NI': ni - gain + max(fx, zero), 'NE': ne - loss + max(-fx, zero), 'FX': fx}


def total_income(*, interest, ni, ne, gain, loss):
    """Interest income plus non-interest income with currency dealing net."""
    noninterest = fx_net(ni=ni, ne=ne, gain=gain, loss=loss)['NI']
    if interest is None or noninterest is None:
        return None
    return interest + noninterest
