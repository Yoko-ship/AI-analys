"""Expose the statutory bank statement lines and their calculation evidence on issuer pages."""
from collections import defaultdict
from decimal import Decimal
from urllib.parse import parse_qs, urlsplit

from issuer_financials import period_end
from . import bank_income, derived, matrix, observations, periods as period_algebra, ratios, source_store

LINES = {'demand_deposits', 'savings_deposits', 'term_deposits', 'loans_gross'}
# A bank's income statement, line by line as BANK_PL files it. The code is part
# of the key: the form reuses metric names for its section headings (1 and 1л
# are both «interest income», only 1л carries the total).
INCOME_LINES = {'interest_income': '1л', 'noninterest_income': '4е', 'net_interest_before_ecl': '3',
                'credit_loss_expense': '3а', 'income_before_opex': '6', 'operating_expenses': '7з',
                'profit_before_tax': '9', 'fx_income': '4б', 'fx_expense': '5б', 'noninterest_expense': '5е'}
TOTAL_INCOME = ('interest_income', 'noninterest_income')
# Read only to net currency dealing (bank_income.fx_net); not a row of the page.
INPUT_ONLY = {'noninterest_expense'}
# Gross amounts: a bank always earns interest and fees and always spends on
# running itself, so none of these is ever nought, and their running totals
# only grow through a year. The net lines (3, 6, 9) can legitimately fall.
GROSS = TOTAL_INCOME + ('operating_expenses',)
INCOME = set(INCOME_LINES) | {'total_income'}
FIELDS = LINES | {'customer_funds', 'loans_to_deposits'} | INCOME
# A year's own totals, for a year the page has no other row for
# (`cells(..., totals=True)`): balance lines 14, 25, 30 and 1, and line 11.
TOTAL_LINES = {'total_assets', 'total_liabilities', 'total_equity', 'cash'}
PROFIT_LINE = {'net_income': '11'}
# The page's generic name for a bank's top line («Совокупные доходы»).
ALIASES = {'net_revenue': 'total_income'}
_QUARTER = 'Q'


def _income_row(row, lines=INCOME_LINES):
    return (row['source_form'] == 'BANK_PL' and lines.get(row.get('metric_id')) == row.get('source_code')
            and row.get('unit') == 'UZS_thousand')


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


def _usable(cell):
    return bool(cell) and cell.get('value') is not None and cell.get('quality') in {'valid', 'warn'}


def _derived(metric, value, components, formula):
    return {**components[0], 'metric_id': metric, 'raw_label': metric.replace('_', ' ').capitalize(),
            'source_form': 'DERIVED', 'source_code': None, 'raw_value': None, 'value': str(value),
            'components': list(components), 'formula': formula, 'origin': 'UZStock_calculated',
            'quality': 'warn' if any(p['quality'] == 'warn' for p in components) else 'valid'}


def _noninterest_net(selected):
    """Non-interest income with currency dealing net (bank_income.fx_net), or
    None where the currency lines leave the filed 4е standing."""
    cells = [selected.get(m) for m in ('noninterest_income', 'noninterest_expense', 'fx_income', 'fx_expense')]
    if not all(_usable(c) for c in cells):
        return None
    ni, ne, gain, loss = (Decimal(c['value']) for c in cells)
    net = bank_income.fx_net(ni=ni, ne=ne, gain=gain, loss=loss)
    if net['FX'] is None:
        return None
    return _derived('noninterest_income', net['NI'], [cells[0], cells[2], cells[3], cells[1]],
                    bank_income.NONINTEREST_FORMULA)


def _total(parts):
    if not all(_usable(p) for p in parts):
        return None
    interest, noninterest = parts
    # Not by its having components: a quarter's filed line has two, the running totals it is the difference of.
    netted = noninterest.get('formula') == bank_income.NONINTEREST_FORMULA
    lines = {'interest': Decimal(interest['value'])}
    if netted:
        filed, gain, loss, expense = noninterest['components']
        value = bank_income.total_income(interest=lines['interest'], ni=Decimal(filed['value']),
                                         ne=Decimal(expense['value']), gain=Decimal(gain['value']),
                                         loss=Decimal(loss['value']))
    else:
        value = lines['interest'] + Decimal(noninterest['value'])
    return {**_derived('total_income', value, parts, bank_income.FORMULA if netted else bank_income.GROSS_FORMULA),
            'raw_label': 'Total income'}


