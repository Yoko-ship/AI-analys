"""One issuer's filed lines of one statement form, per page period.

The sector income statements (insurance, fund, commercial form №2) each read a
handful of codes straight from the stored form. The filings are cumulative
from January, so a quarter is its filing less the one before; an annual or a
first quarter is the filing itself.
"""
from decimal import Decimal

from issuer_financials import period_end
from . import source_store


def amounts(doc, form, codes):
    """code → amount in UZS for the codes one filing carries; a blocked filing
    carries none."""
    scale = Decimal(doc.get('unit_scale') or 1000)
    found = {}
    if doc.get('quality') == 'blocked':
        return found
    for row in doc.get('rows', []):
        cell = row.get('current') or {}
        code = row.get('source_code')
        if row.get('source_form') == form and code in codes and code not in found \
                and cell.get('value') is not None and cell.get('quality') in {'valid', 'warn'}:
            found[code] = Decimal(str(cell['value'])) * scale
    return found


def history(issuer_id, periods, lines, *, template=None):
    """period → the dict ``lines(doc)`` returns for it. A key starting with «_»
    is a set of field names, not differenced: «_failed» carries over to a
    quarter when either filing raised it, «_confirmed» only when both did. One
    that is True («_adds_up») holds for a quarter when it holds for both."""
    if not issuer_id or not periods:
        return {}
    filed = {doc['period_end']: lines(doc)
             for doc in source_store.read(issuer_id, standard='NSBU', scope='separate')
             if template is None or doc.get('template') in template}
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
            flags = {k: (earlier.get(k, frozenset()) & v if k == '_confirmed' else earlier.get(k, frozenset()) | v)
                     for k, v in current.items() if k.startswith('_') and v is not True}
            flags |= {k: v for k, v in earlier.items() if k.startswith('_') and v is not True and k not in flags and k != '_confirmed'}
            flags |= {k: True for k, v in current.items() if k.startswith('_') and v is True and earlier.get(k) is True}
            current = {k: v - earlier[k] for k, v in current.items()
                       if not k.startswith('_') and k in earlier} | flags
        if any(not k.startswith('_') for k in current):
            result[period] = current
    return result


def series(history_, derived=()):
    out = {}
    for period, fields in history_.items():
        for key, value in fields.items():
            if key.startswith('_'):
                continue
            entry = out.setdefault(key, {'unit': 'UZS', 'money': True, 'derived': key in derived, 'values': {}})
            entry['values'][period] = int(value) if value == value.to_integral_value() else float(value)
            if key in fields.get('_confirmed', ()):
                # A nought its own statement's arithmetic confirms is a figure.
                entry.setdefault('confirmed', []).append(period)
    return out


def flagged(history_, flag):
    return sorted(p for p, fields in history_.items() if fields.get(flag))
