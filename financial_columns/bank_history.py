"""Expose the statutory bank statement lines and their calculation evidence on issuer pages."""
from collections import defaultdict
from decimal import Decimal
from urllib.parse import parse_qs, urlsplit

from issuer_financials import period_end
from . import derived, matrix, observations, periods as period_algebra, ratios, source_store

LINES = {'demand_deposits', 'savings_deposits', 'term_deposits', 'loans_gross'}
# A bank's income statement, line by line as BANK_PL files it. The code is part
# of the key: the form reuses metric names for its section headings (1 and 1л
# are both «interest income», only 1л carries the total).
INCOME_LINES = {'interest_income': '1л', 'noninterest_income': '4е', 'net_interest_before_ecl': '3',
                'credit_loss_expense': '3а', 'income_before_opex': '6', 'operating_expenses': '7з',
                'profit_before_tax': '9'}
TOTAL_INCOME = ('interest_income', 'noninterest_income')
# Gross amounts: a bank always earns interest and fees and always spends on
# running itself, so none of these is ever nought, and their running totals
# only grow through a year. The net lines (3, 6, 9) can legitimately fall.
GROSS = TOTAL_INCOME + ('operating_expenses',)
INCOME = set(INCOME_LINES) | {'total_income'}
FIELDS = LINES | {'customer_funds', 'loans_to_deposits'} | INCOME
# The page's generic name for a bank's top line («Совокупные доходы»).
ALIASES = {'net_revenue': 'total_income'}
_QUARTER = 'Q'


def _income_row(row):
    return (row['source_form'] == 'BANK_PL' and INCOME_LINES.get(row.get('metric_id')) == row.get('source_code')
            and row.get('unit') == 'UZS_thousand')


# The form's own arithmetic: (line, added lines, subtracted lines). A line that
# misses its sum by more than CHECK_TOLERANCE is not shown (ТЗ v2 §5).
CHECKS = (('3', ('1л',), ('2л',)), ('6', ('3б', '4е'), ('5е',)), ('9', ('6',), ('7з', '8')))
CHECK_TOLERANCE = Decimal('0.01')
# Operating expenses that repeat another expense line of the same filing are
# that line copied into 7з (AGBA 2023: 7з = 5е): 7з gives way, not line 9.
COPIED_INTO = {'7з': ('5е',)}
_CHECKED_CODES = {code for line, plus, minus in CHECKS for code in (line, *plus, *minus)} | {'3а'}


def _filed(rows):
    """The amounts of one filing's checked BANK_PL lines, by code."""
    amounts = {}
    for row in rows:
        cell = row.get('current') or {}
        if row.get('source_form') == 'BANK_PL' and row.get('source_code') in _CHECKED_CODES and row['source_code'] not in amounts:
            amounts[row['source_code']] = Decimal(cell['value']) if cell.get('value') is not None else None
    return amounts


