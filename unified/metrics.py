"""The indicators over twelve months (ТЗ §4): flows of the period from
`unified.periods`, struck on average balances. Amounts in one unit, whichever.
"""
from __future__ import annotations

from datetime import date

from unified import periods

COMPANY = ('gm', 'om', 'nm', 'roe', 'roa', 'ic', 'at')
BANK = ('nim', 'yiea', 'yl', 'cof', 'spr', 'cor', 'cir', 'nis', 'roe', 'roa')
METRICS = {'industry': COMPANY, 'bank': BANK}
# Reserves and other income (line 4д, not the 4е total: fees and currency are a
# bank's trade) both above this share of the loans look like one entry booked on
# both sides: 9 698 and 9 553 bn at SQBN in 9 months of 2026. On the filings of
# 26.12.2026 it marks SQBN (16% and 16%) and AGBA (7% and 12%); the next highest
# is IPTB at 5% and 4%. Provisional, ТЗ §6.
ONE_OFF_SHARE = 0.05
# A yield above this and a cost-to-income ratio outside these come from lines
# that are not what they claim to be, not from the bank.
YIELD_LIMIT, COST_INCOME = 60, (5, 150)


def average(points: dict, end: str) -> tuple[float | None, str | None]:
    """(average, how) of a balance line over the year to `end`: five quarter
    ends, else that day and the year before, else it and the last year's end,
    else that day alone."""
    last = points.get(end)
    if last is None:
        return None, None
    day = date.fromisoformat(end)
    five = [points.get(d.isoformat()) for d in periods.quarter_ends(day, 5)]
    if None not in five:
        return sum(five) / 5, 'five'
    if five[0] is not None:
        return (five[0] + last) / 2, 'two'
    opening = points.get(date(day.year - 1, 12, 31).isoformat())
    if opening is not None:
        return (opening + last) / 2, 'year_end'
    return last, 'closing'


def _per(a, b, scale=100):
    return a / b * scale if a is not None and b else None


def _above(a, b, scale=100):
    """On a base that has to be positive."""
    return _per(a, b, scale) if b is not None and b > 0 else None


def company(flow: dict, avg: dict) -> dict:
    f, rev = flow.get, flow.get('rev')
    interest = abs(f('int')) if f('int') else None
    return {'gm': _above(f('gp'), rev), 'om': _above(f('op'), rev), 'nm': _above(f('np'), rev),
            'roe': _above(f('np'), avg.get('E')), 'roa': _above(f('np'), avg.get('A')),
            'ic': _per(f('op'), interest, 1), 'at': _above(rev, avg.get('A'), 1)}


def bank(flow: dict, avg: dict) -> dict:
    f, a = flow.get, avg.get
    nii = f('II') - f('IE') if f('II') is not None and f('IE') is not None else None
    other = f('NI') - f('NE') if f('NI') is not None and f('NE') is not None else None
    income = nii + other if nii is not None and other is not None else None
    cir = _above(f('OPX'), income)
    yl, cof = _above(f('IL') or None, a('NL')), _above(f('IE'), a('L'))
    if yl is not None and yl > YIELD_LIMIT:
        yl = None
    return {'nim': _above(nii, a('IEA')), 'yiea': _above(f('II'), a('IEA')), 'yl': yl, 'cof': cof,
            'spr': yl - cof if yl is not None and cof is not None else None,
            'cor': _above(f('PR'), a('GL')), 'cir': cir if cir is not None and COST_INCOME[0] <= cir <= COST_INCOME[1] else None,
            'nis': _above(other, income), 'roe': _above(f('NP'), a('E')), 'roa': _above(f('NP'), a('A'))}


FORMULAS = {'industry': company, 'bank': bank}


def one_off(flow: dict, avg: dict) -> bool:
    loans, reserves, other = avg.get('GL'), flow.get('PR'), flow.get('OTH')
    return bool(loans and reserves is not None and other is not None and min(reserves, other) > loans * ONE_OFF_SHARE)


def deducted(flow: dict, amount) -> dict:
    """The flows less the one-off amount the owner entered, off both sides."""
    if not amount:
        return flow
    return {**flow, **{k: flow[k] - amount for k in ('PR', 'NI', 'OTH') if flow.get(k) is not None}}
