"""Convert approved source records into normalized, traceable observations."""
from decimal import Decimal


# A source discrepancy above the rounding allowance is always disclosed.
# Up to 0.1% of BOTH the filed and reconciled total is usable with a warning;
# larger discrepancies, zero totals and sign conflicts remain blocked, but for
# a part of a year the filing itself may show which line alone is wrong (_slip).
RECONCILIATION_RELATIVE_LIMIT = Decimal('0.001')


def _bank_balance_column_issues(rows):
    balance = [r for r in rows if r.get('source_form') == 'BANK_BS']
    issues = {}
    controls = {'total_assets', 'total_liabilities', 'total_equity_liabilities'}
    for side in ('current', 'previous'):
        amounts = [Decimal(r[side]['value']) for r in balance if r[side].get('value') is not None]
        if amounts and not any(amounts) and any(
                r.get('metric_id') == 'total_assets' and r[side].get('value') is not None for r in balance):
            issues[side] = 'EMPTY_BANK_BALANCE_COLUMN'
        elif amounts:
            totals = {r['metric_id']: Decimal(r[side]['value']) for r in balance
                      if r.get('metric_id') in controls and r[side].get('value') is not None}
            if totals.keys() == controls and not any(totals.values()):
                # Some legacy forms populate a few detail lines in the otherwise
                # unused column, including positive loans against zero total assets.
                issues[side] = 'BANK_BALANCE_TOTALS_UNRESOLVED'
    # In some historical forms only the left column contains a balance, and
    # the right column is entirely zero. The layout cannot establish which
    # date the populated column represents.
    if 'current' in issues and 'previous' not in issues:
        issues['previous'] = 'BANK_BALANCE_DATE_UNRESOLVED'
    return issues


# The bank balance's subtotals: (subtotal, its gross details, allowance, net line).
BANK_SUBTOTALS = (('4', ('4а', '4б'), '4в', '4г'), ('5а', (), '5б', '5в'), ('7', ('7а', '7б'), '7в', '7г'),
                  ('8а', (), '8б', '8в'), ('12', ('12а', '12б'), '12в', '12г'),
                  ('26', ('26а', '26б'), None, None), ('28', ('28а', '28б', '28в'), None, None))
# Subtotals the form's lettered lines exhaust (4 = 4а + 4б). Lines 12 and 28
# hold more than their lettered lines in most filings (ALKB 2024: 12 = 349 bn
# beside 12б = 159 bn and 12а = 0), so a shortfall there proves nothing.
EXHAUSTED = {'4', '7', '26'}


def _unfilled_bank_lines(rows):
    """{(url, sheet, side): codes} of bank balance lines left at nought (or
    below) that their own subtotal contradicts in the same column.

    Gross details all nonpositive under a positive subtotal or net line
    (TRSB 2023: line 4 = 1 036 819 478, 4а = 4б = 0; SQBN 2025 loans; HMKB
    2018 net loans only), and a net line at nought beside a positive gross
    amount the allowance does not use up (AGBA 9M 2026 7г; INFB 2023 5в).
    A nought detail of a subtotal its details fill to under half (TRSB 2022
    4а beside 43 thousand of metals) is unfilled too.
    A filed nought the subtotal agrees with (INFB 2023 4а beside metals
    only) stays a nought.
    """
    columns = {}
    for row in rows:
        if row.get('source_form') != 'BANK_BS':
            continue
        for side in ('current', 'previous'):
            source = row[side]
            if source.get('quality') == 'valid' and source.get('value') is not None:
                key = (row.get('source_url'), row.get('sheet'), side)
                columns.setdefault(key, {}).setdefault(row.get('source_code'), set()).add(Decimal(source['value']))
    unfilled = {}
    for key, found in columns.items():
        amount = {code: next(iter(values)) for code, values in found.items() if len(values) == 1}
        for parent, details, allowance, net in BANK_SUBTOTALS:
            stated = [amount[code] for code in (parent, net) if code in amount]
            if details and stated and max(stated) > 0 and all(amount.get(code, 1) <= 0 for code in details):
                unfilled.setdefault(key, set()).update(details)
            elif details and amount.get(parent) == 0 and sum(amount.get(code, 0) for code in details) > 0:
                unfilled.setdefault(key, set()).add(parent)   # BRBN 2020: 26 = 0 under 26а = 1 854 bn
            elif (parent in EXHAUSTED and amount.get(parent, 0) > 0 and all(code in amount for code in details)
                  and sum(amount[code] for code in details) < amount[parent] / 2):
                # TRSB 2022: 4 = 1 476 bn, 4б = 43 thousand, 4а = 0.
                unfilled.setdefault(key, set()).update(code for code in details if amount[code] == 0)
            gross = max([amount.get(parent, 0), sum(amount.get(code, 0) for code in details)])
            if net and amount.get(net) == 0 and gross > 0 and abs(amount.get(allowance) or 0) < gross:
                unfilled.setdefault(key, set()).add(net)
    return unfilled


