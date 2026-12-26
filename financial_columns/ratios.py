"""Independent ratios, with named bases, applicability and complete passports."""
from datetime import date, timedelta
from collections import defaultdict
from decimal import Decimal

from catalogue import switches
from financial_analysis.profitability import gross_margin_costs_missing

from .matrix import choose
from .observations import canonical_ifrs_metric
from .periods import calculate as period_value, CONTEXT
from .derived import enrich
from . import capital_returns, loan_quality


def _gross_profit_for_margin(metrics):
    # An unreconciled operating total flags every contributor, including gross
    # profit. Verify the earlier subtotal independently in the exact same filing.
    reason = 'SOURCE_OPERATING_PROFIT_MISMATCH'
    def identity(row):
        return tuple(row.get(k) for k in (*CONTEXT, 'period_start', 'period_end', 'source_version', 'unit', 'currency'))
    candidates = [r for r in metrics['gross_profit']
                  if r.get('source_form') == 'F2' and r.get('source_code') == '030'
                  and r.get('standard') == 'NSBU' and r.get('source_version') and r.get('value') is not None
                  and r.get('quality') == 'blocked' and r.get('reason') == reason
                  and r.get('reconciliation_issues') and all(i.get('code') == reason
                      and i.get('metric_id') == 'operating_income' for i in r['reconciliation_issues'])]
    if not candidates:
        return metrics['gross_profit']
    inputs = defaultdict(lambda: defaultdict(list))
    for field, code in (('revenue', '010'), ('cost_of_sales', '020')):
        for row in metrics[field]:
            if row.get('source_form') == 'F2' and row.get('source_code') == code:
                inputs[identity(row)][field].append(row)
    verified = {}
    for row in candidates:
        parts = inputs[identity(row)]
        if len(parts['revenue']) != 1 or len(parts['cost_of_sales']) != 1:
            continue
        revenue, cost = parts['revenue'][0], parts['cost_of_sales'][0]
        if all(r.get('quality') in {'valid', 'warn'} and r.get('value') is not None for r in (revenue, cost)):
            if abs(Decimal(revenue['value']) + Decimal(cost['value']) - Decimal(row['value'])) <= 1:
                verified[id(row)] = {**row, 'quality': 'warn', 'source_quality': 'blocked',
                                     'gross_profit_reconciliation': [revenue, cost]}
    return [verified.get(id(r), r) for r in metrics['gross_profit']]


CONFIRMABLE_TOTALS = ('total_assets', 'total_equity', 'total_liabilities')


def _confirmed_year_end(metrics, field, filed):
    """Use the next annual filing's opening balance when independent Form 1 filings confirm it.

    The evidence concerns the date, not the ratio: the same year-end closes one
    year's average and opens the next one's.
    """
    from .share_disclosures import filing_key

    at = filed['period_end']
    next_end = f'{int(at[:4]) + 1}-12-31'
    closing = choose([r for r in metrics[field] if r['period_end'] == next_end])
    annual = filing_key(closing.get('source_url'))
    if not annual or annual[:2] != ('jsc', 'annual') or closing.get('quality') != 'valid':
        return filed
    keys = (*CONTEXT, 'currency', 'unit', 'unit_scale')
    def context(row):
        return tuple(row.get(k) for k in keys)
    if context(filed) != context(closing) or filed.get('unit') != 'UZS_thousand':
        return filed

    fields = ('total_equity', 'total_liabilities', 'total_equity_liabilities', 'total_assets')
    groups = defaultdict(dict)
    for metric in fields:
        for row in metrics[metric]:
            if row['period_end'] != at or context(row) != context(filed) or row.get('source_form') != 'F1':
                continue
            group = groups[row.get('source_version')]
            if metric in group or row.get('value') is None:
                return filed
            group[metric] = row
    original = groups.pop(filed.get('source_version'), {})
    if set(original) != set(fields) or any(r.get('role') != 'PRIMARY' for r in original.values()):
        return filed
    # The prior filing's funding side must tie independently of its blocked asset line.
    equity, liabilities, total = [Decimal(original[m]['value']) for m in fields[:3]]
    if equity + liabilities != total or total <= 0 or liabilities < 0:
        return filed
    expected = (equity, liabilities, total, total)
    filings = set()
    for form in groups.values():
        if set(form) != set(fields):
            return filed
        for metric, amount in zip(fields, expected):
            row = form[metric]
            if row.get('role') != 'COMPARATIVE' or row.get('quality') != 'valid' or Decimal(row['value']) != amount:
                return filed
        filing = filing_key(form[field].get('source_url'))
        if not filing or filing[0] != 'jsc':
            return filed
        filings.add(filing)
    annual_form = groups.get(closing.get('source_version'))
    if len(filings) < 2 or not annual_form:
        return filed
    return {**annual_form[field], 'sources': [form[field] for form in groups.values()]}


