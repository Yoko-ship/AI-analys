"""Exact period algebra with explicit coverage and source components."""
from calendar import monthrange
from datetime import date, timedelta
from decimal import Decimal

CONTEXT = ('issuer_id', 'standard', 'scope', 'accounting_model')


def statement_end(row):
    if row.get('kind') == 'stock' and row.get('metric_id') in {'cash_begin', 'equity_open'}:
        return row.get('statement_period_end') or row['period_end']
    return row['period_end']


def opening_in_column(row, column):
    end = column['end']
    if row.get('statement_period_end') != end or row['period_end'] >= end:
        return False
    if column['basis'] == 'ttm':
        return False
    boundary = date.fromisoformat(end)
    month = ((boundary.month - 1) // 3) * 3 + 1 if column['basis'] == 'quarter' else 1
    start = date.fromisoformat(column['start']) if column.get('start') else date(boundary.year, month, 1)
    opening = start - timedelta(days=1)
    return row['period_end'] == opening.isoformat()


def calculate(observations, end, mode):
    if mode not in {'quarter', 'ttm'}:
        raise ValueError('Unknown period calculation')
    boundary = date.fromisoformat(end)
    current = [r for r in observations if r['period_end'] == end]
    empty = {'period_end': end, 'value': None, 'quality': 'missing', 'reason': 'PERIOD_COVERAGE_MISSING', 'components': []}
    if not current:
        return empty
    anchor = current[0]
    if boundary.month not in {3, 6, 9, 12} or boundary.day != monthrange(boundary.year, boundary.month)[1]:
        return {**empty, 'quality': 'blocked', 'reason': 'PERIOD_BOUNDARY_UNRESOLVED'}
    same = [r for r in observations if all(r.get(k) == anchor.get(k) for k in CONTEXT)]
    year = boundary.year
    if mode == 'quarter' and anchor['kind'] != 'stock':
        quarter_start = date(year, boundary.month - 2, 1).isoformat()
        direct = [r for r in same if r['period_end'] == end and r.get('period_start') == quarter_start]
        if direct:
            if len({(r.get('value'), r.get('quality')) for r in direct}) > 1:
                return {**empty, 'quality': 'blocked', 'reason': 'CONFLICTING_SOURCE_VERSIONS', 'components': direct}
            if anchor['kind'] == 'flow' and anchor.get('metric_id') != 'weighted_average_shares' and boundary.month > 3:
                # Compare an explicitly reported quarter with independently
                # complete YTD arithmetic, never hide a source disagreement.
                other = [r for r in same if r not in direct]
                derived = calculate(other, end, mode)
                if (derived.get('value') is not None and direct[0].get('value') is not None
                        and Decimal(derived['value']) != Decimal(direct[0]['value'])):
                    return {**empty, 'quality': 'blocked', 'reason': 'REPORTED_DERIVED_PERIOD_CONFLICT',
                            'components': [direct[0], derived]}
            return {**direct[0], 'basis': 'reported_quarter', 'components': [direct[0]], 'formula': 'Reported standalone quarter'}
    if anchor.get('metric_id') == 'weighted_average_shares':
        return {**empty, 'quality': 'not_applicable', 'reason': 'WEIGHTED_SHARES_NOT_ADDITIVE'}
    if anchor['kind'] != 'flow':
        return {**empty, 'quality': 'not_applicable', 'reason': 'STOCK_IS_AS_OF_DATE' if anchor['kind'] == 'stock' else 'PER_SHARE_IS_NOT_ADDITIVE'}
    terms = [(f'{year}-01-01', end, 1)]
    if mode == 'quarter':
        start = date(year, boundary.month - 2, 1)
        if boundary.month > 3:
            terms.append((f'{year}-01-01', (start - timedelta(days=1)).isoformat(), -1))
    elif boundary.month == 12:
        start = date(year, 1, 1)
    else:
        start = date(year - 1, boundary.month + 1, 1)
        terms += [(f'{year-1}-01-01', f'{year-1}-12-31', 1),
                  (f'{year-1}-01-01', f'{year-1}{end[4:]}', -1)]
    inputs = []
    for period_start, period_end, coefficient in terms:
        candidates = [r for r in same if r.get('period_start') == period_start and r['period_end'] == period_end]
        if not candidates:
            return {**empty, 'components': inputs}
        if len({(r.get('value'), r.get('quality')) for r in candidates}) > 1:
            return {**empty, 'quality': 'blocked', 'reason': 'CONFLICTING_SOURCE_VERSIONS', 'components': candidates}
        item = candidates[0]
        if item.get('quality') not in {'valid', 'warn'} or item.get('value') is None:
            return {**empty, 'quality': item.get('quality', 'missing'), 'components': inputs + [item]}
        inputs.append({**item, 'coefficient': coefficient})
    value = sum(Decimal(r['value']) * r['coefficient'] for r in inputs)
    # A corrected total's filed amount is that total's, not the difference's: it stays with the component.
    anchor = {k: v for k, v in anchor.items() if k not in {'filed_value', 'filed_reason'}}
    return {**anchor, 'period_start': start.isoformat(), 'value': str(value),
            'quality': 'warn' if any(r['quality'] == 'warn' for r in inputs) else 'valid',
            'basis': mode, 'formula': ' + '.join(f"({r['coefficient']} × {r['period_start']}…{r['period_end']})" for r in inputs),
            'components': inputs}


def rising_chain(points, *, strict=False):
    """The keys of the longest non-decreasing run of ``(key, value)`` points.

    A running total of a gross amount — revenue, a bank's interest or
    non-interest income — cannot fall within a year, so a filing off that
    chain misstates its period. On a tie the later filings win: the annual
    anchors the tail and a later filing is the better-corrected one.
    ``strict`` also refuses a total that stands still: three months with no
    income at all is a repeated filing, not a quarter.
    """
    n = len(points)
    best = (0, ())
    for mask in range(1 << n):
        idx = tuple(i for i in range(n) if mask >> i & 1)
        vals = [points[i][1] for i in idx]
        if any(b < a or (strict and b == a) for a, b in zip(vals, vals[1:])):
            continue
        best = max(best, (len(idx), idx))
    return {points[i][0] for i in best[1]}