# The balance's sections: total and the lines it adds up. An asset net line
# left unfilled counts at its gross amount for this check only.
BANK_SECTIONS = (('14', ('1', '2', '3', '4г', '5в', '6', '7г', '8в', '9', '10', '11', '12г', '13')),
                 ('25', tuple(str(code) for code in range(15, 25))), ('30', ('26', '27', '28', '29')))


def _copied_bank_lines(rows):
    """{(url, sheet, side): codes} of one positive amount filed on two lines of
    a section that then misses its total by over 1% (AGBA 2021: 19 = 21 =
    16 737 bn and lines 15–24 add to 45 979 bn against 30 625 bn; BRBN 2024:
    2 = 3). The filing does not say which line holds it, so neither does.
    In the local filings of 2020–2026 no section that adds up has two equal
    lines."""
    columns = {}
    for row in rows:
        if row.get('source_form') != 'BANK_BS':
            continue
        for side in ('current', 'previous'):
            source = row[side]
            if source.get('quality') == 'valid' and source.get('value') is not None:
                columns.setdefault((row.get('source_url'), row.get('sheet'), side), {}).setdefault(
                    row.get('source_code'), Decimal(source['value']))
    nets = {net: (parent, details) for parent, details, _, net in BANK_SUBTOTALS if net}
    copied = {}
    for key, amount in columns.items():
        for total, lines in BANK_SECTIONS:
            if not amount.get(total):
                continue
            parts = []
            for code in lines:
                value = amount.get(code, Decimal(0))
                if not value and code in nets:
                    parent, details = nets[code]
                    value = amount.get(parent) or sum(amount.get(c, Decimal(0)) for c in details)
                parts.append(value)
            if abs(sum(parts) - amount[total]) <= Decimal('0.01') * abs(amount[total]) + 1:
                continue
            seen = {}
            for code in lines:
                value = amount.get(code)
                if value and value > 0:
                    if value in seen:
                        copied.setdefault(key, set()).update((seen[value], code))
                    seen[value] = code
    return copied


def _single_period_bank_rows(doc):
    """Read a dated bank balance whose asset and funding sections share one amount heading."""
    from .nsbu import cell
    from .share_disclosures import filing_key

    rows = doc['rows']
    if doc.get('template') != 'bank':
        return rows
    groups = {}
    for row in rows:
        if row.get('source_form') == 'BANK_BS':
            groups.setdefault((row.get('source_url'), row.get('sheet')), []).append(row)
    columns = {}
    for form in doc.get('source_forms', []):
        url = form.get('source_url')
        filing = filing_key(url)
        if not filing or filing[:2] != ('bank', 'quarter') or not form.get('source_coverage', {}).get('complete'):
            continue
        for sheet in form.get('sheets', []):
            key = (url, sheet.get('sheet', sheet.get('name')))
            balance = groups.get(key, [])
            controls = [r for r in balance if r.get('source_code') in {'14', '25', '30', '31'}]
            if len(controls) != 4 or len({r['source_code'] for r in controls}) != 4:
                continue
            amounts = {r['source_code']: r['previous' if r['source_code'] == '14' else 'current']['value']
                       for r in controls}
            if any(v is None or Decimal(v) <= 0 for v in amounts.values()):
                continue
            if not Decimal(amounts['14']) == Decimal(amounts['31']) == Decimal(amounts['25']) + Decimal(amounts['30']):
                continue
            # All asset rows through line 14 use the left cell. Funding starts at line 15.
            # Any nonzero amount on the opposite side could represent another period.
            split = {}
            for r in balance:
                code = str(r.get('source_code') or '')
                digits = code[:2] if code[:2].isdigit() else code[:1]
                if not digits.isdigit() or not isinstance(r.get('row'), int):
                    break
                number = int(digits)
                side, unused = ('previous', 'current') if number <= 14 else ('current', 'previous')
                other = r[unused]
                if other['quality'] not in ('missing', 'valid') or (other['value'] is not None and Decimal(other['value']) != 0):
                    break
                split[r['row']] = side
            else:
                first_row = min(split)
                headers = [line['cells'] for line in sheet.get('source_rows', [])
                           if line.get('cells') and isinstance(line.get('row'), int) and line['row'] < first_row]
                dates = {str(line[1])[:10] for line in headers if len(line) > 1
                         and str(line[0]).strip().lower().replace('ё', 'е') == 'дата отчетности:'}
                categories = [[str(v).strip().lower() for v in line if v is not None and str(v).strip()]
                              for line in headers if str(line[0]).strip().lower() == 'категории']
                if dates == {doc['period_end']} and categories == [['категории', '(тыс.сум.)']]:
                    columns[key] = split
    if not columns:
        return rows
    normalized = []
    for r in rows:
        source_side = columns.get((r.get('source_url'), r.get('sheet')), {}).get(r.get('row'))
        if source_side and r['source_form'] == 'BANK_BS':
            r = {**r, 'current': r[source_side], 'previous': cell(None)}
        normalized.append(r)
    return normalized


