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
from decimal import Decimal

from issuer_financials import period_end
from . import source_store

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


def _amounts(doc):
    scale = Decimal(doc.get('unit_scale') or 1000)
    found = {}
    if doc.get('quality') == 'blocked':
        return found
    for row in doc.get('rows', []):
        cell = row.get('current') or {}
        code = row.get('source_code')
        if row.get('source_form') == 'F2' and code in CODES and code not in found \
                and cell.get('value') is not None and cell.get('quality') in {'valid', 'warn'}:
            found[code] = Decimal(str(cell['value'])) * scale
    return found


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
    if not issuer_id or not periods:
        return {}
    filed = {doc['period_end']: _lines(_amounts(doc))
             for doc in source_store.read(issuer_id, standard='NSBU', scope='separate')}
    result = {}
    for period in periods:
        current = filed.get(period_end(period))
        if not current:
            continue
        if 'Q' in period and not period.endswith('Q1'):
            year, quarter = int(period[:4]), int(period[-1])
            earlier = filed.get(period_end(f'{year}Q{quarter - 1}'))
            if not earlier:
                continue
            current = {k: v - earlier[k] for k, v in current.items() if k in earlier}
        if current:
            result[period] = current
    return result


def series(history):
    out = {}
    for period, fields in history.items():
        for key, value in fields.items():
            entry = out.setdefault(key, {'unit': 'UZS', 'money': True, 'derived': key in {'fund_income', 'fund_expenses', 'revaluation_other_income'}, 'values': {}})
            entry['values'][period] = int(value) if value == value.to_integral_value() else float(value)
    return out
