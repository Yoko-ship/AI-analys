"""The coefficients of the market's table: turnover and ROCE over the unified
twelve months, liquidity and debt on their one day's balance.

The filing calculations (`catalogue.ratio_calculations`) scale an unfinished
year up to a whole one; ТЗ «единый расчёт» §3 forbids that. Turnover is the
record's own, ROCE is the twelve months' operating profit on the latest
capital employed, and where the twelve months cannot be built the last full
year's calculation stands under its own year.
"""
from __future__ import annotations

from datetime import date
from typing import Any

from server.metrics.checked import differing
from server.metrics.market import NOT_APPLICABLE
from server.metrics.refused import end_of, judge
from server.metrics import warned
from unified import periods, status

TURNOVER, ROCE = 'total_asset_turnover', 'return_to_capital_employed'
AT_DATE = ('current_ratio', 'quick_ratio', 'debt_ratio')
FIELDS = (*AT_DATE, TURNOVER, ROCE)
# A bank's income is no turnover (ТЗ §4) and its balance has no current part. A lender on the company form
# does file one (IQMK): only the turnover is withheld from it, the rest is counted as filed.
NOT_FOR_BANKS = frozenset({'current_ratio', 'quick_ratio', TURNOVER, ROCE})
THOUSANDS = 1000  # the record counts in millions of sum, a filing calculation in thousands


def _year(name: str) -> dict:
    return {'kind': 'last_year', 'year': int(name[:4]), 'end': f'{name[:4]}-12-31'}


def _taken(calc: dict, judged: dict, period: dict | None, formula: str, operands: dict) -> dict[str, Any]:
    return {**calc, 'value': judged['value'], 'mark': judged['status'], 'marks': judged['marks'], 'twelve': period, 'annualized': False,
            'basis': 'twelve_months', 'period_months': 12, 'formula': formula, 'operands': operands, 'balance_basis': 'average' if 'average_assets' in formula else 'closing'}


def _turnover(calc: dict, record: dict) -> dict[str, Any]:
    flow, mean = (record.get('flows') or {}).get('rev'), (record.get('average') or {}).get('A')
    own = record['metrics']['at']
    if warned.is_sound_year(own):
        return {**_taken(calc, own, own['period'], 'revenue / average_assets', {}), **warned.told(own, period=False)}
    known = {'revenue': flow * THOUSANDS, 'average_assets': mean * THOUSANDS} if flow is not None and mean else {}
    return _taken(calc, record['metrics']['at'], record['base'], 'revenue / average_assets', known)


def _roce(calc: dict, record: dict | None) -> dict[str, Any] | None:
    """None where the twelve months or this capital do not belong to the record."""
    op = ((record or {}).get('flows') or {}).get('op')
    held = calc.get('operands') or {}
    if op is None or (record.get('base') or {}).get('kind') != 'ttm' or record['end'] != end_of(calc['period']):
        return None
    capital = held['total_assets'] - held['current_liabilities']
    judged = status.judge('roce', op * THOUSANDS / capital if capital > 0 else None, old=record['old'])
    return _taken(calc, judged, record['base'], calc['formula'].split(' * 12')[0], {**held, 'operating_income': op * THOUSANDS})


def _debt(calc: dict, record: dict | None) -> dict[str, Any]:
    """The debt share on the balance the site has checked, where the filing
    calculation divided other amounts of that day (TNBN: 97.1% beside an equity
    share of 12.1%)."""
    held = calc.get('operands') or {}
    changed = differing(held, record, end_of(calc.get('period')))
    if not held or calc.get('value') is None or not {'total_assets', 'total_liabilities'} & set(changed):
        return calc
    now = {k: changed.get(k, held.get(k)) for k in ('total_liabilities', 'total_assets')}
    if None in now.values() or now['total_assets'] <= 0:
        return calc
    return {**calc, 'value': now['total_liabilities'] / now['total_assets'] * 100, 'operands': {**held, **now}}


def _of_earlier(calc: dict, own: dict) -> dict[str, Any]:
    """The last sound year's figure in place of a refused balance's."""
    return {**calc, 'value': own['value'], 'mark': own['status'], 'marks': own['marks'], 'twelve': own['period'], 'operands': {}, **warned.told(own, period=False)}


