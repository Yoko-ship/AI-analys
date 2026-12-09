"""Explicit source-form arithmetic, retaining every input and its provenance."""
from collections import defaultdict
from decimal import Decimal

from .matrix import choose
from .periods import CONTEXT


def _cash_flow_ebitda_inputs(rows):
    """Pair operating profit with the full D&A addback from the same filing."""
    if not rows[0].get('source_version'):
        return []
    profit = []
    addbacks = []
    for row in rows:
        form, metric = row.get('source_form'), row.get('metric_id')
        if form == 'PL':
            if metric == 'depreciation_amortization':
                # The investor statement already uses the directly filed charge.
                return []
            if metric in {'discontinued_operations_profit', 'profit_discontinued_operations'}:
                if row.get('value') is None or Decimal(row['value']) != 0:
                    return []
            if metric == 'operating_income':
                profit.append(row)
        elif form == 'CF' and metric == 'depreciation_amortization_cf':
            if row.get('value') is None or Decimal(row['value']) < 0:
                return []
            addbacks.append(row)
    inputs = profit + addbacks
    units = {(r.get('currency'), r.get('unit_scale')) for r in inputs}
    if not profit or not addbacks or len(units) != 1:
        return []
    if any(r.get('unit') != 'UZS_thousand' or not r.get('currency') or not r.get('unit_scale') for r in inputs):
        return []
    return inputs


def _bank_fx_terms(income):
    """Accept a two-part foreign exchange result from one bank income statement."""
    if not income[0].get('source_version') or income[0].get('kind') != 'flow':
        return []
    fx = {r['metric_id'] for r in income
          if (r.get('metric_id') or '').startswith(('fx_', 'net_fx_', 'foreign_exchange_'))}
    dealing = fx & {'fx_dealing', 'fx_dealing_income'}
    translation = fx & {'fx_translation', 'fx_revaluation'}
    # A filed total or a third FX line makes a two-component calculation unnecessary or incomplete.
    if len(fx) != 2 or len(dealing) != 1 or len(translation) != 1:
        return []
    units = {(r.get('unit'), r.get('currency'), r.get('unit_scale'))
             for r in income if r.get('metric_id') in fx}
    if len(units) != 1:
        return []
    unit, currency, scale = units.pop()
    if unit != 'UZS_thousand' or not currency or not scale:
        return []
    return [(dealing.pop(), 1), (translation.pop(), 1)]


def _comprehensive_income_inputs(rows):
    # A subtotal for continuing operations or an amount attributable to owners
    # is not comparable to total comprehensive income for the reporting entity.
    from .ifrs import metric
    parts = [r for r in rows if r.get('source_form') == 'PL'
             and r.get('metric_id') in {'net_income', 'comprehensive_income'}]
    if {r['metric_id'] for r in parts} != {'net_income', 'comprehensive_income'}:
        return []
    first = parts[0]
    if (first.get('kind') != 'flow' or first.get('unit') != 'UZS_thousand'
            or not all(first.get(k) for k in ('source_version', 'source_url', 'unit_scale', 'currency'))):
        return []
    for row in parts:
        if (row.get('raw_value') is None or metric(row.get('raw_label') or '', 'PL') != row['metric_id']
                or any(row.get(k) != first.get(k) for k in ('unit', 'currency', 'unit_scale', 'fx', 'source_url'))):
            return []
    return parts


def _filed_pair(rows, form, fields, *, per_maturity=False):
    from .ifrs import metric

    parts = []
    for field in fields:
        candidates = [r for r in rows if r.get('source_form') == form and r.get('metric_id') == field]
        if len(candidates) != 1:
            return []
        part = candidates[0]
        caption = metric(part.get('raw_label') or '', form)
        # The reviewed balance-sheet row can carry maturity from its section heading.
        if caption != field and not (per_maturity and caption == 'lease_liabilities'):
            return []
        if part.get('raw_value') is None:
            return []
        parts.append(part)
    first, second = parts
    if (first.get('unit') != 'UZS_thousand' or not all(first.get(k) for k in
            ('currency', 'unit_scale', 'source_url', 'source_version')) or
            any(first.get(k) != second.get(k) for k in ('unit', 'currency', 'unit_scale', 'source_url', 'fx'))):
        return []
    return parts