def _checked(rows, prior=None):
    """One filing's BANK_PL lines held to the form's arithmetic.

    A provision (3а) filed with a minus that the form itself deducts (3б = 3 +
    3а, AGBA 9M 2026) is turned to the deduction it is; a real release (3б =
    3 − 3а with 3а < 0) keeps its minus. When a line misses its sum, the line
    to blame is, in order: one that repeats last year's filing of the same
    date to the unit (SQB 2021 repeats 2020's 5е and 9); 7з repeating 5е
    (AGBA 2023); none, when the next sum confirms the line (6 that gives 9);
    else the line itself. A blamed line is blocked, the others stand. Sub-line
    sums (7з = 7а…7ж) are NOT checked: the parse lacks sub-lines of several
    form versions (AGBA's 7з runs 2–5% above its parsed parts every year).
    ``prior`` is last year's same-date filing (_filed).
    """
    by_code = {}
    for row in rows:
        if row.get('source_form') == 'BANK_PL' and row.get('source_code') in _CHECKED_CODES:
            by_code.setdefault(row['source_code'], row)
    changed = {}
    prior = prior or {}
    side = 'current'

    def amount(code):
        row = changed.get(code) or by_code.get(code)
        cell = row[side] if row else {}
        return Decimal(cell['value']) if cell.get('value') is not None and cell.get('quality') == 'valid' else None

    def mark(code, **cell):
        row = changed.get(code) or by_code[code]
        changed[code] = {**row, side: {**row[side], **cell}}

    def holds(line, plus, minus):
        got, parts = amount(line), [amount(c) for c in plus + minus]
        if got is None or None in parts:
            return None
        expected = sum(parts[:len(plus)]) - sum(parts[len(plus):])
        return abs(got - expected) <= CHECK_TOLERANCE * max(abs(got), abs(expected)) + 1

    provision, before, after = amount('3а'), amount('3'), amount('3б')
    if provision is not None and provision < 0 and None not in (before, after) and before + provision == after:
        mark('3а', value=str(-provision))
    # A line equal to the line it was copied from is that copy, sums or not:
    # once it is blocked the sum it sits in cannot be checked any more.
    for code, sources in COPIED_INTO.items():
        if amount(code) and any(amount(code) == amount(o) for o in sources):
            mark(code, value=None, quality='blocked', reason='LINES_COPIED')
    for index, (line, plus, minus) in enumerate(CHECKS):
        if holds(line, plus, minus) is not False:
            continue
        stale = [code for code in (line, *plus, *minus) if amount(code) and prior.get(code) == amount(code)]
        confirmed = any(line in (*p, *m) and holds(l, p, m) for l, p, m in CHECKS[index + 1:])
        if stale:
            for code in stale:
                mark(code, value=None, quality='blocked', reason='LINES_COPIED')
        elif not confirmed:
            mark(line, value=None, quality='blocked', reason='LINE_CHECK_FAILED')
    return [changed.get(r.get('source_code'), r) if r.get('source_form') == 'BANK_PL' and r.get('source_code') in changed
            and by_code.get(r['source_code']) is r else r for r in rows]


def _earlier_quarter_end(period):
    year, quarter = int(period[:4]), int(period[-1])
    return period_end(f'{year}Q{quarter - 1}') if quarter > 1 else None


def _running_total(rows, end):
    cell = matrix.choose([r for r in rows if r['period_end'] == end and r['period_start'] == f'{end[:4]}-01-01'])
    return Decimal(cell['value']) if cell.get('value') is not None and cell.get('quality') in {'valid', 'warn'} else None


def _nought(metric, cell):
    """A filed nought on a gross line is an unfilled line (DRBK 2020), a gap."""
    if metric in GROSS and cell.get('value') is not None and Decimal(cell['value']) == 0:
        return {**cell, 'value': None, 'quality': 'missing', 'reason': 'ZERO_GROSS_LINE'}
    return cell


def _off_the_chain(income, years):
    """Filing dates, with the reason, whose running total of a gross line is
    nought or breaks the year's rising chain (periods.rising_chain). The whole
    statement of such a filing is suspect, so every income line of it gives way."""
    suspect = {}
    for year in years:
        ends = [period_end(f'{year}Q{q}') for q in range(1, 5)]
        for metric in GROSS:
            points = [(end, value) for end in ends if (value := _running_total(income.get(metric, []), end)) is not None]
            for end, value in points:
                if value <= 0:
                    suspect.setdefault(end, 'ZERO_GROSS_LINE')
            points = [(end, value) for end, value in points if value > 0]
            for end in {end for end, _ in points} - period_algebra.rising_chain(points, strict=True):
                suspect.setdefault(end, 'INCONSISTENT_CUMULATIVE_INCOME')
    return suspect