def _single_heading(sheet):
    """True when the sheet's amount heading names one column: «Категории | (тыс.сум.)»."""
    for line in sheet.get('source_rows', []):
        cells = line.get('cells') or []
        if cells and str(cells[0]).strip().lower() == 'категории':
            return [str(v).strip().lower() for v in cells if v is not None and str(v).strip()] == ['категории', '(тыс.сум.)']
    return False


def _detail_column_bank_rows(doc, rows):
    """Merge a one-date bank balance that puts lettered details in the left
    column and totals in the right one (HMKB Q4 2016–2021): both columns are
    the same date, so each line takes the column it is filled in.

    Read as «previous | current» such a form loses every detail line: gross
    loans 0, «Кредиты / депозиты» 0. The merge needs a single amount heading,
    no line filled in both columns, totals that balance in the right column,
    and the loan details on the left adding up to the net loans on the right.
    """
    from .nsbu import cell
    if doc.get('template') != 'bank':
        return rows
    sheets = {(form.get('source_url'), sheet.get('sheet', sheet.get('name'))): sheet
              for form in doc.get('source_forms', []) for sheet in form.get('sheets', [])}
    groups = {}
    for row in rows:
        if row.get('source_form') == 'BANK_BS':
            groups.setdefault((row.get('source_url'), row.get('sheet')), []).append(row)
    merged = set()

    def amount(row, side):
        value = row[side].get('value')
        return Decimal(value) if value is not None and row[side].get('quality') == 'valid' else None

    for key, balance in groups.items():
        if key not in sheets or not _single_heading(sheets[key]):
            continue
        if any((amount(r, 'current') or 0) and (amount(r, 'previous') or 0) for r in balance):
            continue
        by_code = {str(r.get('source_code')): r for r in balance}
        totals = {code: amount(by_code[code], 'current') if code in by_code else None for code in ('14', '25', '30', '31')}
        if any(v is None or v <= 0 for v in totals.values()) or not totals['14'] == totals['31'] == totals['25'] + totals['30']:
            continue
        details = [by_code.get(code) for code in ('7а', '7б', '7в', '7г')]
        if any(r is None for r in details):
            continue
        gross, leases, allowance = (amount(r, 'previous') or 0 for r in details[:3])
        if not gross or gross + leases - allowance != (amount(details[3], 'current') or 0):
            continue
        merged.add(key)
    if not merged:
        return rows
    result = []
    for r in rows:
        if r.get('source_form') == 'BANK_BS' and (r.get('source_url'), r.get('sheet')) in merged:
            side = 'previous' if (amount(r, 'previous') or 0) and not (amount(r, 'current') or 0) else 'current'
            r = {**r, 'current': r[side], 'previous': cell(None)}
        result.append(r)
    return result


def _quarter_start(end):
    """The closing date of the quarter before the one ending on ``end``."""
    year, month = int(end[:4]), int(end[5:7])
    if month <= 3:
        return f'{year - 1}-12-31'
    month -= 3
    return f'{year}-{month:02d}-{30 if month in (6, 9) else 31}'


