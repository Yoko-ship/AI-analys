"""A date-aware matrix; presentation never manufactures missing observations."""
from collections import defaultdict
from decimal import Decimal

from . import periods


def _without_filed(row):
    return {k: v for k, v in row.items() if k != 'filed_amount'}


def _filed(row):
    """The amount a refuted reading was filed with, on the scale of `value`."""
    for name in ('value', 'filed_amount'):
        if row.get(name) is not None:
            return Decimal(str(row[name]))
    if row.get('raw_value') is None:
        return None
    try:
        return Decimal(str(row['raw_value'])) * Decimal(str(row.get('unit_scale') or 1000)) / 1000
    except ArithmeticError:
        return None


def _why_unsettled(items):
    """No figure is taken where the filings of a date are not alike, but they
    contradict each other only where their amounts differ: UZAL's two give one
    total of 2025, and one of them fails its own sections."""
    amounts = {_filed(r) for r in items} - {None}
    alike = len({tuple(r.get(k) for k in periods.CONTEXT) for r in items}) == 1
    held = any(r.get('reason') == 'UNDER_REVIEW' for r in items)
    return 'FILING_UNSOUND' if alike and len(amounts) == 1 and not held else 'CONFLICTING_SOURCE_VALUES'


def choose(items):
    if not items:
        return {'value': None, 'quality': 'missing', 'reason': 'SOURCE_VALUE_MISSING'}
    # An empty or undated statutory bank column supplies no usable observation.
    # A separate filing can still establish the balance at that date.
    if len(items) > 1:
        usable = [r for r in items if r.get('reason') not in {'EMPTY_BANK_BALANCE_COLUMN', 'BANK_BALANCE_DATE_UNRESOLVED', 'BANK_BALANCE_TOTALS_UNRESOLVED'}]
        items = usable or items
    # A directly filed period takes precedence over a later comparison column,
    # unless the filing's own arithmetic blocks it and a later bank balance
    # restates the date in balance (OCBK 2025: «Итого обязательств» 169 bn in
    # the annual, 11 181 bn in the 9M 2026 opening column on the same assets).
    primary = [r for r in items if r.get('role') != 'COMPARATIVE']
    if primary and all(r.get('quality') == 'blocked' and r.get('source_form') == 'BANK_BS' for r in primary):
        restated = [r for r in items if r.get('role') == 'COMPARATIVE' and r.get('value') is not None
                    and r.get('quality') in {'valid', 'warn'}]
        primary = restated or primary
    items = primary or items
    signatures = {(r.get('value'), r.get('quality'), *(r.get(k) for k in periods.CONTEXT)) for r in items}
    if len(signatures) > 1:
        return {**_without_filed(items[0]), 'value': None, 'quality': 'blocked', 'reason': _why_unsettled(items), 'components': items}
    # Filings that refuse one line at different amounts state none.
    first = items[0] if len({r.get('filed_amount') for r in items}) == 1 else _without_filed(items[0])
    return {**first, 'aliases': list(dict.fromkeys(r['raw_label'] for r in items)),
            'sources': [{k: r.get(k) for k in ('source_version', 'source_url', 'page', 'sheet', 'row', 'raw_label')} for r in items]}


def _resolved_spans(items):
    """One chosen observation per exact period, in date order, for period arithmetic."""
    spans = defaultdict(list)
    for r in items:
        spans[(r['period_end'], r.get('period_start') or '')].append(r)
    return [item for item in (choose(spans[span]) for span in sorted(spans)) if item.get('period_end')]


