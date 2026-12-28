"""Comparison cells over the unified twelve months (ТЗ «единый расчёт» §3, §7).

`lay` puts the figures every other page shows on the issuer's latest report;
`earlier` counts an older unfinished period over the twelve months to its end.
Neither multiplies a part of a year. `twelve` is the period a cell covers.
"""
from __future__ import annotations

from datetime import date
from typing import Any

import fundamentals
from server.metrics import checked
from server.metrics.refused import refuses
from server.metrics.warned import told
from unified import periods, status

RECORD = {'roe': 'roe', 'roa': 'roa', 'cost_income': 'cir', 'net_margin': 'nm',
          'debt_to_equity': 'de', 'current_ratio': 'cr'}  # in the record only where an earlier year's stand for a refused report's
PRICED = ('pe', 'pb', 'ps')
ON_BALANCE = frozenset({'assets', 'equity', 'loan_book', 'customer_funds', 'total_liabilities', 'earning_assets', 'investments_net', 'average_equity',
                        'long_term_investments', 'receivables', 'cash', 'share_capital', 'retained_earnings', 'bank_borrowings_long', 'other_borrowings_long',
                        'bank_borrowings_short', 'other_borrowings_short', 'roe', 'roa', 'pb', 'bvps', 'debt_to_equity', 'current_ratio'})
RETURNS = {'roe': 'total_equity', 'roa': 'total_assets'}


def _cell(old: dict, value, mark: str, marks: list[str], period: dict | None, formula: str | None = None, **more) -> dict[str, Any]:
    kept = {k: v for k, v in old.items() if k in ('unit', 'source', 'period', 'change', 'base_period', 'currency')}
    return {**kept, 'change': None, 'value': value, 'status': 'derived' if value is not None else 'unavailable',
            'mark': mark, 'marks': marks, 'twelve': period, **({'formula': formula} if formula else {}), **more}


def _with_margin(cells: dict[str, dict], indicators: dict) -> dict[str, dict]:
    """The net margin is for all but banks (ТЗ §4), not only for the companies
    compared on their commercial lines (URTS, UZAL, ABKZ)."""
    if 'net_margin' in cells or 'nm' not in indicators or 'net_profit' not in cells:
        return cells
    return {**cells, 'net_margin': {**{k: v for k, v in cells['net_profit'].items() if k in ('period', 'source')}, 'unit': '%', 'value': None, 'status': 'unavailable', 'change': None}}


def lay(cells: dict[str, dict], record: dict, item: dict | None, end: str) -> dict[str, dict]:
    """The issuer's own figures; `end` is the day the compared column ends."""
    if record.get('end') != end:
        return cells
    cells = _with_margin(cells, record.get('metrics') or {})
    out = dict(cells)
    for key, code in RECORD.items():
        judged = (record.get('metrics') or {}).get(code)
        if key in cells and judged is not None and cells[key].get('status') != 'not_applicable':
            more = {k: judged[k] for k in ('computed', 'refuted') if judged.get(k) is not None} | told(judged, period=False)  # a cell's `twelve` is its period
            out[key] = _cell(cells[key], judged['value'], judged['status'], judged['marks'], judged.get('period') or record.get('base'), **more)
    for key in PRICED:
        own = (item or {}).get(key) or {}
        if key in cells and own.get('mark') and own['mark'] != 'not_applicable':
            out[key] = _cell(cells[key], own.get('value'), own['mark'], own.get('marks') or [], own.get('period'), cells[key].get('formula'), **told(own, period=False))
    return out


# A comparison cell and its line in the record's checked rows.
LINES = {'net_profit': 'net_income', 'revenue': 'revenue', 'assets': 'total_assets', 'equity': 'total_equity', 'total_liabilities': 'total_liabilities'}
OF_BALANCE = {'debt_to_equity': ('total_liabilities', 'total_equity', 'total_assets'), 'pb': ('total_equity',), 'bvps': ('total_equity',),
              'roe': checked.BALANCE, 'roa': checked.BALANCE}  # a year's return is left out with its whole balance (YRFS 2025)


def settle(cells: dict[str, dict], record: dict | None, end: str) -> dict[str, dict]:
    """The filed lines a cell took past the stored row, as the catalogue has them."""
    shown = {field: cells[key]['value'] / 1000 for key, field in LINES.items() if (cells.get(key) or {}).get('value') is not None}
    changed = checked.differing(shown, record, end)
    laid = {**cells, **{key: {**cells[key], 'value': changed[field] * 1000} for key, field in LINES.items() if field in shown and changed.get(field) is not None}}
    gone = {key: (field,) for key, field in LINES.items() if key in cells and checked.refuses_line(record, field, end)}
    return {**laid, **_gone(cells, gone, record, end)}