def _bank_column_plan(documents, prepared):
    """Date the left (opening) column of every quarterly bank balance.

    The form's two amount columns carry no heading. The right one is the
    reporting date; the left one is the opening balance, which banks read as
    the start of the quarter (AGBA 9M 2026 left = its Q2 closing, Openinfo
    reports 1296/1317) or as the start of the year (ORFI). Before the
    second quarter both are the same date. Later, the left column is dated
    only by a filed closing balance it equals, to the unit, in total assets;
    otherwise it is left undated.

    A balance filed wholly in the left column (SQBN, BRBN Q2/Q3 2026) is the
    reporting date when its totals balance and it is not any known opening
    balance (at least one of them filed). Its equity then moves from the year
    end by the period's profit (SQBN: +1 077 bn in H1 against 1 105 bn net
    profit); an opening column with an empty closing one would not.

    Returns {document index: (opening date or None, left column is the reporting date)}.
    """
    from .share_disclosures import filing_key

    def total(rows, side, code='14'):
        row = next((r for r in rows if r.get('source_form') == 'BANK_BS' and r.get('source_code') == code), None)
        cell = (row or {}).get(side) or {}
        return Decimal(cell['value']) if cell.get('value') is not None and cell.get('quality') == 'valid' else None

    closings = {}
    candidates = []
    for index, (doc, rows) in enumerate(zip(documents, prepared)):
        if doc.get('template') != 'bank' or doc.get('quality') == 'blocked':
            continue
        balance = [r for r in rows if r.get('source_form') == 'BANK_BS']
        if not balance:
            continue
        closing = total(balance, 'current')
        if closing and closing > 0:
            closings.setdefault(doc['period_end'], set()).add(closing)
        keys = {filing_key(r.get('source_url')) for r in balance}
        if len(keys) == 1 and (key := keys.pop()) and key[:2] == ('bank', 'quarter'):
            candidates.append(index)
    plan = {}
    for index in sorted(candidates, key=lambda i: documents[i]['period_end']):
        doc, balance = documents[index], [r for r in prepared[index] if r.get('source_form') == 'BANK_BS']
        end = doc['period_end']
        openings = list(dict.fromkeys((f'{int(end[:4]) - 1}-12-31', _quarter_start(end))))
        left = total(balance, 'previous')
        current = [Decimal(r['current']['value']) for r in balance if r['current'].get('value') is not None]
        previous = [Decimal(r['previous']['value']) for r in balance if r['previous'].get('value') is not None]
        dated = next((day for day in openings if left is not None and left in closings.get(day, ())), None)
        if dated or (len(openings) == 1 and (not current or any(current))):
            plan[index] = (dated or openings[0], False)
        elif current and not any(current) and previous and any(previous):
            totals = [total(balance, 'previous', code) for code in ('14', '25', '30', '31')]
            known = any(day in closings for day in openings)
            balanced = None not in totals and totals[0] > 0 and totals[0] == totals[3] == totals[1] + totals[2]
            plan[index] = (None, bool(known and balanced))
            if plan[index][1]:
                closings.setdefault(end, set()).add(left)
        else:
            plan[index] = (None, False)
    return plan


def _split_bank_columns(rows):
    """A balance filed in two parts, one in each amount column, as their sum.

    TNBN's nine months of 2026 (Openinfo 1304) puts the sum part on the left
    and the currency part on the right: 13 360 and 9 165 bn of assets, 2 727 bn
    of equity and none. The Central Bank's 22 525 bn for 1 October 2026 is
    their sum. The form names neither column, so the arithmetic decides:
    neither column adds up on its own (line 14 = 25 + 30) and the two together
    do, to the unit, in lines 14, 25, 30 and 31 and, where filed, in the lines
    equity and its capital are made of. An opening and a closing balance each
    add up; a slip in one of them leaves the sum off by it.
    """
    from .nsbu import cell
    balance = [r for r in rows if r.get('source_form') == 'BANK_BS']
    totals = {code: next((r for r in balance if r.get('source_code') == code), None) for code in ('14', '25', '30', '31')}
    if None in totals.values():
        return rows

    def amounts(side):
        cells = [r.get(side) or {} for r in totals.values()]
        return None if any(c.get('value') is None for c in cells) else [Decimal(c['value']) for c in cells]
    left, right = amounts('previous'), amounts('current')
    if left is None or right is None or left[0] <= 0 or right[0] <= 0:
        return rows

    def adds_up(v):
        return v[0] == v[1] + v[2] == v[3]
    if adds_up(left) or adds_up(right) or not adds_up([a + b for a, b in zip(left, right)]):
        return rows
    both_of = {r.get('source_code'): [(r.get(side) or {}).get('value') for side in ('previous', 'current')] for r in balance}

    def made_of(total, parts):
        """Whether the parts filed make the total. One at nought may be a
        heading left unfilled (IPKY's line 26 over 532 bn of 26а), which says
        nothing against the total."""
        whole, *lines = [sum(Decimal(v or 0) for v in both_of.get(code) or ()) for code in (total, *parts)]
        return not whole or not all(lines) or abs(whole - sum(lines)) <= 1
    if not made_of('30', ('26', '27', '28', '29')) or not made_of('26', ('26а', '26б')):
        return rows
    out = []
    for row in rows:
        a, b = row.get('previous') or {}, row.get('current') or {}
        if row.get('source_form') == 'BANK_BS' and (a.get('value') is not None or b.get('value') is not None):
            both = str(Decimal(a.get('value') or 0) + Decimal(b.get('value') or 0))
            row = {**row, 'current': {**(b if b.get('value') is not None else a), 'value': both, 'parts': [a.get('value'), b.get('value')]}, 'previous': cell(None)}
        out.append(row)
    return out