def _of_balance(field: str, calc: dict, record: dict | None, today: date) -> dict[str, Any] | None:
    """The words a figure struck on one day's balance carries (ТЗ §5): no figure
    of a balance the site refuses, whichever line it reads, and an old one
    marked. None where it needs none."""
    if not calc.get('period') or calc.get('value') is None:
        return None
    end = end_of(calc['period'])
    judged = judge(field, calc['value'], record, end, today)
    if not judged['marks']:
        return None
    if judged.get('refuted') and field == 'debt_ratio' and record.get('warned') and (own := warned.debt(record, today)):
        return _of_earlier(calc, own)
    if judged.get('refuted') and field == 'current_ratio' and warned.is_sound_year(own := record['metrics'].get('cr')):
        return _of_earlier(calc, own)
    return {**calc, 'value': judged['value'], 'mark': judged['status'], 'marks': judged['marks'], 'twelve': {'kind': 'date', 'end': end},
            **({'refuted': 'balance', 'operands': {}} if judged.get('refuted') else {})}


def _one(field: str, calc: dict, record: dict | None, today: date) -> dict[str, Any]:
    last, calc = calc.get('last_year'), {k: v for k, v in calc.items() if k != 'last_year'}
    if calc.get('status') == NOT_APPLICABLE:
        return calc
    if field != TURNOVER and (own := _of_balance(field, calc, record, today)):
        return own
    if field in AT_DATE:
        return calc
    if field == TURNOVER and record and (record['metrics'].get('at') or {}).get('value') is not None:
        return _turnover(calc, record)
    if not calc.get('annualized'):  # a full year already; one long past says so
        year = _year(calc['period']) if calc.get('value') is not None and 'Q' not in str(calc.get('period') or 'Q') else None
        if not year or not periods.old(year, None, today):
            return calc
        return {**calc, 'mark': status.OLD, 'marks': [status.OLD], 'twelve': year}
    if field == ROCE and (own := _roce(calc, record)):
        return own
    year = _year(last['period']) if last else None
    # By the year's own age too: an issuer without a record may have filed no annual report since 2020 (KSCM).
    judged = status.judge(field, (last or {}).get('value'), old=(record or {}).get('old') or periods.old(year, None, today))
    return _taken({**calc, 'period': (last or calc)['period']}, judged, year,
                  (last or calc)['formula'].split(' * 12')[0], (last or {}).get('operands') or {})


def _absent(field: str, record: dict) -> dict[str, Any]:
    """Why a coefficient has no figure at all."""
    if record.get('kind') == 'bank' and field in NOT_FOR_BANKS:
        return {'value': None, 'status': NOT_APPLICABLE, 'reason_code': 'BANK'}
    return {'value': None, 'mark': status.NO_DATA, 'marks': [status.NO_DATA], 'twelve': None}


def ratios(table: dict[str, dict], records: dict[str, dict] | None, today: date | None = None) -> dict[str, dict]:
    """`records` None keeps the old calculation. A marked figure leaves the field
    that sorting reads and stays in `calculations`, with its words."""
    out, today = {}, today or date.today()
    for ticker in [*table, *(t for t in records or {} if t not in table)]:
        row, record = dict(table.get(ticker) or {}), (records or {}).get(ticker)
        calcs = dict(row.get('calculations') or {})
        for field in FIELDS:
            calc = calcs.get(field)
            if record and (calc is None or (record.get('kind') == 'bank' and field == TURNOVER)):
                calcs[field] = _absent(field, record)
                row.pop(field, None)
            elif calc is None:
                continue
            elif records is None:
                if field not in AT_DATE:
                    calcs[field] = {k: v for k, v in calc.items() if k != 'last_year'}
            else:
                if field == 'debt_ratio' and (settled := _debt(calc, record)) is not calc:
                    calc, row[field] = settled, settled['value']
                calcs[field] = own = _one(field, calc, record, today)
                if 'mark' in own:
                    row[field] = own['value'] if status.counted(own) else None
        out[ticker] = {**row, 'calculations': calcs} if calcs else row
    return out