_PASSIVE_CODES = ('14', '25', '30', '31')

# What refused a form's figure, by the reason the page names it under
# (Financials.jsx gapReason). A figure the form states and its checks refuse
# is never «not collected» (MISSING_FINANCIAL_FIELDS): GRBK's 2021 annual
# states both sides of its balance, 43% apart, and said «данные ещё не
# получены». The sides disagreeing is BALANCE_MISMATCH wherever it is found
# (server.company.quality_marks for a commercial balance).
REFUSALS = {'SOURCE_BALANCE_MISMATCH': 'BALANCE_MISMATCH', 'STATEMENT_CHECKS_FAILED': 'LINE_CHECK_FAILED',
            'LINE_CHECK_FAILED': 'LINE_CHECK_FAILED', 'LINES_COPIED': 'LINES_COPIED',
            'INCONSISTENT_CUMULATIVE_INCOME': 'INCONSISTENT_CUMULATIVE_INCOME', 'ZERO_GROSS_LINE': 'ZERO_GROSS_LINE'}


def refusal(cell):
    """The page's reason for a refused cell. A quarter is its running total
    less the one before (periods.calculate): with its own running total read
    and the earlier one missing, what is lacking is the prior period."""
    reason = cell.get('reason')
    if reason == 'PERIOD_COVERAGE_MISSING':
        return 'MISSING_COMPARATIVE_INPUT' if cell.get('components') else 'MISSING_FINANCIAL_FIELDS'
    return REFUSALS.get(reason, 'MISSING_FINANCIAL_FIELDS')


def total_refusal(parts):
    """Why total income (interest + non-interest) is refused: the first
    part's own reason (refusal), or None where neither part was refused."""
    return next((code for p in parts if p.get('reason') and (code := refusal(p)) != 'MISSING_FINANCIAL_FIELDS'), None)


def _refused(cell):
    """A refused total's note: its reason, and for two sides that disagree
    both of them (thousands), as a commercial balance's note states them."""
    note = {'code': refusal(cell)}
    issue = next((i for i in cell.get('reconciliation_issues') or () if i.get('code') == 'SOURCE_BALANCE_MISMATCH'), None)
    if note['code'] == 'BALANCE_MISMATCH' and issue:
        note.update(assets=Decimal(issue['reported_total']), equity_and_liabilities=Decimal(issue['reconciled_total']))
    return note


def _passive_totals(rows):
    """A statement whose «14. Итого активов» is blank or nought takes line 31
    as its asset total where 31 = 25 + 30 (catalogue.fields.passive_asset_total:
    TNBN 2017 typed its total a row high; GRBK 2024 shifted its funding side
    too and is refused). The cell keeps line 31's evidence and says what it
    stands in for (``passive_total``), so the passport can show the check."""
    from catalogue.fields import passive_asset_total

    def amount(row):
        return Decimal(row['value']) if row and row.get('value') is not None else None

    statements = defaultdict(dict)
    for row in rows:
        if row['source_form'] == 'BANK_BS' and row.get('source_code') in _PASSIVE_CODES and row.get('unit') == 'UZS_thousand':
            statements[(row.get('source_version'), row['period_end'])].setdefault(row['source_code'], row)
    replaced, added = set(), []
    for lines in statements.values():
        assets, liabilities, equity, passive = (amount(lines.get(code)) for code in _PASSIVE_CODES)
        if lines.get('31', {}).get('quality') not in {'valid', 'warn'}:
            continue
        if passive_asset_total(*(None if v is None else float(v) for v in (assets, liabilities, equity, passive))) is None:
            continue
        if '14' in lines:
            replaced.add(id(lines['14']))
        added.append({**lines['31'], 'metric_id': 'total_assets', 'passive_total': {
            'filed': assets, 'liabilities': liabilities, 'equity': equity}})
    return [row for row in rows if id(row) not in replaced] + added