def calculate(observations, *, ticker, template, end, basis, enriched=False):
    """The ratios of one column. Under the unified calculation a rate of an
    unfinished year is counted over the twelve months to its end, never scaled."""
    if not enriched:
        observations = enrich(observations)
    rows = _calculate(observations, ticker=ticker, template=template, end=end, basis=basis)
    if not any(row.get('annualized') for row in rows) or not switches.unified():
        return rows
    rolling = {row['metric_id']: {**row, 'twelve_months': True} for row in _calculate(observations, ticker=ticker, template=template, end=end, basis='ttm')}
    return [rolling[row['metric_id']] if row.get('annualized') else row for row in rows]


def _calculate(observations, *, ticker, template, end, basis):
    if basis not in {'annual', 'quarter', 'ttm', 'as_of', 'ytd'}:
        raise ValueError('Unknown ratio basis')
    by_metric = defaultdict(list)
    for row in observations:
        row = canonical_ifrs_metric(row)
        by_metric[row.get('metric_id')].append(row)
    year = int(end[:4])
    start = (f'{year-1}-12-31' if basis in {'annual', 'ytd'} else
             (date(year, int(end[5:7])-2, 1) - timedelta(days=1)).isoformat() if basis == 'quarter' else
             f'{year-1}{end[4:]}')
    months = int(end[5:7])
    annualization = Decimal(4) if basis == 'quarter' else Decimal(12)/months if basis == 'ytd' else Decimal(1)
    annualization_formula = ' × 4' if basis == 'quarter' else f' × 12 / {months}' if basis == 'ytd' else ''
    current_models = {r.get('accounting_model') for r in observations if r['period_end'] == end}
    result = []

    def point(field, at):
        selected = choose([r for r in by_metric[field] if r['period_end'] == at])
        if (at.endswith('-12-31') and field in CONFIRMABLE_TOTALS
                and selected.get('standard') == 'NSBU' and selected.get('source_form') == 'F1'
                and selected.get('quality') == 'blocked' and selected.get('reason') == 'SOURCE_BALANCE_MISMATCH'):
            return _confirmed_year_end(by_metric, field, selected)
        return selected

    def flow(field, data=None):
        if data is None:
            data = by_metric[field]
        if basis in {'ttm', 'quarter'}:
            return period_value(data, end, basis)
        return choose([r for r in data if r['period_end'] == end and r.get('period_start') == f'{year}-01-01'])

    def ratio(metric_id, label, numerator, denominators, *, factor=Decimal(1), formula,
              applicable=True, reason='INPUTS_MISSING', unit='ratio', flow_ratio=False, annualize=False):
        # Flow/stock rates use a yearly rate; flow/flow ratios (e.g. CIR)
        # already compare the same period and must never be multiplied.
        if annualize:
            factor *= annualization
            formula += annualization_formula
        items = [numerator, *denominators]
        contexts = {tuple(r.get(k) for k in CONTEXT) for r in items if r.get('issuer_id')}
        context_ok = len(contexts) <= 1
        quality, why, value = 'valid', None, None
        if not applicable:
            quality, why = 'not_applicable', 'SECTOR_OR_ACCOUNTING_MODEL_NOT_APPLICABLE'
        elif not flow_ratio and basis == 'ttm':
            quality, why = 'not_applicable', 'STOCK_REQUIRES_REPORTING_DATE'
        elif flow_ratio and basis == 'as_of':
            quality, why = 'not_applicable', 'REQUIRES_FY_TTM_OR_ANNUALIZED_QUARTER'
        elif not context_ok or any(r.get('quality') == 'blocked' for r in items):
            quality, why = 'blocked', 'INCOMPATIBLE_OR_BLOCKED_INPUTS'
        elif any(r.get('value') is None or r.get('quality') not in {'valid', 'warn'} for r in items):
            quality, why = 'missing', reason
        else:
            denominator = sum(Decimal(r['value']) for r in denominators) / len(denominators)
            if denominator <= 0:
                quality, why = 'blocked', 'NONPOSITIVE_DENOMINATOR'
            else:
                value = str(Decimal(numerator['value']) / denominator * factor)
                if any(r['quality'] == 'warn' for r in items):
                    quality = 'warn'
                    why = next((r.get('reason') for r in items if r['quality'] == 'warn' and r.get('reason')), None)
        result.append({'metric_id': metric_id, 'label': label, 'value': value, 'quality': quality,
                       'reason': why, 'formula': formula, 'components': items, 'period_end': end,
                       'period_start': (date.fromisoformat(start) + timedelta(days=1)).isoformat() if flow_ratio else end,
                       'basis': basis, 'annualized': annualize and annualization != 1, 'unit': unit,
                       'origin': 'UZStock_calculated'})
        return result[-1]

    # Parent earnings pair only with parent equity; otherwise use total group
    # earnings and total group equity. Never mix one numerator with the other base.
    parent = flow('profit_owners').get('value') is not None and point('equity_owners', end).get('value') is not None
    profit_key, equity_key = ('profit_owners', 'equity_owners') if parent else ('net_income', 'total_equity')
    ratio('roe', 'ROE', flow(profit_key), [point(equity_key, start), point(equity_key, end)],
          factor=Decimal(100), formula=f'{profit_key} / average({equity_key}) × 100', unit='percent', flow_ratio=True, annualize=True)
    ratio('roa', 'ROA', flow('net_income'), [point('total_assets', start), point('total_assets', end)],
          factor=Decimal(100), formula='net_income / average(total_assets) × 100', unit='percent', flow_ratio=True, annualize=True)
    corporate = template not in {'bank', 'insurance', 'fund', 'financial', 'microfinance', 'leasing'}
    if template not in {'bank', 'insurance', 'fund'} and any(r.get('standard') == 'MSFO' for r in observations):
        ratio('ebitda_margin', 'EBITDA margin', flow('ebitda'), [flow('revenue')],
              factor=Decimal(100), formula='EBITDA / revenue × 100', unit='percent', flow_ratio=True)
    if any(r.get('source_form') == 'F2' and r.get('standard') == 'NSBU' for r in observations):
        margin = ratio('gross_margin', 'Gross margin', flow('gross_profit', _gross_profit_for_margin(by_metric)), [flow('revenue')],
                       factor=Decimal(100), formula='gross_profit / revenue × 100', unit='percent', flow_ratio=True,
                       applicable=template not in capital_returns.FINANCIAL)
        if margin['value'] is not None and Decimal(margin['value']) == 100:
            cost, expenses = flow('cost_of_sales'), flow('operating_expenses')
            if gross_margin_costs_missing(cost.get('value'), expenses.get('value')):
                margin.update(value=None, quality='missing', reason='GROSS_MARGIN_NO_COST_OF_SALES')
            relevant = [cost, expenses] if cost.get('value') is not None and Decimal(cost['value']) == 0 else [cost]
            margin['components'].extend(relevant)
            contexts = {tuple(r.get(k) for k in CONTEXT) for r in margin['components'] if r.get('issuer_id')}
            if len(contexts) > 1 or any(r.get('quality') == 'blocked' for r in relevant):
                margin.update(value=None, quality='blocked', reason='INCOMPATIBLE_OR_BLOCKED_INPUTS')
            elif margin['quality'] == 'valid' and any(r.get('quality') == 'warn' for r in relevant):
                margin.update(quality='warn', reason=next((r.get('reason') for r in relevant if r.get('reason')), None))
    ratio('current_ratio', 'Current ratio', point('current_assets', end), [point('current_liabilities', end)],
          formula='current_assets / current_liabilities', applicable=corporate)
    quick = point('current_assets', end)
    deductions = [point(k, end) for k in ('inventory', 'prepaid_expenses')]
    quick_parts = [quick, *deductions]
    quick = {**quick, 'components': quick_parts, 'value': str(Decimal(quick['value']) - sum(Decimal(r['value']) for r in deductions))
             if all(r.get('value') is not None and r.get('quality') in {'valid', 'warn'} for r in quick_parts) else None}
    ratio('quick_ratio', 'Quick ratio', quick, [point('current_liabilities', end)],
          formula='(current_assets − inventory − prepaid_expenses) / current_liabilities', applicable=corporate)
    ratio('liabilities_to_assets', 'Liabilities / assets', point('total_liabilities', end), [point('total_assets', end)], formula='total_liabilities / total_assets')
    ratio('liabilities_to_equity', 'Liabilities / equity', point('total_liabilities', end), [point('total_equity', end)], formula='total_liabilities / total_equity')
    ratio('asset_turnover', 'Asset turnover', flow('revenue'), [point('total_assets', start), point('total_assets', end)],
          formula='revenue / average(total_assets)', applicable=corporate, flow_ratio=True, annualize=True)
    result.append(capital_returns.roce(
        (row for key in capital_returns.LINES for row in by_metric[key]), template=template, end=end, basis=basis))
    ratio('roic', 'ROIC', flow('nopat'), [point('invested_capital', start), point('invested_capital', end)],
          factor=Decimal(100), formula='NOPAT / average(invested capital) × 100',
          applicable=corporate, unit='percent', flow_ratio=True, annualize=True, reason='NOPAT_OR_INVESTED_CAPITAL_POLICY_MISSING')
    # A disclosed earning-asset line wins. Without one at both dates, the
    # form-line estimate is used at both, never one of each.
    earning = 'earning_assets'
    if (any(point('earning_assets', at).get('value') is None for at in (start, end))
            and all(point('earning_assets_estimate', at).get('value') is not None for at in (start, end))):
        earning = 'earning_assets_estimate'
    ratio('nim', 'NIM', flow('net_interest_before_ecl'), [point(earning, start), point(earning, end)],
          factor=Decimal(100), formula=f'net_interest_before_ecl / average({earning}) × 100',
          applicable=template == 'bank', unit='percent', flow_ratio=True, annualize=True, reason='AVERAGE_EARNING_ASSETS_MISSING')
    if template == 'bank' and any(r.get('source_form') == 'BANK_BS' for r in observations):
        loans = point('loans_gross', end)
        deposits = point('customer_funds', end)
        if (loans.get('value') is not None and deposits.get('value') is not None
                and (loans.get('source_version') != deposits.get('source_version')
                     or loans.get('unit') != deposits.get('unit'))):
            deposits = {**deposits, 'quality': 'blocked', 'reason': 'INCOMPATIBLE_OR_BLOCKED_INPUTS'}
        ratio('loans_to_deposits', 'Loans / customer deposits', loans, [deposits],
              formula='gross loans / customer deposits')
    ratio('cir', 'CIR', flow('operating_costs_positive'), [flow('operating_income_before_ecl')], factor=Decimal(100),
          formula='operating costs / operating income before credit losses × 100', applicable=template == 'bank', unit='percent', flow_ratio=True)
    ratio('cost_of_risk', 'Cost of risk', flow('loan_credit_loss_cost'), [point('loans_gross', start), point('loans_gross', end)],
          factor=Decimal(100), formula='loan credit loss cost / average(gross loans) × 100', applicable=template == 'bank', unit='percent', flow_ratio=True, annualize=True)
    model = next(iter(current_models)) if len(current_models) == 1 else None
    ratio('loss_ratio', 'Loss ratio (legacy)', flow('net_incurred_claims'), [flow('net_earned_premiums')],
          factor=Decimal(100), formula='net incurred claims / net earned premiums × 100',
          applicable=template == 'insurance' and model == 'legacy', unit='percent', flow_ratio=True)
    claims, expenses = flow('net_incurred_claims'), flow('insurance_expense_nonoverlap')
    combined = {**claims, 'components': [claims, expenses], 'value': None}
    if all(p.get('value') is not None and p.get('quality') in {'valid', 'warn'} for p in (claims, expenses)):
        combined['value'] = str(Decimal(claims['value']) + Decimal(expenses['value']))
        combined['quality'] = 'warn' if any(p['quality'] == 'warn' for p in (claims, expenses)) else 'valid'
    ratio('combined_ratio', 'Combined ratio (legacy)', combined, [flow('net_earned_premiums')],
          factor=Decimal(100), formula='(net incurred claims + expenses explicitly excluding claims) / net earned premiums × 100',
          applicable=template == 'insurance' and model == 'legacy', unit='percent', flow_ratio=True,
          reason='NONOVERLAPPING_INSURANCE_EXPENSES_MISSING')
    ratio('funding_cost', 'Funding cost', flow('interest_cost_positive'), [point('interest_bearing_debt', start), point('interest_bearing_debt', end)],
          factor=Decimal(100), formula='interest expense / average(interest-bearing debt) × 100',
          applicable=template == 'leasing', unit='percent', flow_ratio=True, annualize=True)
    gross = point('loans_gross', end)
    allowance = point('loan_ecl_allowance', end)
    coverage_gross, coverage_factor = gross, Decimal(100)
    coverage_formula = 'loan ECL allowance / gross loans of the same perimeter × 100'
    net = None
    if template == 'bank' and any(r.get('standard') == 'MSFO' for r in observations):
        gross_totals = [gross, point('loans_and_finance_leases_gross', end)]
        stages = [point(field, end) for field in ('stage1_loans', 'stage2_loans', 'stage3_loans')]
        staged_total = point('staged_loans_gross', end)
        staged_totals = gross_totals if staged_total.get('quality') == 'missing' else [staged_total]
        staged_gross = loan_quality.reconciled_gross(staged_totals, [(stage, 1) for stage in stages])
        stage_ratio = ratio('stage3_to_gross_loans', 'Stage 3 / gross loans', stages[2], [staged_gross],
                            formula='Stage 3 loans / gross loans in the staged portfolio × 100',
                            factor=Decimal(100), unit='percent')
        stage_ratio['components'].extend(stages[:2])
        deduction = point('loan_loss_allowance_deduction', end)
        if allowance.get('quality') == 'missing' and deduction.get('value') is not None:
            net = point('loans_net', end)
            coverage_gross = loan_quality.reconciled_gross([*gross_totals, staged_total], [(net, 1), (deduction, -1)])
            allowance, coverage_factor = deduction, Decimal(-100)
            coverage_formula = '−signed loan loss allowance deduction / gross loans × 100'
    coverage = ratio('ecl_coverage', 'ECL coverage', allowance, [coverage_gross], factor=coverage_factor,
                     formula=coverage_formula, applicable=template in {'bank', 'leasing'}, unit='percent')
    if net is not None:
        coverage['components'].append(net)
    if ticker.upper() == 'UZNF':
        ratio('nav_per_share', 'NAV / share', point('total_equity', end), [point('ordinary_shares', end)],
              factor=Decimal(1000), formula='net assets in thousands UZS × 1000 / verified ordinary shares outstanding', unit='UZS_per_share')
    bank_only = {'nim', 'cir', 'cost_of_risk'}
    return [r for r in result if template == 'bank' or r['metric_id'] not in bank_only]
