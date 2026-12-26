"""Asset turnover and ROCE of the market's table over the unified twelve months.

The filing calculations (`catalogue.ratio_calculations`) scale an unfinished
year up to a whole one; ТЗ «единый расчёт» §3 forbids that. Turnover is the
record's own, ROCE is the twelve months' operating profit on the latest
capital employed, and where the twelve months cannot be built the last full
year's calculation stands under its own year.
"""
from __future__ import annotations

from datetime import date
from typing import Any

from server.metrics.market import NOT_APPLICABLE
from unified import periods, status

TURNOVER, ROCE = 'total_asset_turnover', 'return_to_capital_employed'
THOUSANDS = 1000  # the record counts in millions of sum, a filing calculation in thousands


def _year(name: str) -> dict:
    return {'kind': 'last_year', 'year': int(name[:4]), 'end': f'{name[:4]}-12-31'}


def _end(name: str) -> str:
    year, _, quarter = name.partition('Q')
    return periods.row_end({'year': int(year), 'quarter': int(quarter or 0)}).isoformat()


def _taken(calc: dict, judged: dict, period: dict | None, formula: str, operands: dict) -> dict[str, Any]:
    return {**calc, 'value': judged['value'], 'mark': judged['status'], 'marks': judged['marks'], 'twelve': period, 'annualized': False,
            'basis': 'twelve_months', 'period_months': 12, 'formula': formula, 'operands': operands, 'balance_basis': 'average' if 'average_assets' in formula else 'closing'}


def _turnover(calc: dict, record: dict) -> dict[str, Any]:
    flow, mean = (record.get('flows') or {}).get('rev'), (record.get('average') or {}).get('A')
    known = {'revenue': flow * THOUSANDS, 'average_assets': mean * THOUSANDS} if flow is not None and mean else {}
    return _taken(calc, record['metrics']['at'], record['base'], 'revenue / average_assets', known)


def _roce(calc: dict, record: dict | None) -> dict[str, Any] | None:
    """None where the twelve months or this capital do not belong to the record."""
    op = ((record or {}).get('flows') or {}).get('op')
    held = calc.get('operands') or {}
    if op is None or (record.get('base') or {}).get('kind') != 'ttm' or record['end'] != _end(calc['period']):
        return None
    capital = held['total_assets'] - held['current_liabilities']
    judged = status.judge('roce', op * THOUSANDS / capital if capital > 0 else None, old=record['old'])
    return _taken(calc, judged, record['base'], calc['formula'].split(' * 12')[0], {**held, 'operating_income': op * THOUSANDS})


def _one(field: str, calc: dict, record: dict | None, today: date) -> dict[str, Any]:
    last, calc = calc.get('last_year'), {k: v for k, v in calc.items() if k != 'last_year'}
    if calc.get('status') == NOT_APPLICABLE:
        return calc
    if field == TURNOVER and record and (record['metrics'].get('at') or {}).get('value') is not None:
        return _turnover(calc, record)
    if not calc.get('annualized'):
        return calc
    if field == ROCE and (own := _roce(calc, record)):
        return own
    year = _year(last['period']) if last else None
    # By the year's own age too: an issuer without a record may have filed no annual report since 2020 (KSCM).
    judged = status.judge(field, (last or {}).get('value'), old=bool(record and record['old']) or periods.old(year, None, today))
    return _taken({**calc, 'period': (last or calc)['period']}, judged, year,
                  (last or calc)['formula'].split(' * 12')[0], (last or {}).get('operands') or {})


def ratios(table: dict[str, dict], records: dict[str, dict] | None, today: date | None = None) -> dict[str, dict]:
    """`records` None keeps the old calculation. A marked figure leaves the field
    that sorting reads and stays in `calculations`, with its words."""
    out, today = {}, today or date.today()
    for ticker, row in table.items():
        calcs = row.get('calculations') or {}
        if not any(f in calcs for f in (TURNOVER, ROCE)):
            out[ticker] = row
            continue
        row, calcs = dict(row), dict(calcs)
        for field in (TURNOVER, ROCE):
            calc = calcs.get(field)
            if calc is None:
                continue
            if records is None:
                calcs[field] = {k: v for k, v in calc.items() if k != 'last_year'}
                continue
            calcs[field] = own = _one(field, calc, records.get(ticker), today)
            if 'mark' in own:
                row[field] = own['value'] if status.counted(own) else None
        out[ticker] = {**row, 'calculations': calcs}
    return out