def cells(ticker, issuer_id, kind, periods, withheld=None, failed=None, totals=False, refused=None):
    """Per period, the bank's usable lines. ``withheld``, when given, receives
    the reason a period's total income was refused (total_refusal);
    ``failed`` the income lines held back by the form's arithmetic. With
    ``totals`` the balance totals and net profit (TOTAL_LINES, PROFIT_LINE)
    are read as well, and ``refused`` receives, for each one the checks held
    back, its note (``_refused``: the page's reason, and the two sides of a
    balance that disagree)."""
    fields = FIELDS | TOTAL_LINES if totals else FIELDS
    income_lines = {**INCOME_LINES, **PROFIT_LINE} if totals else INCOME_LINES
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
    # Every filing at once: a quarterly opening column is dated by the other
    # filings' closing balances, and an income line is checked against last
    # year's same-date filing (observations.nsbu, bank_form.checked).
    bank_forms = [{**doc, 'rows': lines} for doc in documents
                  if (lines := [r for r in doc['rows'] if r['source_form'] in {'BANK_BS', 'BANK_PL'}])]
    statement_end = {doc['source_version']: doc['period_end'] for doc in bank_forms}
    filed = observations.nsbu(bank_forms)
    for row in _passive_totals(filed) if totals else filed:
        end = statement_end[row['source_version']]
        if row['source_form'] == 'BANK_BS' and row['period_end'] in wanted and row['metric_id'] in fields:
            source.append({**row, 'statement_period_end': end})
        elif end in income_wanted and _income_row(row, income_lines):
            income[row['metric_id']].append({**row, 'statement_period_end': end})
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
            broken = sorted(m for m in income if m not in INPUT_ONLY
                            and selected[m].get('reason') in {'LINE_CHECK_FAILED', 'LINES_COPIED'})
            if broken and failed is not None:
                failed[period] = broken
            netted = _noninterest_net(selected)
            if netted:
                selected['noninterest_income'] = netted
            for metric in INPUT_ONLY:
                selected.pop(metric, None)
            parts = [selected.get(m) or {} for m in TOTAL_INCOME]
            total = _total(parts)
            if total:
                selected['total_income'] = total
            elif withheld is not None:
                reason = total_refusal(parts)
                if reason:
                    withheld[period] = reason
        kept = {key: c for key, c in selected.items()
                if c.get('quality') in {'valid', 'warn'} and c.get('value') is not None}
        if totals and refused is not None:
            held_back = {metric: _refused(selected[metric]) for metric in TOTAL_LINES | set(PROFIT_LINE)
                         if metric in selected and metric not in kept and selected[metric].get('reason')}
            if held_back:
                refused[period] = held_back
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
            if cell.get('components'):
                entry['derived'] = True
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


def passport(ticker, period, field, totals=False):
    """The value passport of a bank line; with ``totals`` also of a balance
    total or net profit (`cells(..., totals=True)`), for a year the page took
    from the bank form alone."""
    from catalogue import filings
    from catalogue.organization import organization_kind
    issuer = filings.get_company_index(ticker) or {}
    kind = organization_kind(ticker, name=issuer.get('company_name'), sector=issuer.get('sector'))
    key = ALIASES.get(field, field) if kind == 'bank' else field
    if totals and key == 'net_profit':
        key = 'net_income'
    cell = cells(ticker, issuer.get('org_id'), kind, [period], totals=totals).get(period, {}).get(key)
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
    passive = cell.get('passive_total')
    if passive:
        # TNBN 2017: line 14 is nought; the total is line 31, which 25 + 30 make.
        scaled = {k: None if v is None else int(Decimal(v) * 1000) for k, v in passive.items()}
        return {**base, 'status': 'PASSIVE_TOTAL', 'value': int(Decimal(cell['value']) * 1000),
                'filed_value': scaled['filed'], 'liabilities': scaled['liabilities'], 'equity': scaled['equity'],
                'filing_links': [{'url': original['source_url'], 'period': period, 'code': ''}],
                'reason': 'Line 14 of the filing is blank or nought; line 31, which its sections add up to, is shown.'}
    if (key in LINES or key in INCOME_LINES or key in TOTAL_LINES or key in PROFIT_LINE) and not cell.get('components'):
        return {**base, 'status': 'SOURCED', 'source': source}
    return {**base, 'status': 'DERIVED', 'formula': cell['formula'], 'source': source,
            'inputs': [part['metric_id'] for part in parts]}
