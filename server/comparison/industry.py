"""Commercial statement lines for the operating industries in the comparison."""
from collections import defaultdict
from financial_columns import matrix, observations
from financial_ingestion import publication
from .evidence import cell, filing_rows

SECTORS = {'professional', 'transport', 'telecom', 'trade', 'construction', 'manufacturing', 'mining'}

# Form 1 borrowing subtotals distinguish bank credit from other loans at each maturity.
FIELDS = {
    'long_term_investments': 'long_term_investments', 'receivables': 'receivables', 'cash': 'cash',
    'share_capital': 'share_capital', 'retained_earnings': 'retained_earnings',
    'total_liabilities': 'total_liabilities', 'bank_borrowings_long': 'bank_borrowings_long',
    'other_borrowings_long': 'other_borrowings_long', 'bank_borrowings_short': 'bank_borrowings_short',
    'other_borrowings_short': 'other_borrowings_short', 'cost_of_sales': 'cost_of_sales',
    'gross_profit': 'gross_profit', 'period_expenses': 'operating_expenses', 'finance_income': 'finance_income',
    'interest_received': 'interest_income', 'finance_cost': 'finance_cost', 'interest_paid': 'interest_expense',
    'profit_before_tax': 'profit_before_tax',
}
RATIOS = {
    'net_margin': ('net_income', 'revenue', '%'),
    'current_ratio': ('current_assets', 'current_liabilities', 'x'),
}
EXPENSES = {'cost_of_sales', 'operating_expenses', 'finance_cost', 'interest_expense'}


def filing_evidence(ticker, period, end, standard, scope, published):
    if standard == 'IFRS':
        selected = [snapshot for snapshot in published
                    if (meta := snapshot['payload']['classification']).get('scope') == scope
                    and publication.period_key(meta) == period]
        rows = observations.ifrs(selected)
        forms = {'BS', 'PL'}
    elif scope == 'separate':
        _, rows = filing_rows(ticker, period, end)
        forms = {'F1', 'F2'}
    else:
        return {}
    candidates = defaultdict(list)
    for row in rows:
        if (row['source_form'] in forms and row['period_end'] == end.isoformat()
                and row.get('scope') == scope and row.get('role') == 'PRIMARY'
                and row.get('unit') == 'UZS_thousand' and row.get('metric_id')
                and (row['kind'] == 'stock' or row.get('period_start') == f'{end.year}-01-01')):
            candidates[row['metric_id']].append(row)
    return {field: matrix.choose(items) for field, items in candidates.items()}


def metrics(values, sources, period, source):
    result = {}
    for key, field in FIELDS.items():
        value = values.get(field)
        # Commercial profit/loss observations are signed. Show expense amounts
        # as charges, preserving the sign of a reversal.
        if value is not None:
            value *= -1000 if field in EXPENSES else 1000
        result[key] = cell(value, 'UZS', period=period, source=sources.get(field, source),
                           reason=sources.get(field, {}).get('reason'))
    for key, (numerator, denominator, unit) in RATIOS.items():
        top, base = values.get(numerator), values.get(denominator)
        factor = 100 if unit == '%' else 1
        value = top / base * factor if top is not None and base is not None and base > 0 else None
        result[key] = cell(value, unit, period=period, derived=True, source=sources.get(numerator, source),
                           formula=f'{numerator} / {denominator}' + (' × 100' if factor == 100 else ''))
    return result