def _income_cell(rows, period, suspect=None):
    """The period's amount of one income line: the filed running total for a
    year, the three months alone for a quarter (Qn = YTD(n) − YTD(n−1))."""
    end = period_end(period)
    if _QUARTER not in period:
        cell = matrix.choose([r for r in rows if r['period_end'] == end and r['period_start'] == f'{end[:4]}-01-01'])
        return _nought(rows[0].get('metric_id'), cell) if rows else cell
    reason = next((suspect[e] for e in (end, _earlier_quarter_end(period)) if e in (suspect or {})), None)
    if reason:
        return {'period_end': end, 'value': None, 'quality': 'blocked', 'reason': reason}
    resolved = matrix._resolved_spans(rows)
    return period_algebra.calculate(resolved, end, 'quarter')


def _total(parts):
    usable = all(p.get('value') is not None and p.get('quality') in {'valid', 'warn'} for p in parts)
    if not usable:
        return None
    return {**parts[0], 'metric_id': 'total_income', 'raw_label': 'Total income', 'source_form': 'DERIVED',
            'source_code': None, 'raw_value': None, 'value': str(sum(Decimal(p['value']) for p in parts)),
            'components': list(parts), 'formula': 'BANK_PL:1л + BANK_PL:4е', 'origin': 'UZStock_calculated',
            'quality': 'warn' if any(p['quality'] == 'warn' for p in parts) else 'valid'}


# Why a bank's total income was refused, as the Финансы gap note names it.
WITHHELD = ('ZERO_GROSS_LINE', 'INCONSISTENT_CUMULATIVE_INCOME')


def cells(ticker, issuer_id, kind, periods, withheld=None, failed=None):
    """Per period, the bank's usable lines. ``withheld``, when given, receives
    the reason a period's total income was refused (one of WITHHELD);
    ``failed`` the income lines held back by the form's arithmetic."""
    import data_quality
    if not issuer_id or not periods or kind not in {'bank', 'microfinance', 'financial'}:
        return {}
    held = data_quality.held_public_periods(ticker, 'NSBU')
    periods = [p for p in periods if p not in held and not (p.endswith('Q4') and p[:4] in held)]
    if not periods:
        return {}
    documents = source_store.read(issuer_id, standard='NSBU', scope='separate')
    wanted = {period_end(p) for p in periods}
    # A quarter's income is the difference of two running totals, checked
    # against every running total of its year.
    quarter_years = {int(p[:4]) for p in periods if _QUARTER in p}
    income_wanted = (wanted | {period_end(f'{y}Q{q}') for y in quarter_years for q in range(1, 5)}
                     if kind == 'bank' else set())
    source, income = [], defaultdict(list)
    filed = {doc['period_end']: _filed(doc['rows']) for doc in documents}
    # Every balance at once: a quarterly opening column is dated by the
    # closing balances of the other filings (observations._bank_column_plan).
    balances = [{**doc, 'rows': [r for r in doc['rows'] if r['source_form'] == 'BANK_BS']} for doc in documents]
    statement_end = {doc['source_version']: doc['period_end'] for doc in documents}
    for row in observations.nsbu(balances):
        if row['period_end'] in wanted and row['metric_id'] in FIELDS:
            source.append({**row, 'statement_period_end': statement_end[row['source_version']]})
    for doc in documents:
        if doc['period_end'] not in income_wanted:
            continue
        prior = filed.get(f"{int(doc['period_end'][:4]) - 1}{doc['period_end'][4:]}")
        lines = [r for r in _checked(doc['rows'], prior) if _income_row(r)]
        for row in observations.nsbu([{**doc, 'rows': lines}]):
            income[row['metric_id']].append({**row, 'statement_period_end': doc['period_end']})
    observations.check(source)
    suspect = _off_the_chain(income, quarter_years)
    dated = defaultdict(list)
    for row in derived.enrich(source):
        dated[row['period_end']].append(row)
    result = {}
    for period in periods:
        end = period_end(period)
        rows = dated.get(end) or []
        by_metric = defaultdict(list)
        for row in rows:
            by_metric[row['metric_id']].append(row)
        selected = {key: matrix.choose(items) for key, items in by_metric.items()}
        if kind == 'bank' and rows:
            calculated = ratios.calculate(rows, ticker=ticker, template=kind, end=end, basis='as_of', enriched=True)
            selected['loans_to_deposits'] = next(r for r in calculated if r['metric_id'] == 'loans_to_deposits')
        if kind == 'bank':
            for metric, items in income.items():
                selected[metric] = _income_cell(items, period, suspect)
            broken = sorted(m for m in income if selected[m].get('reason') in {'LINE_CHECK_FAILED', 'LINES_COPIED'})
            if broken and failed is not None:
                failed[period] = broken
            parts = [selected.get(m) or {} for m in TOTAL_INCOME]
            total = _total(parts)
            if total:
                selected['total_income'] = total
            elif withheld is not None:
                reason = next((p['reason'] for p in parts if p.get('reason') in WITHHELD), None)
                if reason:
                    withheld[period] = reason
        kept = {key: c for key, c in selected.items()
                if c.get('quality') in {'valid', 'warn'} and c.get('value') is not None}
        if kept:
            result[period] = kept
    return result


