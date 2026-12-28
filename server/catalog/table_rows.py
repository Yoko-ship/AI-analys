"""Reading the lines and cells of a statement table (`financial_columns.service.load`)."""
from __future__ import annotations

from typing import Any

from financial_columns import as_filed


def _number(value):
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return int(number) if number.is_integer() else number


def _slot(key) -> str:
    """One reporting period whichever view names it: the template keys the
    year-to-date column by its date, the full view as «asof:<date>»."""
    key = str(key)
    return f'asof:{key}' if len(key) == 10 and key[4] == '-' else key


def lines_of(table):
    """Every line a columns payload carries. The template view shows a chosen
    few as its statement (`rows`) and keeps the rest, with the same
    year-to-date cells, in `chart_rows` and `income_flow_rows`; the full view
    leaves a year-to-date income cell `not_applicable`. Reading `rows` alone
    lost bank line 5б, the currency losses, from «9 мес.» of every bank
    (review of 21.12.2026)."""
    seen, out = set(), []
    for key in ('rows', 'chart_rows', 'income_flow_rows'):
        for row in table.get(key) or []:
            if row.get('id') not in seen:
                seen.add(row.get('id'))
                out.append(row)
    return out


def _values(table, wanted=None):
    """{line: {slot: number}} of the lines the page reads (every line when
    `wanted` is None); TTM is never a period."""
    keys = [c['key'] for c in table.get('columns') or []
            if c.get('basis') != 'ttm' and not str(c.get('key', '')).startswith('ttm:')]
    out = {}
    for row in lines_of(table):
        if wanted is not None and row.get('id') not in wanted:
            continue
        cells = row.get('cells') or {}
        out[row['id']] = {_slot(key): _usable(cells.get(key)) for key in keys}
    return out, [_slot(key) for key in keys]


# Cells the statement layer refuted (a filed total its own lines contradict, a
# line filed twice) are gaps, as on the company page; a warning still shows.
UNUSABLE = frozenset({'blocked', 'missing', 'not_applicable'})


def _usable(cell):
    cell = cell or {}
    return None if cell.get('quality') in UNUSABLE else _number(cell.get('value'))


def refused(template, full, slots, field='value'):
    """{line: [per slot]} of the cells the statement layer refuted (`blocked`):
    left out of every figure. `field` says what is read of them: 'value', the
    amount a check may quote; 'reason', the layer's reason code; 'filed', the
    amount the table may show as filed (financial_columns.as_filed)."""
    found: dict[str, dict[str, Any]] = {}
    for table in (full, template):  # the template's cell wins, as in the merged lines
        keys = [c['key'] for c in table.get('columns') or []
                if c.get('basis') != 'ttm' and not str(c.get('key', '')).startswith('ttm:')]
        for row in lines_of(table):
            cells = row.get('cells') or {}
            for key in keys:
                cell = cells.get(key) or {}
                if cell.get('quality') != 'blocked':
                    continue
                value = cell.get('reason') if field == 'reason' else _number(as_filed.amount(cell) if field == 'filed' else cell.get('value'))
                # A refuted cell's reason stands without an amount (MCBA's 4е,
                # 9 мес. 2026); its amount is quoted only when there is one.
                if value is None and field != 'reason':
                    continue
                found.setdefault(row.get('id'), {})[_slot(key)] = value
    return {line: [by_slot.get(k) for k in slots] for line, by_slot in found.items()}


def _stated(cell):
    """What the filing gives where a line of it was corrected
    (financial_columns.line_fixes), else None: {'filed', 'reason', 'calc'?}. A
    quarter is struck from running totals, so it has the difference of theirs."""
    if cell.get('filed_value') is not None:
        return {'filed': _number(cell['filed_value']), 'reason': cell.get('filed_reason')}
    parts = cell.get('components') or []
    fixed = [p for p in parts if p.get('filed_value') is not None]
    if not fixed or not all(p.get('coefficient') for p in parts):
        return None
    filed = sum(_number(p['filed_value'] if p.get('filed_value') is not None else p['value']) * p['coefficient'] for p in parts)
    return {'filed': filed, 'reason': fixed[0].get('filed_reason'), 'calc': True}


def corrected(template, full, slots):
    """{line: [per slot: `_stated` | None]} of the lines shown at a corrected amount."""
    found: dict[str, dict[str, Any]] = {}
    for table in (full, template):
        keys = [c['key'] for c in table.get('columns') or []
                if c.get('basis') != 'ttm' and not str(c.get('key', '')).startswith('ttm:')]
        for row in lines_of(table):
            for key in keys:
                cell = (row.get('cells') or {}).get(key) or {}
                if _usable(cell) is not None and (x := _stated(cell)):
                    found.setdefault(row.get('id'), {})[_slot(key)] = x
    return {line: [by_slot.get(k) for k in slots] for line, by_slot in found.items()}