def _prepared(documents):
    from . import bank_form
    filings = bank_form.prior_filings(documents)
    # The bank income statement is held to the form's arithmetic here, so
    # every reader gets the same lines (prior = last year's same-date filing).
    return [bank_form.checked(_split_bank_columns(_detail_column_bank_rows(doc, _single_period_bank_rows(doc))),
                              filings.get(f"{int(doc['period_end'][:4]) - 1}{doc['period_end'][4:]}"))
            for doc in documents]


def closing_in_left_column(documents) -> set[str]:
    """Period ends of the bank filings whose own balance stands in the form's
    left («на начало») column, the right one at nought (SQBN's nine months
    of 2026): `nsbu` reads that column as the period's, and so must every
    check of the filing."""
    plan = _bank_column_plan(documents, _prepared(documents))
    return {documents[index]['period_end'] for index, (_, left) in plan.items() if left}


def nsbu(documents):
    from .nsbu import cell
    result = []
    prepared = _prepared(documents)
    plan = _bank_column_plan(documents, prepared)
    for index, (doc, rows) in enumerate(zip(documents, prepared)):
        end, year = doc['period_end'], int(doc['period_end'][:4])
        scale = Decimal(doc.get('unit_scale') or 1000)
        opening, left_is_current = plan.get(index, (f'{year-1}-12-31', False))
        if left_is_current:
            rows = [{**r, 'current': r['previous'], 'previous': cell(None)} if r.get('source_form') == 'BANK_BS' else r
                    for r in rows]
        bank_issues = _bank_balance_column_issues(rows)
        if opening is None and 'previous' not in bank_issues:
            bank_issues['previous'] = 'BANK_BALANCE_DATE_UNRESOLVED'
        elif opening is not None and index in plan and bank_issues.get('previous') == 'BANK_BALANCE_DATE_UNRESOLVED':
            del bank_issues['previous']   # a filed closing balance dates it
        unfilled = _unfilled_bank_lines(rows)
        copied = _copied_bank_lines(rows)
        for row in rows:
            for side in ('current', 'previous'):
                source = row[side]
                when = (end if side == 'current' else
                        (opening or f'{year-1}-12-31') if row['kind'] == 'stock' and row['source_form'] == 'BANK_BS' else
                        f'{year-1}-12-31' if row['kind'] == 'stock' else f'{year-1}{end[4:]}')
                value = str(Decimal(source['value']) * scale / 1000) if source.get('value') is not None and doc['quality'] != 'blocked' else None
                quality = 'blocked' if doc['quality'] == 'blocked' else source['quality']
                filed = source.get('filed_amount') if doc['quality'] != 'blocked' else None
                stated = {'filed_value': str(Decimal(source['filed_value']) * scale / 1000)} if source.get('filed_value') is not None else {}
                reason = 'UNIT_UNRESOLVED' if doc['quality'] == 'blocked' else source.get('reason')
                if row['source_form'] == 'BANK_BS' and side in bank_issues and value is not None:
                    value, quality, reason = None, 'blocked', bank_issues[side]
                elif (row['source_form'] == 'BANK_BS' and value is not None
                      and row.get('source_code') in unfilled.get((row.get('source_url'), row.get('sheet'), side), ())):
                    value, quality, reason = None, 'blocked', 'UNFILLED_BANK_LINE'
                elif (row['source_form'] == 'BANK_BS' and value is not None
                      and row.get('source_code') in copied.get((row.get('source_url'), row.get('sheet'), side), ())):
                    value, quality, reason, filed = None, 'blocked', 'LINES_COPIED', source['value']
                result.append({**{k:v for k,v in row.items() if k not in {'current', 'previous'}},
                               **{k: v for k, v in source.items() if k != 'filed_amount'}, **stated, 'value': value, 'quality': quality,
                               **({'filed_amount': str(Decimal(filed) * scale / 1000)} if filed is not None else {}),
                               'standard': 'NSBU', 'scope': doc['scope'], 'issuer_id': doc['issuer_id'],
                               'period_end': when, 'period_start': when if row['kind'] == 'stock' else when[:4] + '-01-01',
                               'role': 'PRIMARY' if side == 'current' else 'COMPARATIVE',
                               'source_version': doc['source_version'], 'published_at': doc.get('published_at'),
                               'previous_version': doc.get('previous_version'),
                               'accounting_model': 'legacy' if doc.get('template') == 'insurance' else None,
                               'currency': doc.get('currency'), 'unit_scale': doc.get('unit_scale'),
                               'normalization': 'raw × unit_scale / 1000',
                               'reason': reason})
    return result