def _gone(cells: dict[str, dict], gone: dict[str, Any], record: dict | None, end: str) -> dict[str, dict]:
    """The cells of `gone` ({cell: its refused lines}) as dashes with the lines' reason."""
    return {key: _cell(cells[key], None, status.REPORT_ERROR, [status.REPORT_ERROR], None,
                       refuted=next((w for w in ('filings', 'unsound') if any(checked.why_refused(record, f, end) == w for f in fields)), 'line'))
            for key, fields in gone.items()}


def explain(cells: dict[str, dict], record: dict | None, end: str) -> dict[str, dict]:
    """A ratio of the balance that could not be struck is a dash for its refused
    line's reason, not for want of data. Once every ratio of the column is in."""
    debt, equity = cells.get('debt_to_equity') or {}, (cells.get('equity') or {}).get('value')
    if debt and debt.get('value') is None and equity is not None and equity <= 0:
        cells = {**cells, 'debt_to_equity': _cell(debt, None, status.NEGATIVE_EQUITY, [status.NEGATIVE_EQUITY], None)}
    return {**cells, **_gone(cells, {key: refused for key, fields in OF_BALANCE.items()
                                     if key in cells and cells[key].get('value') is None and cells[key].get('status') != 'not_applicable'
                                     and (refused := [f for f in fields if checked.refuses_line(record, f, end)])}, record, end)}


def _refused_multiples(cells: dict[str, dict], record: dict | None, period: dict | None, *days: str) -> dict[str, dict]:
    """The multiples struck on a line refused in one of the reports of `days`."""
    return {key: _cell(cells[key], None, status.REPORT_ERROR, [status.REPORT_ERROR], period, refuted=checked.why_refused(record, field, *days))
            for key, field in (('pe', 'net_income'), ('ps', 'revenue'))
            if key in cells and cells[key].get('status') != 'not_applicable' and checked.refuses_line(record, field, *days)}


def yearly(cells: dict[str, dict], record: dict, fin: dict, end: str) -> dict[str, dict]:
    """A full year that is not the issuer's latest report: the catalogue's
    indicators of that year (ТЗ §3: the year's profit on the average of its
    start and end) and the price multiples under the rules of §5."""
    year, held = {'kind': 'year', 'year': int(end[:4]), 'end': end}, (record.get('years') or {}).get(end[:4]) or {}
    cells = _with_margin(cells, held)
    out = dict(cells)
    for key, code in RECORD.items():
        if key in cells and code in held and cells[key].get('status') != 'not_applicable':
            more = {k: held[code][k] for k in ('computed', 'refuted') if held[code].get(k) is not None}
            out[key] = _cell(cells[key], held[code]['value'], held[code]['status'], held[code]['marks'], year, **more)
    if why := checked.why_no_return(record, end):
        out.update({key: _cell(cells[key], None, status.REPORT_ERROR, [status.REPORT_ERROR], None, refuted=why)
                    for key in RETURNS if key in cells and cells[key].get('status') != 'not_applicable'})
    profit, equity = fin.get('net_income'), fin.get('total_equity')
    for key in PRICED:
        if key in cells and cells[key].get('value') is not None:
            judged = status.judge(key, cells[key]['value'])
            out[key] = _cell(cells[key], judged['value'], judged['status'], judged['marks'], {'kind': 'date', 'end': end} if key == 'pb' else year, cells[key].get('formula'))
    if 'pe' in cells and profit is not None and profit < 0:
        out['pe'] = _cell(cells['pe'], None, status.LOSS, [status.LOSS], year)
    out.update(_refused_multiples(out, record, year, end))
    if 'pb' in cells and equity is not None and equity <= 0:
        out['pb'] = _cell(cells['pb'], None, status.NEGATIVE_EQUITY, [status.NEGATIVE_EQUITY], None)
    return out


def refuse(cells: dict[str, dict], record: dict | None, end: str) -> dict[str, dict]:
    """The column of a balance the site refuses: every line of it and every
    ratio struck on it, a dash with the reason (auditor §5). A return of other
    months stands on their balances (OCBK: ROE of 2025 beside a refused
    September)."""
    if not refuses(record, end):
        return cells
    day = {'kind': 'date', 'end': end}
    return {**cells, **{key: _cell(cell, None, status.REPORT_ERROR, [status.REPORT_ERROR], day, refuted='balance')
                        for key, cell in cells.items() if key in ON_BALANCE and cell.get('status') != 'not_applicable'
                        and cell.get('mark') not in (status.NO_PRICE, status.REPORT_ERROR)
                        and (cell.get('twelve') or {}).get('end', end) == end}}