def series(history):
    result = {}
    for period, fields in history.items():
        for key, cell in fields.items():
            money = key != 'loans_to_deposits'
            entry = result.setdefault(key, {'money': money, 'unit': 'UZS' if money else 'ratio',
                                            'derived': key not in LINES and key not in INCOME_LINES, 'values': {}})
            value = Decimal(cell['value']) * (1000 if money else 1)
            entry['values'][period] = int(value) if value == value.to_integral_value() else float(value)
    return result


def handles(ticker, field):
    """Whether this module owns the value passport of a Финансы field."""
    if field in FIELDS - INCOME:
        return True
    if field not in INCOME and field not in ALIASES:
        return False
    from catalogue import filings
    from catalogue.organization import organization_kind
    issuer = filings.get_company_index(ticker) or {}
    return organization_kind(ticker, name=issuer.get('company_name'), sector=issuer.get('sector')) == 'bank'


def passport(ticker, period, field):
    from catalogue import filings
    from catalogue.organization import organization_kind
    issuer = filings.get_company_index(ticker) or {}
    kind = organization_kind(ticker, name=issuer.get('company_name'), sector=issuer.get('sector'))
    key = ALIASES.get(field, field) if kind == 'bank' else field
    cell = cells(ticker, issuer.get('org_id'), kind, [period]).get(period, {}).get(key)
    base = {'period': period, 'field': field, 'standard': 'NSBU'}
    if not cell:
        return {**base, 'status': 'NO_DATA'}
    parts = cell.get('components') or [cell]
    original = parts[0]
    while original.get('components'):
        original = original['components'][0]
    filing_end = original['statement_period_end']
    quarterly = parse_qs(urlsplit(original['source_url']).query).get('report_type') == ['quarter']
    source = {'excel_url': original['source_url'], 'scope': 'separate', 'standard': 'NSBU',
              'title': original['source_form'], 'perimeter': original['scope'], 'source_ticker': ticker,
              'period_year': int(filing_end[:4]), 'period_quarter': int(filing_end[5:7]) // 3 if quarterly else 0,
              'raw_label': original['raw_label'], 'raw_value': original.get('raw_value'), 'role': original.get('role'),
              'stated_period': original['period_end'], 'state': original['quality'], 'currency': original['currency'],
              'unit_scale': original['unit_scale'],
              'period_end': original['period_end'], 'source_published_at': original.get('published_at'),
              'normalized_value': str(Decimal(original['value']) * 1000),
              'normalization_formula': 'raw × source scale (UZS)',
              'source_version': original['source_version'], 'sheet': original['sheet'], 'row': original['row']}
    if (key in LINES or key in INCOME_LINES) and not cell.get('components'):
        return {**base, 'status': 'SOURCED', 'source': source}
    return {**base, 'status': 'DERIVED', 'formula': cell['formula'], 'source': source,
            'inputs': [part['metric_id'] for part in parts]}
