"""Comparison cells over the unified twelve months (ТЗ «единый расчёт» §3, §7).

`lay` puts the figures every other page shows on the issuer's latest report;
`earlier` counts an older unfinished period over the twelve months to its end.
Neither multiplies a part of a year. `twelve` is the period a cell covers.
"""
from __future__ import annotations

from datetime import date
from typing import Any

import fundamentals
from server.metrics.refused import refuses
from unified import periods, status

RECORD = {'roe': 'roe', 'roa': 'roa', 'cost_income': 'cir', 'net_margin': 'nm'}
PRICED = ('pe', 'pb', 'ps')
ON_BALANCE = frozenset({'assets', 'equity', 'loan_book', 'customer_funds', 'total_liabilities', 'earning_assets', 'investments_net', 'average_equity',
                        'long_term_investments', 'receivables', 'cash', 'share_capital', 'retained_earnings', 'bank_borrowings_long', 'other_borrowings_long',
                        'bank_borrowings_short', 'other_borrowings_short', 'roe', 'roa', 'pb', 'bvps', 'debt_to_equity', 'current_ratio'})
RETURNS = {'roe': 'total_equity', 'roa': 'total_assets'}


def _cell(old: dict, value, mark: str, marks: list[str], period: dict | None, formula: str | None = None, **more) -> dict[str, Any]:
    kept = {k: v for k, v in old.items() if k in ('unit', 'source', 'period', 'change', 'base_period', 'currency')}
    return {**kept, 'change': None, 'value': value, 'status': 'derived' if value is not None else 'unavailable',
            'mark': mark, 'marks': marks, 'twelve': period, **({'formula': formula} if formula else {}), **more}


def lay(cells: dict[str, dict], record: dict, item: dict | None, end: str) -> dict[str, dict]:
    """The issuer's own figures; `end` is the day the compared column ends."""
    if record.get('end') != end:
        return cells
    out = dict(cells)
    for key, code in RECORD.items():
        judged = (record.get('metrics') or {}).get(code)
        if key in cells and judged is not None and cells[key].get('status') != 'not_applicable':
            more = {k: judged[k] for k in ('computed', 'refuted') if judged.get(k) is not None}
            out[key] = _cell(cells[key], judged['value'], judged['status'], judged['marks'], record.get('base'), **more)
    for key in PRICED:
        own = (item or {}).get(key) or {}
        if key in cells and own.get('mark') and own['mark'] != 'not_applicable':
            out[key] = _cell(cells[key], own.get('value'), own['mark'], own.get('marks') or [], own.get('period'), cells[key].get('formula'))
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


def earlier(cells: dict[str, dict], fin: dict, before: dict | None) -> dict[str, dict]:
    """An unfinished period that is not the issuer's latest. `fin` is its row
    with the `annual` and `prior` companions, `before` the full year two back."""
    flows = fundamentals.twelve_month_flows(fin, ('net_income',))
    year, last, prior = int(fin['year']), fin.get('annual') or {}, fin.get('prior') or {}
    ttm = flows['methods'].get('net_income') == 'ttm'
    if ttm:
        base = {'kind': 'ttm', 'year': year, 'end': periods.row_end(fin).isoformat()}
        profit, now, then = flows['values']['net_income'], fin, prior
    else:
        base = {'kind': 'last_year', 'year': year - 1, 'end': date(year - 1, 12, 31).isoformat()} if last.get('net_income') is not None else None
        profit, now, then = last.get('net_income'), last, before or {}
    out = dict(cells)
    for key, field in RETURNS.items():
        if key not in cells:
            continue
        mean = _mean(now.get(field), then.get(field))
        value = profit / mean * 100 if profit is not None and mean is not None and mean > 0 else None
        judged = status.judge(key, value, negative_equity=key == 'roe' and status.equity_below(now.get(field), mean))
        out[key] = _cell(cells[key], judged['value'], judged['status'], judged['marks'], base, f'net_income (12M) / average({field}) * 100')
    for key in ('pe', 'ps'):
        if key in cells and cells[key].get('estimate'):
            out[key] = _cell(cells[key], None, status.NO_DATA, [], None)
        elif key in cells and base and cells[key].get('value') is not None:
            judged = status.judge(key, cells[key]['value'])
            out[key] = _cell(cells[key], judged['value'], judged['status'], judged['marks'], base, cells[key].get('formula'))
    if 'pe' in cells and profit is not None and profit < 0:
        out['pe'] = _cell(cells['pe'], None, status.LOSS, [status.LOSS], base)
    if 'pb' in cells and fin.get('total_equity') is not None and fin['total_equity'] <= 0:
        out['pb'] = _cell(cells['pb'], None, status.NEGATIVE_EQUITY, [status.NEGATIVE_EQUITY], None)
    return out
