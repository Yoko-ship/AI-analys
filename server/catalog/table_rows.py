"""Reading the lines and cells of a statement table (`financial_columns.service.load`)."""
from __future__ import annotations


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
    lost bank line 5б from «9 мес.» of every bank, so currency dealing stayed
    gross there (review of 21.12.2026)."""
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
