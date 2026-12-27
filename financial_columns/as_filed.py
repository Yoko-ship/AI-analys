"""The amount a filing states on a line the arithmetic checks refused.

A refused cell (`blocked`) is a gap for every calculation, ratio and
comparison. A reader of the statement table may still be shown what was filed,
marked, when the refusal only says that the filing's own lines disagree. Where
it says that the cell holds no amount of that line at all — a nought standing
for a blank, a column nobody can date, row numbers, two filings that differ, a
period held for review — there is nothing to show. The list names the reasons
an amount may be shown for; every other reason, a new one included, hides it.
"""
from decimal import Decimal, InvalidOperation

SHOWN = frozenset({
    'SOURCE_BALANCE_MISMATCH', 'SOURCE_ASSET_SUBTOTAL_MISMATCH', 'SOURCE_PASSIVE_TOTAL_MISMATCH',
    'SOURCE_RESERVE_MISMATCH', 'SOURCE_INSURANCE_BALANCE_MISMATCH',
    'SOURCE_GROSS_PROFIT_MISMATCH', 'SOURCE_OPERATING_PROFIT_MISMATCH', 'SOURCE_NET_PROFIT_MISMATCH',
    'LINE_CHECK_FAILED', 'LINES_COPIED',
})


def amount(cell):
    """The filed amount of a refused cell that may be shown (the cell's unit), else None.

    Forms 1 and 2 keep it in `value`; the bank form empties `value`, so that no
    reader takes it for a figure, and keeps it in `filed_amount`."""
    cell = cell or {}
    if cell.get('quality') != 'blocked' or cell.get('reason') not in SHOWN:
        return None
    raw = cell.get('value') if cell.get('value') is not None else cell.get('filed_amount')
    try:
        number = None if raw is None else Decimal(str(raw))
    except InvalidOperation:
        return None
    return number if number is not None and number.is_finite() else None
