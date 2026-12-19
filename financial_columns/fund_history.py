"""An investment fund's income statement on the Финансы tab (ТЗ v2 §4.6).

A fund files the commercial form №2, where its earnings are not «revenue»
(010 is nought): they are dividends (120), interest (130) and revaluation and
other gains (090, 140–160). Read the commercial way, ODMP showed only its
net profit and UZNF a revenue of 0. Here:

    Доходы фонда                 010 + 090 + 110   (110 = 120 + 130 + 140 + 150 + 160)
      дивиденды                  120
      проценты                   130
      переоценка и прочие        010 + 090 + 140 + 150 + 160
    Расходы фонда                −(040 + 170)
    Прибыль до налога            240
    Чистая прибыль               270

A line the filing does not carry is no figure; nothing here becomes a nought.
"""
from . import form_lines

CODES = ('010', '040', '090', '110', '120', '130', '140', '150', '160', '170', '240', '270')
LINES = {
    'fund_income': (('010', '090', '110'), ()),
    'dividend_income': (('120',), ()),
    'interest_income': (('130',), ()),
    'revaluation_other_income': (('010', '090', '140', '150', '160'), ()),
    'fund_expenses': ((), ('040', '170')),
    'profit_before_tax': (('240',), ()),
    'net_profit': (('270',), ()),
}


def _lines(amounts):
    if not any(amounts.values()):
        return {}
    out = {}
    for field, (plus, minus) in LINES.items():
        if all(code in amounts for code in plus + minus):
            out[field] = sum(amounts[c] for c in plus) - sum(amounts[c] for c in minus)
    # A detail line nought beside a non-nought total is a line not used.
    for field in ('dividend_income', 'interest_income', 'revaluation_other_income'):
        if out.get(field) == 0:
            del out[field]
    return out


def cells(issuer_id, periods):
    return form_lines.history(issuer_id, periods, lambda doc: _lines(form_lines.amounts(doc, 'F2', set(CODES))))


def series(history):
    return form_lines.series(history, derived={'fund_income', 'fund_expenses', 'revaluation_other_income'})
