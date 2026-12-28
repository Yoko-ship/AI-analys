"""A bank's income statement (BANK_PL) held to the form's own arithmetic.

Every reader of the bank form — the catalogue table (financial_columns.service)
and the company page (bank_history) — gets the lines this leaves standing,
through observations.nsbu. A line the arithmetic blames is blocked, its filed
amount kept apart from the value (`filed_amount`, financial_columns.as_filed);
nothing is recomputed in its place. The one exception is a total the issuer left at nought over its own filled lines,
when the form's next filed sum confirms their sum (`_built_totals`).
"""
from decimal import Decimal

from . import as_filed

# The form's sums: (line, added lines, subtracted lines). A line that misses
# its sum by more than CHECK_TOLERANCE is not shown (ТЗ v2 §5).
CHECKS = (('3', ('1л',), ('2л',)), ('6', ('3б', '4е'), ('5е',)), ('9', ('6',), ('7з', '8')))
CHECK_TOLERANCE = Decimal('0.01')
# Sums that only confirm a line, never blame one: tax (10 = 9 − 9а, DRBK
# 2020 files line 6 at nought and a line 9 its own tax follows) and the
# interest-expense subtotals (ALKB 2025: 2е sits under its lines because 2б
# is off, and 2л = 2е + 2к confirms it).
CONFIRMING = (('10', ('9',), ('9а',)), ('2л', ('2е', '2к'), ()))
# Operating expenses that repeat another expense line of the same filing are
# that line copied into 7з (AGBA 2023: 7з = 5е): 7з gives way, not line 9.
COPIED_INTO = {'7з': ('5е',)}
# Totals and the lines they add up, leaf lines only.
TOTALS = (('1л', ('1а', '1б', '1в', '1г', '1д', '1е', '1ж', '1з', '1и', '1к')),
          ('2е', ('2а', '2б', '2в', '2г', '2д')), ('2к', ('2ж', '2з', '2и')),
          ('2л', ('2а', '2б', '2в', '2г', '2д', '2ж', '2з', '2и')),
          ('4е', ('4а', '4б', '4в', '4г', '4д')), ('5е', ('5а', '5б', '5в', '5г', '5д')),
          ('7з', ('7а', '7б', '7в', '7г', '7д', '7е', '7ж')))
CHECKED_CODES = {code for line, plus, minus in CHECKS for code in (line, *plus, *minus)} | {'3а'}
# The form's results of its totals: when the totals they are struck from were
# left at nought, so were they (DRBK 2020 files 3, 3б and 6 at nought too).
RESULTS = (('3', ('1л',), ('2л',)), ('3б', ('3',), ('3а',)), ('6', ('3б', '4е'), ('5е',)))


def _holds(get, line, plus, minus):
    """Whether a filed line equals its sum within CHECK_TOLERANCE; None when a line is missing."""
    got, parts = get(line), [get(c) for c in plus + minus]
    if got is None or None in parts:
        return None
    expected = sum(parts[:len(plus)]) - sum(parts[len(plus):])
    return abs(got - expected) <= CHECK_TOLERANCE * max(abs(got), abs(expected)) + 1


def _vouched(amount, codes):
    """The lines another sum of the form confirms, in a statement whose main sums all fail.

    Agrobank's 2023 annual (Openinfo 335) types the net interest income a row
    low (3 = 0, 3а = 1л − 2л) and repeats 5е as 7з, so 3, 6 and 9 all miss
    their sums, while its profit is struck to the unit: 10 = 9 − 9а, 11 = 10.
    Those lines are the filing's, and so are a total equal to its own lines and
    those lines. Without a profit the form confirms there is no statement to
    read (SQB 2024 filed the row numbers 1…21) and nothing is vouched for.
    """
    if not amount('10') or not _holds(amount, '10', ('9',), ('9а',)):
        return set()
    lines = {'9', '9а', '10'}
    if amount('11') == amount('10'):
        lines.add('11')
    for total, parts in (*TOTALS, *((line, plus) for line, plus, minus in CONFIRMING if not minus)):
        parts = tuple(code for code in parts if code in codes)
        if parts and amount(total) and _holds(amount, total, parts, ()):
            lines.update((total, *parts))
    return lines


def _built_totals(amount, codes):
    """Totals filed at nought over filled lines, as the sums of those lines.

    Davr Bank's 2020 annual (Openinfo 228) leaves every total of the income
    statement at nought — 1л, 2е, 2л, 3, 3б, 4е, 5е, 6 — and files the lines
    beneath them; read as filed it had no income at all beside a 118 bn
    profit. The lines' sums stand for the totals, and the results struck from
    them, only when they bring a filed sum of the form that the noughts break
    back within CHECK_TOLERANCE (there: line 9, 117.1 bn from the lines
    against 118.0 bn filed). Lines that do not reach the filed result are not
    the whole statement, and the noughts stay gaps. Of the 61 bank income
    statements of the local copy (2026-12-21) only DRBK 2020 is built.
    """
    built = {}
    for total, lines in TOTALS:
        parts = [amount(c) for c in lines if c in codes]
        if amount(total) == 0 and parts and None not in parts and min(parts) >= 0 and sum(parts) > 0:
            built[total] = sum(parts)
    if not built:
        return {}
    value = lambda c: built.get(c, amount(c))  # noqa: E731
    for line, plus, minus in RESULTS:
        parts = [value(c) for c in plus + minus]
        if amount(line) == 0 and None not in parts and any(c in built for c in plus + minus):
            built[line] = sum(parts[:len(plus)]) - sum(parts[len(plus):])
    evidence = [check for check in CHECKS if check[0] not in built and any(c in built for c in check[1] + check[2])]
    if evidence and all(_holds(value, *check) for check in evidence) and not all(_holds(amount, *check) for check in evidence):
        return built
    return {}


