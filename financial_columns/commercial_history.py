"""A company's form №2 income statement on the Финансы tab (ТЗ v2 §4.2).

    Выручка                               010
    Себестоимость                         020 (shown as a positive cost)
    Валовая прибыль                       030 = 010 + 020
    Расходы периода                       040 (positive; the filed line, never
                                          gross less operating profit, which
                                          nets 090 in)
    Прочие доходы основной деятельности   090
    Прибыль от основной деятельности      100 = 030 + 040 + 090
    Финансовый и прочий результат         240 − 100
    Прибыль до налога                     240
    Налог на прибыль и прочие налоги      250 + 260 (positive)
    Чистая прибыль                        270 = 240 + 250 + 260

Measured on 1 626 local form №2 filings, 2015–2026: the three checks fail in
2–3% of them (a sign flipped, a digit dropped, the profit filed on 230 with
240–260 at nought); without 260 the last fails in 23%. A subtotal that does
not come out of its own lines is withheld — gross profit, operating profit,
or profit before tax with its taxes — and the period says why.
"""
from decimal import Decimal

from . import form_lines

CODES = {'010', '020', '030', '040', '090', '100', '240', '250', '260', '270'}
TOLERANCE = Decimal('0.01')
# subtotal: (its lines, the page fields it carries when it holds)
SIGNED_COSTS = {'020': 'cost_of_sales', '040': 'operating_expenses'}
CHECKS = {
    '030': (('010', '020'), ('gross_profit',)),
    '100': (('030', '040', '090'), ('operating_income',)),
    '270': (('240', '250', '260'), ('profit_before_tax', 'income_tax')),
}


def _holds(amounts, total, parts):
    if total not in amounts or any(p not in amounts for p in parts):
        return None
    got, expected = amounts[total], sum(amounts[p] for p in parts)
    return abs(got - expected) <= TOLERANCE * max(abs(got), abs(expected)) + 2000


def _lines(doc):
    a = form_lines.amounts(doc, 'F2', CODES)
    if not any(a.values()):
        return {}
    failed = {field for total, (parts, fields) in CHECKS.items() if _holds(a, total, parts) is False for field in fields}
    held = {total for total, (parts, _) in CHECKS.items() if _holds(a, total, parts)}
    # Form №2 files its costs negative (none of the local filings breaks this).
    failed |= {field for code, field in SIGNED_COSTS.items() if a.get(code, 0) > 0}
    confirmed = ({'cost_of_sales'} if '030' in held else set()) \
        | ({'other_operating_income', 'operating_expenses'} if '100' in held else set()) \
        | ({'profit_before_tax', 'income_tax'} if '270' in held else set()) \
        | ({'finance_other_result'} if {'100', '270'} <= held else set())
    out = {}
    if '020' in a and 'cost_of_sales' not in failed:
        out['cost_of_sales'] = -a['020']
    if '040' in a and 'operating_expenses' not in failed:
        out['operating_expenses'] = -a['040']
    if '090' in a:
        out['other_operating_income'] = a['090']
    if 'profit_before_tax' not in failed and {'240', '250', '260'} <= a.keys():
        out['profit_before_tax'] = a['240']
        out['income_tax'] = -(a['250'] + a['260'])
        if '100' in a and 'operating_income' not in failed:
            out['finance_other_result'] = a['240'] - a['100']
    if failed:
        out['_failed'] = frozenset(failed)
    out['_confirmed'] = frozenset(confirmed)
    # Every subtotal comes out of its own lines: the form is its own witness.
    if not failed and len(held) == len(CHECKS):
        out['_adds_up'] = True
    return out


# The page's row of each line and the sign it is shown with.
SHOWN_AS = {'010': ('net_revenue', 1), '020': ('cost_of_sales', -1), '030': ('gross_profit', 1), '040': ('operating_expenses', -1),
            '090': ('other_operating_income', 1), '100': ('operating_income', 1), '240': ('profit_before_tax', 1), '270': ('net_profit', 1)}


def _stated(doc):
    a, fixed = form_lines.amounts(doc, 'F2', set(SHOWN_AS)), {}
    for row in doc.get('rows', []):
        cell = row.get('current') or {}
        if row.get('source_form') == 'F2' and row.get('source_code') in a and cell.get('filed_value') is not None:
            fixed[row['source_code']] = cell.get('filed_reason')
            a[row['source_code']] = Decimal(str(cell['filed_value'])) * Decimal(doc.get('unit_scale') or 1000)
    # A key with «_» is a set of names (form_lines.history): the reason goes with the field's.
    return {**{SHOWN_AS[c][0]: v * SHOWN_AS[c][1] for c, v in a.items()},
            '_corrected': frozenset((SHOWN_AS[c][0], why) for c, why in fixed.items())}


def corrections(issuer_id, periods):
    """[{period, field, filed, reason}]: the amounts the filings give where a
    line of theirs was corrected (line_fixes), a quarter's as they would strike it."""
    history = form_lines.history(issuer_id, periods, _stated, template={'industry', 'financial'})
    return [{'period': period, 'field': field, 'filed': int(fields[field]), 'reason': why}
            for period, fields in history.items() for field, why in sorted(fields.get('_corrected') or (), key=str) if field in fields]


HEADLINES = {'net_revenue': '010', 'gross_profit': '030', 'operating_income': '100', 'net_profit': '270'}


def _headlines(doc):
    a = form_lines.amounts(doc, 'F2', set(HEADLINES.values()))
    return {field: a[code] for field, code in HEADLINES.items() if code in a}


def headlines(issuer_id, periods):
    """Per period, the headline figures as this form №2 files them, to tell a
    column whose headline came from another filing."""
    return form_lines.history(issuer_id, periods, _headlines, template={'industry', 'financial'})


def disagreeing(headlines_, served):
    """period → headline fields whose served figure is not its form №2 line."""
    out = {}
    for period, lines in headlines_.items():
        for field, filed in lines.items():
            value = ((served.get(field) or {}).get('values') or {}).get(period)
            if value is not None and abs(Decimal(str(value)) - filed) > TOLERANCE * abs(filed) + 2000:
                out.setdefault(period, []).append(field)
    return out


def cells(issuer_id, periods):
    """Per period, the added lines in UZS and the subtotals that failed."""
    return form_lines.history(issuer_id, periods, _lines, template={'industry', 'financial'})


def series(history):
    return form_lines.series(history, derived={'finance_other_result'})


def failed_periods(history):
    return {p: sorted(f['_failed']) for p, f in history.items() if f.get('_failed')}