def _reconciled_income_rows(payload):
    """Expose the approved statement evidence used to reconcile net income."""
    meta = payload['classification']
    end = meta['period_end']
    reported = {r.get('metric_id') for r in payload.get('source_rows') or []
                if r.get('source_form') == 'PL' and r.get('period_end') == end
                and r.get('period_start') == meta['period_start']}
    reconciliation = payload.get('income_reconciliation') or {}
    for name, metric in (('pretax', 'profit_before_tax'), ('tax', 'income_tax')):
        item = reconciliation.get(name)
        if metric in reported or not item or item.get('column_year') != int(end[:4]):
            continue
        yield {**item, 'metric_id': metric, 'source_form': 'PL', 'source_code': None,
               'origin': 'income_reconciliation', 'kind': 'flow', 'unit': 'UZS_thousand',
               'currency': meta['currency'], 'unit_scale': meta['unit_scale'],
               'period_start': meta['period_start'], 'period_end': end, 'quality': 'valid'}


_LEGACY_BALANCE_METRICS = {
    'due_from_banks': 'bank_balances',
    'inventories': 'inventory',
    'investment_securities': 'debt_equity_investments',
    'issued_debt': 'debt_securities_issued',
    'other_borrowed_funds': 'borrowings',
    'other_borrowings': 'borrowings',
    'prepaid_income_tax': 'current_tax_assets',
}


# Some reviewed imports used a different metric name for the same signed line.
# Require both the old identifier and an exact caption in the statement registry.
_REVIEWED_IFRS_NAMES = {
    'lease_liabilities_long': {'lease_liabilities_noncurrent'},
    'lease_liabilities_short': {'lease_liabilities_current'},
    'noncurrent_lease_liabilities': {'lease_liabilities_noncurrent'},
    'net_fx_gains': {'fx_gain_loss'},
    'long_term_borrowings': {'borrowings_long'},
    'short_term_borrowings': {'borrowings_short'},
    'deferred_tax_asset': {'deferred_tax_assets'},
    'deferred_tax_liabilities': {'deferred_tax_liability'},
    'receivables': {'trade_receivables', 'trade_other_receivables'},
    'payables': {'trade_payables', 'trade_other_payables'},
    'reinsurers_share_reserves': {'reinsurer_share_reserves'},
    'admin_expenses': {'admin_expense'},
    'selling_expenses': {'selling_expense'},
    'other_operating_expenses': {'other_operating_expense'},
    'finance_costs': {'finance_cost'},
    'other_comprehensive_income': {'oci'},
    'total_comprehensive_income': {'comprehensive_income'},
    'acquisition_costs': {'acquisition_expense'},
    'acquisition_expenses': {'acquisition_expense'},
    'interest_income_effective_rate': {'interest_eir'},
    'personnel_expenses': {'staff_costs'},
    'ppe_intangibles_purchases': {'capex'},
    'purchase_ppe_intangibles': {'capex'},
    'capex_ppe_intangibles': {'capex'},
    'purchase_ppe_and_intangibles': {'capex'},
}


def canonical_ifrs_metric(row):
    """Keep the reviewed source while resolving exact labels for display and ratios."""
    if row.get('standard') != 'MSFO':
        return row
    metric_id = row.get('metric_id')
    form = row.get('source_form')
    if form == 'BS' and metric_id in _LEGACY_BALANCE_METRICS:
        return {**row, 'metric_id': _LEGACY_BALANCE_METRICS[metric_id], 'source_metric_id': metric_id}
    if not metric_id or metric_id in _REVIEWED_IFRS_NAMES:
        from .ifrs import metric
        resolved = metric(row.get('raw_label') or '', form)
        if resolved and not metric_id:
            return {**row, 'metric_id': resolved}
        if metric_id and resolved in _REVIEWED_IFRS_NAMES[metric_id]:
            return {**row, 'metric_id': resolved, 'source_metric_id': metric_id}
    return row


