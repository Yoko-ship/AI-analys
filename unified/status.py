"""How a value may be shown (ТЗ §5), the same on every page.

`status` is the first thing to say about the figure, `marks` everything that
keeps it out of medians and comparisons. The page words them; no rule code and
no words live here.
"""
from __future__ import annotations

OK, NO_DATA = 'ok', 'no_data'
LOSS, NEGATIVE_EQUITY, NO_PRICE, REPORT_ERROR = 'loss', 'negative_equity', 'no_price', 'report_error'
NEGATIVE_AVERAGE = 'negative_average'  # equity is above zero now, its average over the period is not
NO_SHARES = 'no_shares'  # a share class without a registered count
NO_PERIOD = 'no_period'  # neither twelve months nor a last full year to count from
OVER_100, INCOMPARABLE, ONE_OFF, OLD = 'over_100', 'incomparable', 'one_off', 'old_report'
SOUND_YEAR = 'sound_year'  # the report is refused: the last year whose report is sound stands instead (server.metrics.warned)
AS_FILED = 'as_filed'  # a check refused a line of the report: struck on the amount the report files (issuer_twelve.drawn)
SHARES_DIFFER = 'shares_differ'  # the share count is not the one the report's charter capital makes
OLD_YEAR = 'old_year'  # there is a newer report, but the twelve months are not in it

PE_SHOWN_UP_TO = 100
PERCENT_LIMIT = 300
PRICED = frozenset({'pe', 'pb', 'ps'})
PER_EQUITY = frozenset({'pb', 'roe'})
PERCENT = frozenset({'gm', 'om', 'nm', 'roe', 'roa', 'nim', 'yiea', 'yl', 'cof', 'spr', 'cor', 'cir', 'nis'})
# What a one-off entry in both reserves and other income moves; profit takes both sides.
ONE_OFF_METRICS = frozenset({'cor', 'cir', 'nis'})
# Struck on the last balance alone: they do not age with the twelve months.
AT_DATE = frozenset({'pb', 'er', 'de'})


def judge(metric, value, *, loss=False, negative_equity=False, price=True, refuted=None, old=False, one_off=False, period=True) -> dict:
    """{value, status, marks, refuted?} of one figure; `negative_equity` is
    'average' where only the average of the period is below zero,
    `period` whether there are twelve months or a full year to count from."""
    out = {'value': None, 'status': NO_DATA, 'marks': []}
    if metric == 'pe' and loss:
        return {**out, 'status': LOSS, 'marks': [LOSS]}  # a loss needs neither a price nor every line
    if metric in PER_EQUITY and negative_equity:  # known whatever another line or the price is
        below = NEGATIVE_AVERAGE if negative_equity == 'average' else NEGATIVE_EQUITY
        return {**out, 'status': below, 'marks': [below]}
    if refuted:
        return {**out, 'status': REPORT_ERROR, 'marks': [REPORT_ERROR], 'refuted': refuted}
    if metric in PRICED and not price:
        return {**out, 'status': NO_PRICE, 'marks': [NO_PRICE]}
    if value is None:
        why = NO_DATA if period or metric in AT_DATE else NO_PERIOD
        return {**out, 'status': why, 'marks': [why]}
    marks = []
    if metric == 'pe' and value > PE_SHOWN_UP_TO:
        marks.append(OVER_100)
    if metric in PERCENT and abs(value) > PERCENT_LIMIT:
        return {**out, 'status': INCOMPARABLE, 'marks': [INCOMPARABLE], 'computed': value}
    if one_off and metric in ONE_OFF_METRICS:
        marks.append(ONE_OFF)
    if old:
        marks.append(OLD_YEAR if old == 'year' else OLD)
    return {'value': value, 'status': marks[0] if marks else OK, 'marks': marks}


def doubted(judged: dict, word: str, why=()) -> dict:
    """The mark of a figure shown under one more doubt, said first. Without a figure its own word stands."""
    if judged.get('value') is None:
        return judged
    earlier = [x for x in judged.get('marks') or [judged.get('status')] if x not in (None, OK, word)]
    return {**judged, 'status': word, 'marks': [word, *earlier], **({'why': reasons(why)} if why else {})}


def filed_mark(filed: dict) -> dict:
    """The mark of a figure struck on the amount a refused line files ({'value', 'marks', 'why'}, issuer_twelve._as_filed);
    a loss of that amount has its own word."""
    marks = list(filed.get('marks') or ())
    if filed['value'] is None:
        return {'value': None, 'status': marks[0] if marks else NO_DATA, 'marks': [*marks, AS_FILED], 'why': reasons(filed['why'])}
    return doubted({'value': filed['value'], 'marks': marks}, AS_FILED, filed['why'])


def reasons(why) -> list[dict]:
    """What a reader is told of the refused lines: the report's day and the reason, each once."""
    out = []
    for item in why:
        told = {'period': item.get('period'), 'reason': item.get('reason')}
        if told not in out:
            out.append(told)
    return out


def equity_below(now, mean):
    """What is below zero: the equity itself (True), only its average, or nothing."""
    return True if now is not None and now <= 0 else 'average' if mean is not None and mean <= 0 else False


def counted(judged) -> bool:
    """Whether the figure takes part in medians, ranks and comparisons."""
    return bool(judged) and judged.get('value') is not None and not judged.get('marks')