def enrich(observations, *, template=None):
    result = list(observations)
    groups = defaultdict(list)
    for row in observations:
        groups[tuple(row.get(k) for k in (*CONTEXT, 'source_version', 'period_start', 'period_end', 'kind'))].append(row)
    for rows in groups.values():
        standard = rows[0].get('standard')
        forms = {r.get('source_form') for r in rows}

        def add(metric, label, terms, formula, unit='UZS_thousand', *, inputs=None):
            if any(r.get('metric_id') == metric for r in rows):
                return
            candidates = rows if inputs is None else inputs
            parts = [choose([r for r in candidates if r.get('metric_id') == field]) for field, _ in terms]
            if any(p.get('value') is None or p.get('quality') not in {'valid', 'warn'} for p in parts):
                return
            result.append({**parts[0], 'metric_id': metric, 'raw_label': label,
                           'source_form': 'DERIVED', 'source_code': None, 'raw_value': None,
                           'value': str(sum(Decimal(p['value']) * coefficient for p, (_, coefficient) in zip(parts, terms))),
                           'components': parts, 'formula': formula, 'origin': 'UZStock_calculated',
                           'unit': unit, 'quality': 'warn' if any(p['quality'] == 'warn' for p in parts) else 'valid'})

        if standard == 'MSFO' and 'BS' in forms and rows[0].get('kind') == 'stock':
            fields = ('lease_liabilities_noncurrent', 'lease_liabilities_current')
            parts = _filed_pair(rows, 'BS', fields, per_maturity=True)
            if parts:
                add('lease_liabilities', 'Lease liabilities', [(field, 1) for field in fields],
                    'non-current lease liabilities + current lease liabilities', inputs=parts)

        if standard == 'MSFO' and 'CF' in forms and rows[0].get('kind') == 'flow' and rows[0].get('scope') == 'consolidated':
            fields = ('dividends_paid_parent', 'dividends_paid_nci')
            parts = _filed_pair(rows, 'CF', fields)
            if parts and all(r.get('value') is not None and Decimal(r['value']) <= 0 for r in parts):
                add('dividends_paid', 'Cash dividends paid', [(field, 1) for field in fields],
                    'cash dividends paid to owners of the parent + cash dividends paid to non-controlling interests',
                    inputs=parts)

        if standard == 'MSFO' and 'PL' in forms:
            filed_oci = any(r.get('metric_id') in {'oci', 'other_comprehensive_income'} for r in rows)
            if not filed_oci:
                inputs = _comprehensive_income_inputs(rows)
                if inputs:
                    add('oci', 'Other comprehensive income', [('comprehensive_income', 1), ('net_income', -1)],
                        'total comprehensive income − profit or loss for the same period', inputs=inputs)

        if standard == 'MSFO' and template == 'bank' and 'PL' in forms:
            income = [r for r in rows if r.get('source_form') == 'PL']
            terms = _bank_fx_terms(income)
            if terms:
                add('fx_gain_loss', 'Net foreign exchange result', terms,
                    'net foreign exchange dealing + foreign currency translation result',
                    inputs=income)

        if standard == 'MSFO' and 'CF' in forms and rows[0].get('kind') == 'flow':
            inputs = _cash_flow_ebitda_inputs(rows)
            if inputs:
                add('ebitda', 'EBITDA', [('operating_income', 1), ('depreciation_amortization_cf', 1)],
                    'operating profit + depreciation and amortization from operating cash flows', inputs=inputs)

        if standard == 'NSBU' and 'F1' in forms:
            fields = ['bank_borrowings_long', 'other_borrowings_long', 'bank_borrowings_short',
                      'other_borrowings_short', 'current_portion_long_term_debt']
            add('interest_bearing_debt', 'Interest-bearing debt', [(k, 1) for k in fields],
                'F1:570 + F1:580 + F1:730 + F1:740 + F1:750')
        if standard == 'NSBU' and 'BANK_BS' in forms:
            codes = {'demand_deposits': '15', 'savings_deposits': '16', 'term_deposits': '17'}
            deposits = [r for r in rows if r.get('source_form') == 'BANK_BS' and r.get('kind') == 'stock'
                        and r.get('metric_id') in codes and r.get('source_code') == codes[r['metric_id']]
                        and r.get('unit') == 'UZS_thousand']
            add('customer_funds', 'Customer deposits', [(field, 1) for field in codes],
                'BANK_BS:15 + BANK_BS:16 + BANK_BS:17', inputs=deposits)
        if standard == 'NSBU' and 'BANK_PL' in forms:
            add('operating_income_before_ecl', 'Operating income before credit losses',
                [('net_interest_before_ecl', 1), ('noninterest_income', 1), ('noninterest_expense', -1)],
                'net_interest_before_ecl + noninterest_income - noninterest_expense')
            add('operating_costs_positive', 'Operating costs', [('operating_expenses', 1)], 'BANK_PL operating expenses')
        if standard == 'NSBU' and 'F2' in forms:
            if template in {'industry', 'non_financial', 'enterprise', 'general'}:
                from . import nsbu
                lines = {field: choose([r for r in rows if r.get('metric_id') == field and r.get('source_form') == 'F2'
                                        and r.get('source_code') == code and r.get('unit') == 'UZS_thousand'])
                         for field, (code, _) in nsbu.EBIT_LINES.items()}
                usable = {field: Decimal(cell['value']) for field, cell in lines.items()
                          if nsbu.ebit_line(cell) and cell.get('quality') in {'valid', 'warn'}
                          and cell.get('value') is not None}
                operating = lines['operating_income']
                if 'operating_income' in usable:
                    control = nsbu.ebit_control(usable.get('profit_before_tax'), usable.get('interest_expense'))
                    deviation, flags = nsbu.ebit_check(usable['operating_income'], control)
                    result.append({**operating, 'metric_id': 'ebit', 'raw_label': 'EBIT', 'source_form': 'DERIVED',
                                   'source_code': None, 'raw_value': None,
                                   'value': str(nsbu.ebit(usable['operating_income'])), 'components': [operating],
                                   'formula': 'F2/100 operating profit', 'origin': 'UZStock_calculated',
                                   'control_value': str(control) if control is not None else None,
                                   'control_formula': 'F2/240 + interest expense (F2/180)',
                                   'control_deviation': float(deviation) if deviation is not None else None,
                                   'flags': flags})
                if 'finance_cost' in usable and 'interest_expense' in usable:
                    parts = [lines['finance_cost'], lines['interest_expense']]
                    value = nsbu.other_finance_cost(usable['finance_cost'], usable['interest_expense'])
                    result.append({**parts[0], 'metric_id': 'fx_and_other_finance_cost',
                                   'raw_label': 'FX and other finance costs', 'source_form': 'DERIVED',
                                   'source_code': None, 'raw_value': None, 'value': str(value), 'components': parts,
                                   'formula': 'F2/170 − F2/180: FX and other finance costs',
                                   'origin': 'UZStock_calculated',
                                   'quality': 'warn' if any(p['quality'] == 'warn' for p in parts) else 'valid'})
            add('interest_cost_positive', 'Interest costs', [('interest_expense', -1)], '- F2:180 expense column')
        if standard == 'NSBU' and 'INSURANCE_BS' in forms:
            add('total_liabilities', 'Liabilities including net insurance reserves',
                [('nonreserve_liabilities', 1), ('insurance_reserves_net', 1)], 'INSURANCE_BS:1190 + INSURANCE_BS:720')
        if standard == 'NSBU' and 'INSURANCE_PL' in forms:
            add('net_earned_premiums', 'Net earned premiums',
                [('direct_premiums', 1), ('ceded_premiums', 1), ('assumed_premiums', 1), ('change_upr_net', 1)],
                'INSURANCE_PL:011 + signed 012 + 013 + signed 014')
    return result