def filed(rows):
    """The amounts of one filing's checked BANK_PL lines, by code."""
    amounts = {}
    for row in rows:
        cell = row.get('current') or {}
        if row.get('source_form') == 'BANK_PL' and row.get('source_code') in CHECKED_CODES and row['source_code'] not in amounts:
            amounts[row['source_code']] = Decimal(cell['value']) if cell.get('value') is not None else None
    return amounts


def checked(rows, prior=None):
    """One filing's BANK_PL lines held to the form's arithmetic.

    A provision (3а) filed with a minus that the form itself deducts (3б = 3 +
    3а, AGBA 9M 2026) is turned to the deduction it is; a real release (3б =
    3 − 3а with 3а < 0) keeps its minus.

    A total filed at nought over filled lines (DRBK 2020: 1л = 0 beside
    1з = 251 bn) is their sum when the form's next filed sum confirms it
    (`_built_totals`), else unfilled. A total below the sum of its own nonnegative
    lines is wrong unless the next sum confirms it (TRSB 2025: 7з = 18 bn
    against 740 bn of 7а…7ж and a line 9 that does not follow; TNBN 2021
    files 7з 10% under its lines and line 9 follows it to the unit). A total
    above its lines is not judged: the parse lacks sub-lines of several form
    versions (AGBA's 7з runs 2–5% above its parsed parts every year).

    When a line misses its sum, the line to blame is, in order: one that
    repeats last year's filing of the same date to the unit (SQB 2021 repeats
    2020's 5е and 9); 7з repeating 5е (AGBA 2023); none, when the next sum
    confirms the line (6 that gives 9); else the line itself. When no sum
    holds at all the statement is not one (SQB 2024 filed the row numbers
    1…21): every line gives way but those another sum of the form confirms
    (`_vouched`). ``prior`` is last year's same-date filing
    (``filed``).
    """
    by_code = {}
    for row in rows:
        if row.get('source_form') == 'BANK_PL' and row.get('source_code'):
            by_code.setdefault(row['source_code'], row)
    if not by_code:
        return rows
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

    def refuse(code, reason):
        cell = (changed.get(code) or by_code[code])[side]
        # A total built here from its lines was not filed.
        kept = reason in as_filed.SHOWN and cell.get('reason') != 'TOTAL_FROM_LINES'
        mark(code, value=None, quality='blocked', reason=reason, filed_amount=cell.get('value') if kept else None)

    def holds(line, plus, minus):
        return _holds(amount, line, plus, minus)

    def confirmed(line, after=0):
        return any(line in (*p, *m) and holds(l, p, m) for l, p, m in (*CHECKS[after:], *CONFIRMING))

    provision, before, after = amount('3а'), amount('3'), amount('3б')
    if provision is not None and provision < 0 and None not in (before, after) and before + provision == after:
        mark('3а', value=str(-provision))
    for code, total in _built_totals(amount, by_code).items():
        mark(code, value=str(total), quality='warn', reason='TOTAL_FROM_LINES')
    verdicts = [holds(line, plus, minus) for line, plus, minus in CHECKS]
    for total, lines in TOTALS:
        got, parts = amount(total), [amount(code) for code in lines if code in by_code]
        if got is None or not parts or None in parts or min(parts) < 0 or not sum(parts):
            continue
        if got == 0:
            refuse(total, 'ZERO_GROSS_LINE')
        elif got < sum(parts) * (1 - CHECK_TOLERANCE) - 1 and not confirmed(total):
            refuse(total, 'LINE_CHECK_FAILED')
    # A line equal to the line it was copied from is that copy, sums or not:
    # once it is blocked the sum it sits in cannot be checked any more.
    for code, sources in COPIED_INTO.items():
        if amount(code) and any(amount(code) == amount(o) for o in sources):
            refuse(code, 'LINES_COPIED')
    if verdicts.count(False) >= 2 and True not in verdicts:
        vouched = _vouched(amount, by_code)
        for code, row in by_code.items():
            if row[side].get('value') is None or code in vouched:
                continue
            if not vouched:
                refuse(code, 'STATEMENT_CHECKS_FAILED')
            elif amount(code) is not None:  # a line refused above keeps the reason of its own
                refuse(code, 'LINE_UNCONFIRMED')
        # The lines refused above are of the same statement: none of its amounts is one.
        for code in [c for c, row in changed.items() if row[side].get('filed_amount') is not None and not vouched]:
            mark(code, filed_amount=None)
    else:
        for index, (line, plus, minus) in enumerate(CHECKS):
            if holds(line, plus, minus) is not False:
                continue
            stale = [code for code in (line, *plus, *minus) if amount(code) and prior.get(code) == amount(code)]
            if stale:
                for code in stale:
                    refuse(code, 'LINES_COPIED')
            elif not confirmed(line, index + 1):
                refuse(line, 'LINE_CHECK_FAILED')
    return [changed.get(r.get('source_code'), r) if r.get('source_form') == 'BANK_PL' and r.get('source_code') in changed
            and by_code.get(r['source_code']) is r else r for r in rows]


def prior_filings(documents):
    """{period_end: filed(...)} of the documents, for ``checked``'s ``prior``."""
    return {doc['period_end']: filed(doc['rows']) for doc in documents}