def build(observations, *, mode, recent=False, annual_history=False, interim_ttm=False, recent_ttm=False, filed_end=None):
    if mode not in {'annual', 'quarter', 'interim'}:
        raise ValueError('Unknown frequency')
    ends = sorted({periods.statement_end(r) for r in observations} | ({filed_end} if filed_end else set()))
    if mode == 'annual':
        columns = [{'key': end[:4], 'label': end[:4], 'end': end, 'basis': 'annual'} for end in ends if end.endswith('-12-31')]
        if recent:
            if recent_ttm:
                filed = {r['period_end'] for r in observations if r['kind'] == 'flow' and r.get('role') != 'COMPARATIVE'
                         and r.get('period_start') == r['period_end'][:4] + '-01-01'}
                if filed_end:
                    filed.add(filed_end)
                columns = [column for column in columns if column['end'] in filed]
            if not annual_history:
                columns = columns[-2:]
        if ends and not ends[-1].endswith('-12-31'):
            latest = ends[-1]
            if recent:
                # One filed current-period column: stocks at the reporting date,
                # flows from January through that date (not a rolling-year estimate).
                columns.append({'key': latest, 'label': f'{latest[:4]} · {int(latest[5:7])}M',
                                'end': latest, 'basis': 'ytd'})
                if recent_ttm:
                    columns.append({'key': 'ttm:' + latest, 'label': 'TTM · ' + latest,
                                    'end': latest, 'basis': 'ttm'})
            else:
                columns += [{'key': 'asof:' + latest, 'label': latest, 'end': latest, 'basis': 'as_of'},
                            {'key': 'ttm:' + latest, 'label': 'TTM · ' + latest, 'end': latest, 'basis': 'ttm'}]
    else:
        columns = [{'key': end, 'label': (end[:4] + ' Q' + str(int(end[5:7]) // 3)) if mode == 'quarter' else end,
                    'end': end, 'basis': 'quarter' if mode == 'quarter' else 'ytd'} for end in ends
                   if mode == 'quarter' or end[5:] in {'06-30', '09-30'}]
    if mode == 'interim' and interim_ttm and columns:
        end = columns[-1]['end']
        columns.append({'key':'ttm:'+end, 'label':'TTM · '+end, 'end':end, 'basis':'ttm'})
    dates = {column['end'] for column in columns if column['basis'] == 'annual'}
    dated_rows = defaultdict(list)
    for r in observations:
        if (end := periods.statement_end(r)) in dates:
            dated_rows[end].append(r)
    for column in columns:
        if column['basis'] != 'annual':
            continue
        dated = dated_rows[column['end']]
        stocks = [r for r in dated if r['kind'] == 'stock']
        annual_flows = [r for r in dated if r['kind'] == 'flow' and (r.get('period_start') == column['end'][:4] + '-01-01' or r.get('reported_annual'))]
        starts = {r.get('period_start') for r in annual_flows}
        if len(starts) == 1 and next(iter(starts)) != column['end'][:4] + '-01-01':
            start = next(iter(starts))
            column['start'] = start
            column['label'] = '.'.join(reversed(start.split('-'))) + '–' + '.'.join(reversed(column['end'].split('-')))
        if stocks and not annual_flows:
            column['notice'] = 'ANNUAL_INCOME_NOT_IMPORTED'
            if all(r.get('role') == 'COMPARATIVE' for r in stocks):
                column['balance_source'] = 'comparative'
    grouped = defaultdict(list)
    for row in observations:
        identity = (row['source_form'], row.get('source_code') or row.get('metric_id') or row['raw_label'])
        grouped[identity].append(row)
    calculated = any(column['basis'] in {'quarter', 'ttm'} for column in columns)
    rows = []
    for (form, code), items in grouped.items():
        sample = items[-1]
        stock = sample['kind'] == 'stock'
        # Each filing adds both rows and periods. Index the rows by date once:
        # scanning all of them for every period makes long histories quadratic.
        by_statement = defaultdict(list)
        for r in items:
            by_statement[periods.statement_end(r)].append(r)
        resolved = _resolved_spans(items) if calculated and not stock else []
        cells = {}
        for column in columns:
            basis, end = column['basis'], column['end']
            if (stock and basis == 'ttm') or (not stock and basis == 'as_of'):
                value = {'value': None, 'quality': 'not_applicable', 'reason': 'STOCK_IS_AS_OF_DATE' if stock else 'FLOW_NEEDS_PERIOD'}
            elif not stock and basis in {'quarter', 'ttm'}:
                value = periods.calculate(resolved, end, basis)
            else:
                candidates = [r for r in by_statement.get(end, ()) if
                              (r['period_end'] == end or periods.opening_in_column(r, column)) and
                              (stock or r.get('period_start') == end[:4] + '-01-01' or (basis == 'annual' and r.get('reported_annual')))]
                value = choose(candidates)
                if not candidates and not stock and column.get('notice'):
                    value['reason'] = column['notice']
            cells[column['key']] = value
        rows.append({k: sample.get(k) for k in ('metric_id', 'source_form', 'source_code', 'kind', 'unit')} |
                    {'id': form + ':' + str(code), 'label': sample['raw_label'], 'cells': cells})
    return {'columns': columns, 'rows': rows}
