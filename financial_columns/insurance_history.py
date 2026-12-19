"""An insurer's income statement on the Финансы tab (ТЗ v2 §4.3).

The insurance form (INSURANCE_PL) earns twice: on underwriting (080 = 060 +
070) and on its float — other operating income (140), finance income (160),
finance cost (220) and extraordinary items (280). Only the first reached the
page, so underwriting looked loss-making and profit came from nowhere
(UZINP 2025: 97 bn of investment income missing beside 64 bn before tax).

    Страховые премии                  011
    Заработанные премии               060
    Результат от страхования          080
    Расходы периода                   090 (shown as a positive cost)
    Инвестиционный и прочий доход     140 + 160 + 220 + 280
    Прибыль до налога                 290 = 080 + 090 + the line above
    Чистая прибыль                    320

Only the top-level lines are summed: «every line between 090 and 290» would
count 110–130 inside 090 and 170–210 inside 160 a second time. When 290 does
not come out of its parts (1%), the investment line is withheld.
"""
from decimal import Decimal

from . import form_lines

LINES = {'premiums_written': ('011',), 'net_revenue': ('060',), 'insurance_result': ('080',),
         'operating_expenses': ('090',), 'investment_other_income': ('140', '160', '220', '280'),
         'profit_before_tax': ('290',), 'net_profit': ('320',)}
CODES = {code for codes in LINES.values() for code in codes}
CHECK_TOLERANCE = Decimal('0.01')


def _lines(amounts):
    """The page's lines from one filing's amounts, investment withheld when 290
    does not come out of 080 + 090 + it."""
    out = {}
    for field, codes in LINES.items():
        if all(code in amounts for code in codes):
            out[field] = sum(amounts[code] for code in codes)
    if 'operating_expenses' in out:
        out['operating_expenses'] = -out['operating_expenses']
    if {'insurance_result', 'investment_other_income', 'profit_before_tax'} <= out.keys() and '090' in amounts:
        expected = out['insurance_result'] + amounts['090'] + out['investment_other_income']
        got = out['profit_before_tax']
        if abs(got - expected) > CHECK_TOLERANCE * max(abs(got), abs(expected)) + 1000:
            del out['investment_other_income']
            out['_failed'] = frozenset({'investment_other_income'})
    return out


def cells(issuer_id, periods):
    """Per period, the insurer's lines in UZS; a quarter is its three months."""
    return form_lines.history(issuer_id, periods, lambda doc: _lines(form_lines.amounts(doc, 'INSURANCE_PL', CODES)),
                              template={'insurance'})


def series(history):
    return form_lines.series(history, derived={'investment_other_income'})


def failed_periods(history):
    return form_lines.flagged(history, '_failed')