def ifrs(snapshots, *, canonical_metrics=True):
    from financial_ingestion.investor_eps import published_rows
    result = []
    for snapshot in snapshots:
        payload, meta = snapshot['payload'], snapshot['payload']['classification']
        source = payload.get('source') or {}
        base = {'issuer_id': str(snapshot['org_id']), 'standard': 'MSFO', 'scope': meta['scope'],
                'period_end': meta['period_end'], 'period_start': meta['period_start'],
                'source_version': snapshot['id'], 'source_url': source.get('pdf_url'),
                'published_at': source.get('source_published_at'), 'received_at': source.get('received_at'),
                'role': meta.get('role'),
                'audit_status': meta.get('audit_status', 'unknown'), 'accounting_model': meta.get('accounting_model'),
                'currency': meta.get('currency'), 'unit_scale': meta.get('unit_scale'), 'fx': meta.get('fx')}
        mapped = set()
        for row in [*(payload.get('source_rows') or []), *published_rows(snapshot), *_reconciled_income_rows(payload)]:
            quality, reason = row['quality'], row.get('reason')
            value = None
            if row.get('raw_value') is not None and row.get('unit_scale'):
                factor = Decimal(1)
                if row.get('currency') not in {'UZS', 'shares'}:
                    fx = meta.get('fx') or {}
                    if fx.get('currency') == row['currency'] and fx.get('as_of') == row['period_end']:
                        factor = Decimal(str(fx['rate']))
                    else:
                        quality, reason = 'blocked', 'FX_EVIDENCE_MISSING'
                divisor = 1 if row.get('unit') in {'shares', 'UZS_per_share'} else 1000
                if quality != 'blocked':
                    value = str(Decimal(row['raw_value']) * Decimal(row['unit_scale']) * factor / divisor)
            result.append({**base, **row, 'value': value, 'quality': quality, 'reason': reason,
                           'normalization': 'raw × source scale × verified currency rate / display scale'})
            if row.get('metric_id'):
                mapped.add(row['metric_id'])
        # Older reviewed snapshots remain useful. Their limited coverage is
        # explicit and they never masquerade as a complete original form.
        for metric_id, figure in payload.get('figures', {}).items():
            if metric_id in mapped:
                continue
            value = payload.get('normalized_uzs', {}).get(metric_id)
            if value is None:
                continue
            kind = 'stock' if metric_id in {'cash', 'total_assets', 'total_equity', 'total_liabilities'} else 'flow'
            result.append({**base, **figure, 'metric_id': metric_id, 'kind': kind,
                           'source_form': 'BS' if kind == 'stock' else 'PL', 'source_code': None,
                           'unit': 'UZS_thousand', 'value': str(Decimal(value) / 1000), 'quality': 'valid',
                           'period_start': meta['period_end'] if kind == 'stock' else meta['period_start'],
                           'normalization': 'approved normalized UZS / 1000'})
    return [canonical_ifrs_metric(row) for row in result] if canonical_metrics else result


BALANCE_TOTALS = ('total_assets', 'total_liabilities', 'total_equity')


def _release_balance(values):
    """One filing's assets, liabilities and equity that agree within the site's
    1% stand, whatever its inner lines say (customer's rule, 27.12.2026): a
    section filed wrong (UZAL 2025) or «всего по пассиву» left at nought (KVTS
    2026Q3) is a note for the administrator. The inner lines stay refused, and
    so does a balance its own stated funding total contradicts (CBSK 2021: all
    three totals ×100 beside the right total)."""
    from catalogue.fields import balance_refused

    held = [values.get(field, []) for field in BALANCE_TOTALS]
    if any(len(rows) != 1 for rows in held):
        return
    assets, liabilities, equity = (float(rows[0]['value']) for rows in held)
    if assets <= 0 or balance_refused(assets, equity, liabilities):
        return
    stated = [float(r['value']) for r in values.get('total_equity_liabilities', [])]
    if any(total and balance_refused(assets, total, 0.0) for total in stated):
        return
    for rows in held:
        if rows[0]['quality'] == 'blocked':
            rows[0]['quality'] = 'warn'


