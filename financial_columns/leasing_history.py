"""A leasing company's income statement on the Финансы tab (ТЗ v2 §4.4).

A lessor borrows to lease: its interest (form №2 стр.180) is what its revenue
costs, not a finance item after the operating line. Read the commercial way,
UZAL 2025 showed an operating margin of 82% beside a net margin of 4%. Here
the interest comes right under revenue:

    Чистый доход от лизинга = 010 + 180     (180 is filed with a minus)
    Операционная прибыль    = 100 + 180
    Операционная маржа      = (100 + 180) ÷ 010

Amounts are in the form's thousands of UZS × unit scale, returned in UZS. A
quarter is its three months: the running total less the previous quarter's.
"""
from decimal import Decimal

from issuer_financials import period_end
from . import source_store

CODES = ('010', '100', '180')
# A margin beyond ±1000% is a near-nought revenue, not a margin (UZML).
MARGIN_LIMIT = Decimal(1000)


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


def _funded(amounts):
    """A filing that states its interest: стр.180 below nought beside revenue.
    A nought 180 is a line left blank (UZAL Q1 2026), not a free loan book."""
    return amounts.get('180') is not None and amounts['180'] < 0 and bool(amounts.get('010'))


def _period_amounts(filed, period):
    end = period_end(period)
    current = filed.get(end)
    if current is None or 'Q' not in period or period.endswith('Q1'):
        return current
    year, quarter = int(period[:4]), int(period[-1])
    earlier = filed.get(period_end(f'{year}Q{quarter - 1}'))
    if earlier is None or not _funded(earlier):
        return None
    return {code: current[code] - earlier[code] for code in current if code in earlier}


def cells(issuer_id, periods):
    """Per period: interest_expense, net_leasing_income, operating_income and
    operating_margin, in UZS (the margin in percent)."""
    if not issuer_id or not periods:
        return {}
    filed = {doc['period_end']: _amounts(doc)
             for doc in source_store.read(issuer_id, standard='NSBU', scope='separate')}
    result = {}
    for period in periods:
        amounts = _period_amounts(filed, period)
        if not amounts or not _funded(filed.get(period_end(period)) or {}) or amounts.get('180') is None \
                or not amounts.get('010') or amounts['010'] <= 0:
            continue
        revenue, interest = amounts['010'], amounts['180']
        row = {'interest_expense': -interest, 'net_leasing_income': revenue + interest}
        if amounts.get('100') is not None:
            row['operating_income'] = amounts['100'] + interest
            margin = (amounts['100'] + interest) / revenue * 100
            if abs(margin) <= MARGIN_LIMIT:
                row['operating_margin'] = margin
        result[period] = row
    return result


def series(history):
    out = {}
    for period, fields in history.items():
        for key, value in fields.items():
            money = key != 'operating_margin'
            entry = out.setdefault(key, {'unit': 'UZS' if money else '%', 'money': money, 'derived': True, 'values': {}})
            entry['values'][period] = int(value) if money and value == value.to_integral_value() else float(value)
    return out
