"""How a value may be shown (ТЗ §5), the same on every page.

`status` is the first thing to say about the figure, `marks` everything that
keeps it out of medians and comparisons. The page words them; no rule code and
no words live here.
"""
from __future__ import annotations

OK, NO_DATA = 'ok', 'no_data'
LOSS, NEGATIVE_EQUITY, NO_PRICE, REPORT_ERROR = 'loss', 'negative_equity', 'no_price', 'report_error'
OVER_100, INCOMPARABLE, ONE_OFF, OLD = 'over_100', 'incomparable', 'one_off', 'old_report'

PE_SHOWN_UP_TO = 100
PERCENT_LIMIT = 300
PRICED = frozenset({'pe', 'pb', 'ps'})
PER_EQUITY = frozenset({'pb', 'roe'})
PERCENT = frozenset({'gm', 'om', 'nm', 'roe', 'roa', 'nim', 'yiea', 'yl', 'cof', 'spr', 'cor', 'cir', 'nis'})
# What a one-off entry in both reserves and other income moves; profit takes both sides.
ONE_OFF_METRICS = frozenset({'cor', 'cir', 'nis'})
# Struck on the last balance alone: they do not age with the twelve months.
AT_DATE = frozenset({'pb', 'er', 'de'})


def judge(metric, value, *, loss=False, negative_equity=False, price=True, refuted=None, old=False, one_off=False) -> dict:
    """{value, status, marks, refuted?} of one figure."""
    out = {'value': None, 'status': NO_DATA, 'marks': []}
    if metric == 'pe' and loss:
        return {**out, 'status': LOSS, 'marks': [LOSS]}  # a loss needs neither a price nor every line
    if refuted:
        return {**out, 'status': REPORT_ERROR, 'marks': [REPORT_ERROR], 'refuted': refuted}
    if metric in PRICED and not price:
        return {**out, 'status': NO_PRICE, 'marks': [NO_PRICE]}
    if metric in PER_EQUITY and negative_equity:
        return {**out, 'status': NEGATIVE_EQUITY, 'marks': [NEGATIVE_EQUITY]}
    if value is None:
        return {**out, 'marks': [NO_DATA]}
    marks = []
    if metric == 'pe' and value > PE_SHOWN_UP_TO:
        marks.append(OVER_100)
    if metric in PERCENT and abs(value) > PERCENT_LIMIT:
        return {**out, 'status': INCOMPARABLE, 'marks': [INCOMPARABLE], 'computed': value}
    if one_off and metric in ONE_OFF_METRICS:
        marks.append(ONE_OFF)
    if old:
        marks.append(OLD)
    return {'value': value, 'status': marks[0] if marks else OK, 'marks': marks}


def counted(judged) -> bool:
    """Whether the figure takes part in medians, ranks and comparisons."""
    return bool(judged) and judged.get('value') is not None and not judged.get('marks')