def _slip(parts, terms, difference):
    """The one line a mismatch of form 2 is about, where turning its sign alone makes
    the sum exact: an amount in the wrong column (QATT 2026: gross profit in the
    column of losses). None where nothing explains the mismatch. The balance has
    its own rule, _release_balance.

    Only for a part of a year: the ТЗ leaves the columns of finished years as
    they were. Over 928 local filings, 2015-2026: 8 interim sums turned by one
    sign; a sum two signs would mend stays refused."""
    if parts[0].get('standard') != 'NSBU' or parts[0].get('source_form') != 'F2' or parts[0]['period_end'].endswith('-12-31'):
        return None
    turned = [part for part, (_, sign) in zip(parts, terms) if Decimal(part['value']) and abs(difference - 2 * Decimal(part['value']) * sign) <= 1]
    return turned if len(turned) == 1 else None


def check(observations):
    """Flag source arithmetic; never repair a source total by subtraction."""
    issues = []
    groups = {}
    for row in observations:
        key = (row.get('source_version'), row['period_end'], row.get('scope'), row.get('period_start'))
        groups.setdefault(key, []).append(row)
    for (_, end, scope, _), rows in groups.items():
        values = {}
        for row in rows:
            if row.get('metric_id') and row.get('value') is not None and row.get('quality') in {'valid', 'warn'}:
                values.setdefault(row['metric_id'], []).append(row)
        rules = [
            ('SOURCE_BALANCE_MISMATCH', 'total_assets', [('total_assets', 1), ('total_liabilities', -1), ('total_equity', -1)]),
            ('SOURCE_ASSET_SUBTOTAL_MISMATCH', 'total_assets', [('total_assets', 1), ('noncurrent_assets', -1), ('current_assets', -1)]),
            ('SOURCE_PASSIVE_TOTAL_MISMATCH', 'total_assets', [('total_assets', 1), ('total_equity_liabilities', -1)]),
            ('SOURCE_RESERVE_MISMATCH', 'insurance_reserves_net', [('insurance_reserves_gross', 1), ('reinsurer_share_reserves', -1), ('insurance_reserves_net', -1)]),
            ('SOURCE_INSURANCE_BALANCE_MISMATCH', 'total_assets', [('total_assets', 1), ('total_equity', -1), ('insurance_reserves_net', -1), ('nonreserve_liabilities', -1)]),
        ]
        if rows[0].get('standard') == 'NSBU' and any(r.get('source_form') == 'F2' for r in rows):
            rules += [
                ('SOURCE_GROSS_PROFIT_MISMATCH', 'gross_profit', [('revenue', 1), ('cost_of_sales', 1), ('gross_profit', -1)]),
                ('SOURCE_OPERATING_PROFIT_MISMATCH', 'operating_income', [('gross_profit', 1), ('operating_expenses', 1), ('other_operating_income', 1), ('operating_income', -1)]),
                ('SOURCE_NET_PROFIT_MISMATCH', 'net_income', [('profit_before_tax', 1), ('income_tax', 1), ('other_profit_payments', 1), ('net_income', -1)]),
            ]
        for code, total_field, terms in rules:
            if not all(len(values.get(field, [])) == 1 for field, _ in terms):
                continue
            parts = [values[field][0] for field, _ in terms]
            difference = sum(Decimal(part['value']) * sign for part, (_, sign) in zip(parts, terms))
            if abs(difference) > 1:  # one display unit, thousands UZS, permits source rounding
                reported = Decimal(values[total_field][0]['value'])
                total_sign = dict(terms)[total_field]
                reconciled = reported - difference / total_sign
                limit = min(abs(reported), abs(reconciled)) * RECONCILIATION_RELATIVE_LIMIT
                severity = 'warn' if abs(difference) <= limit else 'blocked'
                slip = _slip(parts, terms, difference) if severity == 'blocked' else None
                issue = {'code': code, 'period_end': end, 'scope': scope,
                         'difference': str(difference), 'unit': 'UZS_thousand',
                         'severity': severity, 'metric_id': total_field,
                         'reported_total': str(reported), 'reconciled_total': str(reconciled),
                         'source_version': parts[0].get('source_version')}
                issues.append(issue)
                for row in parts:
                    row.setdefault('reconciliation_issues', []).append(issue)
                    # A later minor mismatch must never erase a blocking one.
                    if row['quality'] != 'blocked':
                        row.update(quality=severity if slip is None or any(row is x for x in slip) else 'warn', reason=code)
        _release_balance(values)
    return issues