def _mean(now, before):
    if now is None:
        return None
    return (now + before) / 2 if before else now


def _sales_period(fin: dict, flows: dict, last: dict) -> dict | None:
    """The twelve months, or the full year, the revenue of `fin` was counted over."""
    if flows['methods'].get('revenue') == 'ttm':
        return {'kind': 'ttm', 'year': int(fin['year']), 'end': periods.row_end(fin).isoformat()}
    year = int(fin['year']) - 1
    return {'kind': 'last_year', 'year': year, 'end': date(year, 12, 31).isoformat()} if last.get('revenue') is not None else None


def earlier(cells: dict[str, dict], fin: dict, before: dict | None, record: dict | None = None) -> dict[str, dict]:
    """An unfinished period that is not the issuer's latest. `fin` is its row
    with the `annual` and `prior` companions, `before` the full year two back."""
    flows = fundamentals.twelve_month_flows(fin, ('net_income', 'revenue'))
    cells = _with_margin(cells, (record or {}).get('metrics') or {})
    year, last, prior = int(fin['year']), fin.get('annual') or {}, fin.get('prior') or {}
    ttm = flows['methods'].get('net_income') == 'ttm'
    if ttm:
        base = {'kind': 'ttm', 'year': year, 'end': periods.row_end(fin).isoformat()}
        profit, now, then = flows['values']['net_income'], fin, prior
    else:
        base = {'kind': 'last_year', 'year': year - 1, 'end': date(year - 1, 12, 31).isoformat()} if last.get('net_income') is not None else None
        profit, now, then = last.get('net_income'), last, before or {}
    # P/S has months of its own: the year's profit may be refused while its revenue stands (UZMK 2025).
    sales = _sales_period(fin, flows, last)
    out = dict(cells)
    for key, field in RETURNS.items():
        if key not in cells:
            continue
        mean = _mean(now.get(field), then.get(field))
        value = profit / mean * 100 if profit is not None and mean is not None and mean > 0 else None
        judged = status.judge(key, value, negative_equity=key == 'roe' and status.equity_below(now.get(field), mean))
        out[key] = _cell(cells[key], judged['value'], judged['status'], judged['marks'], base, f'net_income (12M) / average({field}) * 100')
    if 'net_margin' in cells:  # both lines over the same twelve months (ТЗ §4), not the months of the period alone
        revenue = (flows['values'].get('revenue') if flows['methods'].get('revenue') == 'ttm' else None) if ttm else last.get('revenue')
        judged = status.judge('nm', profit / revenue * 100 if profit is not None and revenue and revenue > 0 else None)
        out['net_margin'] = _cell(cells['net_margin'], judged['value'], judged['status'], judged['marks'], base, 'net_income (12M) / revenue (12M) * 100')
    for key in ('pe', 'ps'):
        if key in cells and cells[key].get('estimate'):
            out[key] = _cell(cells[key], None, status.NO_DATA, [], None)
        elif key in cells and (months := base if key == 'pe' else sales) and cells[key].get('value') is not None:
            judged = status.judge(key, cells[key]['value'])
            out[key] = _cell(cells[key], judged['value'], judged['status'], judged['marks'], months, cells[key].get('formula'))
    if 'pe' in cells and profit is not None and profit < 0:
        out['pe'] = _cell(cells['pe'], None, status.LOSS, [status.LOSS], base)
    # Twelve months and the full year that stands for them both take last year's annual report.
    annual = date(year - 1, 12, 31).isoformat()
    out.update(_refused_multiples(out, record, None, annual))
    profit_refused, revenue_refused = (checked.refuses_line(record, field, annual) for field in ('net_income', 'revenue'))
    gone = [*(RETURNS if profit_refused else ()), *(('net_margin',) if profit_refused or revenue_refused else ())]
    out.update({key: _cell(cells[key], None, status.REPORT_ERROR, [status.REPORT_ERROR], None, refuted='line') for key in gone if key in cells})
    if 'pb' in cells and fin.get('total_equity') is not None and fin['total_equity'] <= 0:
        out['pb'] = _cell(cells['pb'], None, status.NEGATIVE_EQUITY, [status.NEGATIVE_EQUITY], None)
    return out
