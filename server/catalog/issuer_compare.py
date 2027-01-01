"""How an issuer ranks among its peers, for every period of its page.

Peers are the companies of the issuer's own type (server.catalog.coefficients.family:
enterprises, banks, insurers, leasing companies, other financial ones) of the
catalogue peer pack, placed on the issuer's own period grid. For each period the page can choose
this module returns the «Коэффициенты» heat map and percentiles, the
«к себе × к отрасли» matrix with the lists of what is stronger and weaker (its
own two halves, `_points`), the circular matrix with its match scores, the
«Аналоги» table and cards, and the bank overview's strengths — for both
comparison groups (an enterprise's industry, and every enterprise; the other
types have one), so switching the group or the year on the page asks the server
nothing. A usual level is the median of the group with the issuer in it, one
for every place that prints it (`usual`), and needs `FEWEST` figures, as does a
place among the others (`below`).

Market multiples (P/E, P/B, P/S, EV/EBITDA, dividend yield) come from
the terminal screener and are today's: they stand beside the issuer's latest
period only (`live`), because today's price says nothing of an earlier year. The
issuer's own past years have those of their own ends (`coef.priced`, see
server.catalog.market_years): its history, which ranks nobody and only tells
whether today's multiple is usual for the company itself.

A bank's loans and deposits of households and companies, and its NPL share,
come from the CBU tables published for the first day after the period ends.
"""
from __future__ import annotations

import math
from typing import Any

from datetime import date, timedelta

from server.catalog import coefficients, issuer_model as m, issuer_twelve, market_years
from server.terminal.cbu import ranked_banks
from unified import metrics as unified_metrics, status

# (key, unit, direction): direction 1 = higher is better.
MX = (('rg', '%', 1), ('gm', '%', 1), ('om', '%', 1), ('nm', '%', 1), ('roe', '%', 1), ('roa', '%', 1),
      ('de', '×', -1), ('er', '%', 1), ('ic', '×', 1), ('at', '×', 1), ('pe', '×', -1), ('pb', '×', -1), ('dy', '%', 1))
SM = (('rg', 1), ('gm', 1), ('om', 1), ('nm', 1), ('roe', 1), ('roa', 1), ('de', -1), ('er', 1), ('clq', 1), ('ic', 1), ('at', 1))
BMX = (('lg', '%', 1), ('dg', '%', 1), ('nim', '%', 1), ('yiea', '%', 1), ('yl', '%', 1), ('cof', '%', -1), ('spr', 'п.п.', 1),
       ('nis', '%', 1), ('cir', '%', -1), ('roe', '%', 1), ('roa', '%', 1), ('cor', '%', -1), ('res', '%', -1), ('iea', '%', 1),
       ('ldr', '%', -1), ('dsh', '%', 1), ('tdsh', '%', 1), ('er', '%', 1), ('liq', '%', 1), ('pe', '×', -1), ('pb', '×', -1), ('dy', '%', 1))
BSM = (('lg', 1), ('dg', 1), ('nim', 1), ('yiea', 1), ('iea', 1), ('spr', 1), ('nis', 1), ('cir', -1), ('roe', 1), ('roa', 1), ('cor', -1),
       ('res', -1), ('ldr', -1), ('er', 1), ('liq', 1))
MARKET = frozenset({'pe', 'pb', 'dy'})
# Growth since the previous year end: a year-to-date figure covers fewer months
# than a year and is not annualised, so it is shown but never judged against
# whole years (heat, usual level, trend, own percentile).
PART_YEAR = frozenset({'lg', 'dg'}) | coefficients.SINCE_JANUARY
# The same of revenue: months against the same months of last year. The history
# draws it; every comparison stays with whole years (`WHOLE_YEAR`).
PART_REVENUE = 'rg'
# Amounts that are not ratios: never part of a ratio heat map row.
AMOUNTS = frozenset({'A', 'NL', 'DEP', 'E', 'NP', 'as', 'rev', 'gp', 'op', 'np', 'eq'})
MONEY = frozenset({'rev', 'gp', 'op', 'np', 'eq', 'as', 'ebitda', 'A', 'NL', 'DEP', 'E', 'NP', 'HL', 'CL', 'HD', 'CD'}) | coefficients.MONEY
FLOW_MONEY = frozenset({'rev', 'gp', 'op', 'np', 'ebitda', 'NP'}) | coefficients.MONEY_FLOW
# An enterprise's sums the twelve-month record holds under the same names.
TWELVE_SUMS = ('rev', 'gp', 'op', 'np')
RV_COLUMNS = ('rev', 'ebitda', 'np', 'gm', 'om', 'em', 'nm', 'rg', 'eq', 'as', 'roe', 'roa', 'de', 'ic', 'at', 'pe', 'pb', 'dy',
              *dict.fromkeys(k for name, keys in coefficients.KEYS.items() if name != 'bank' for k, *_ in keys))
BANK_RV_COLUMNS = ('as', 'NL', 'DEP', 'E', 'NP', 'lg', 'roe', 'roa', 'nim', 'yiea', 'spr', 'cir', 'nis', 'cor', 'res', 'ldr', 'dsh',
                   'tdsh', 'iea', 'er', 'liq', 'pe', 'pb', 'dy', 'HL', 'CL', 'hls', 'HD', 'CD', 'hds', *(k for k, *_ in coefficients.KEYS['bank']))
# Struck on whole years only: beside twelve months it is the last full year's.
WHOLE_YEAR = ('rg',)
# {column: its name in the record's EBITDA of the twelve months}.
EBITDA = {'ebitda': 'value', 'em': 'margin'}
RV_CARDS = ('roe', 'pe', 'pb', 'de')
BANK_CARDS = (('roe', 1), ('nim', 1), ('cir', -1), ('cor', -1))


def median(values):
    s = sorted(v for v in values if v is not None and math.isfinite(v))
    if not s:
        return None
    mid = len(s) // 2
    return s[mid] if len(s) % 2 else (s[mid - 1] + s[mid]) / 2


FEWEST = 3  # figures that make a usual level, the issuer's own among them


def _held(at, members, k):
    return [v for t in members if (v := at.get(t, {}).get(k)) is not None and math.isfinite(v)]


def usual(at, ticker, others, k):
    """The median of a figure over the issuer and its group; None from fewer than FEWEST, and for a company's own scale."""
    held = _held(at, (ticker, *others), k)
    return median(held) if len(held) >= FEWEST and k not in coefficients.OWN_ONLY else None


def below(at, ticker, others, k):
    """The share of the other companies whose figure is lower than the issuer's, or None where there is no usual level either."""
    mine, held = _held(at, (ticker,), k), _held(at, others, k)
    if not mine or len(held) + 1 < FEWEST or k in coefficients.OWN_ONLY:
        return None
    return sum(x < mine[0] for x in held) / len(held) * 100


# ------------------------------------------------------------------ peers
def _too_large(row: dict) -> dict[str, dict]:
    """A year's percentages struck on a base too small to compare (ТЗ §5, CALC-05): UTHK 2024, ROE 374."""
    judged = {k: status.judge(k, v) for k, v in row.items() if k in status.PERCENT and v is not None}
    return {k: j for k, j in judged.items() if status.INCOMPARABLE in j['marks']}


def _of_sound_year(judged: dict) -> dict:
    """The year a figure is of where the report is refused, and that report's day."""
    return {'year': judged['period']['year'], 'marks': judged['marks'], **{k: judged[k] for k in ('period', 'instead', 'about') if k in judged}} if judged['status'] == status.SOUND_YEAR else {}


def _counted(co: m.Issuer, h: dict, i, end: str | None) -> dict:
    """The period's indicators that may be compared: of an unfinished period,
    those without a mark and over the same twelve months as the page's issuer
    (ТЗ «единый расчёт» §7). What is left out stays in `marks` to be drawn."""
    rec = co.twelve
    if not rec:
        return h
    if i != co.grid['ytd']:
        marks = {**_too_large(h), **{k: {'value': v['value'], 'status': v['status'], **_of_filed(v)} for k, v in _filed_at(co, i).items() if h.get(k) is None}}
        return {**h, **dict.fromkeys(marks), 'marks': {**(h.get('marks') or {}), **marks}} if marks else h
    same, metrics = (rec['base'] or {}).get('end') == end, issuer_twelve.drawn(rec)
    return {**h, **{k: v['value'] if same and status.counted(v) else None for k, v in metrics.items()},
            'marks': {**(h.get('marks') or {}), **{k: {'value': v['value'], 'status': v['status'] if v['marks'] else 'other_period', **({'refuted': v['refuted']} if v.get('refuted') else {}), **_of_sound_year(v), **_of_filed(v)}
                                                   for k, v in metrics.items() if v['marks'] or not same}}, 'base': rec['base']}


def _filed_at(co: m.Issuer, i) -> dict[str, dict]:
    """The indicators of period i that stand on the amount a refused line files: of the
    twelve months, or of the full year that stands for them."""
    base = (co.twelve or {}).get('base') or {}
    if i != co.grid['ytd'] and (base.get('kind') == 'ttm' or co.grid['keys'][i] != str(base.get('year'))):
        return {}
    return {k: v for k, v in issuer_twelve.drawn(co.twelve).items() if status.AS_FILED in v['marks']} if co.twelve and co.twelve.get('as_filed') else {}


def _of_filed(judged: dict) -> dict:
    """All the doubts of a figure struck on the amount a refused line files, and what was refused."""
    return {'marks': judged['marks'], 'why': judged['why']} if status.AS_FILED in judged['marks'] else {}


def _over_twelve(co: m.Issuer, h: dict, year: dict, name: str | None, end: str | None) -> dict:
    """An enterprise's sums of the same twelve months; what exists for whole
    years only is the last full year's (`year`, called `name`), the same year
    for every peer. EBITDA that cannot be struck for these months keeps that
    year's figure as a mark naming it: drawn, never compared."""
    same = (co.twelve['base'] or {}).get('end') == end
    flows = co.twelve.get('flows') or {}
    found = (co.twelve.get('ebitda') if same else None) or {}
    ebitda = {k: found.get(part) for k, part in EBITDA.items()}
    marks = {} if same else {k: {'value': None, 'status': 'other_period'} for k in TWELVE_SUMS}
    marks |= {k: {'value': year[k], 'status': 'other_period', 'year': int(name)} for k, v in ebitda.items() if v is None and year.get(k) is not None}
    return {**h, **({'marks': marks} if marks else {}), **{k: flows.get(k) if same else None for k in TWELVE_SUMS}, **ebitda, **{k: year.get(k) for k in WHOLE_YEAR}}


def peer_at(group: dict[str, m.Issuer], kind, i, market, cbu=None, end=None, own=None, own_ticker=None) -> dict[str, dict]:
    """`end` is the last day of the twelve months of the page's issuer, `own` its ticker:
    its row is there even with no ROE or margin to compare, as its multiples stand on it.
    `own_ticker` names the page's issuer whatever it has: only it gets amounts per share.
    Every issuer of the kind whose indicators exist at period i, with the
    multiples given (today's for the latest period, none for an earlier one)
    and the bank's CBU figures of that period end."""
    out = {}
    for t, co in group.items():
        if co.kind != kind:
            continue
        hist = m.history(co)
        if i < 0 or i >= len(hist):
            continue
        h = hist[i]
        if t != own and not _filed_at(co, i) and ((h.get('roe') is None and h.get('nim') is None) if kind == 'bank' else (h.get('nm') is None and h.get('roe') is None)):
            continue
        mk = market.get(t) or {}
        if kind != 'bank' and i == co.grid['ytd']:
            if not co.twelve:
                continue
            h = _over_twelve(co, h, hist[i - 1] if i else {}, co.grid['keys'][i - 1] if i else None, end)
        h = _counted(co, h, i, end)
        # On the profit a report files though its lines disagree: the figure «Рынок» prints, marked.
        filed = {k: status.filed_mark(v['as_filed']) for k, v in (mk.get('marks') or {}).items() if v.get('as_filed')}
        if filed:
            mk = {**mk, 'marks': {**mk['marks'], **filed}}
        priced = {k: v for k, v in (mk.get('marks') or {}).items() if k in MARKET}
        if end and (mk.get('unified') or {}).get('pe_end') not in (None, end):  # P/E of other twelve months, like ROE of them
            other = {k: {'value': mk[k], 'status': 'other_period'} for k in ('pe', 'ps') if mk.get(k) is not None}
            priced |= {k: v for k, v in other.items() if k in MARKET}
            mk = {**mk, 'marks': {**(mk.get('marks') or {}), **other}}
        for k in ('pe', 'pb'):  # no figure for want of a report's line, not of a price (UTGA's P/B)
            if mk.get(k) is None and k not in priced and ((mk.get('metric_reasons') or {}).get(k) or {}).get('code') == 'MISSING_FINANCIALS':
                priced[k] = {'value': None, 'status': status.NO_DATA}
        if coefficients.shares_differ(co, i, mk):
            priced |= {k: status.doubted(priced.get(k) or {'value': mk[k]}, status.SHARES_DIFFER) for k in ('pe', 'pb') if k in priced or mk.get(k) is not None}
        if priced:
            h = {**h, 'marks': {**(h.get('marks') or {}), **priced}}
        found = (cbu or {}).get(t) or {}
        row = {**h, **{k: v for k, v in found.items() if k not in _CBU_OWN}, 'y': i, **{k: None if k in priced else mk.get(k) for k in ('pe', 'pb', 'dy')}}
        out[t] = _with_coefficients(co, row, coefficients.laid(co, i, mk or None, found, t == own_ticker))
    return out


# Read by the coefficients alone.
_CBU_OWN = frozenset({'cbuA', 'place', *coefficients.FROM_CBU})


def _with_coefficients(co: m.Issuer, row: dict, laid: dict) -> dict:
    """The row with the figures of the company's type and without those that mean
    nothing for it; a figure under a mark stays in `marks`, a word in `say`."""
    hidden = coefficients.HIDDEN[coefficients.family_of(co)]
    marks = {k: v for k, v in {**(row.get('marks') or {}), **laid['marks']}.items() if k not in hidden}
    counted = {k: v for k, v in laid['v'].items() if k not in laid['marks']}
    out = {**{k: None if k in hidden else v for k, v in row.items() if k != 'marks'}, **counted, **dict.fromkeys(laid['marks'])}
    return {**out, **({'marks': marks} if marks else {}), **{part: laid[part] for part in ('say', 'n') if laid[part]}}


def _own_figures(co: m.Issuer) -> list[dict]:
    """The issuer's own coefficients of every period that may be compared."""
    if co.coefficients is None:
        co.coefficients = [coefficients.laid(co, i, None, None) for i in range(co.grid['n'])]
    return [{k: v for k, v in row['v'].items() if k not in row['marks']} for row in co.coefficients]


def judged_history(co: m.Issuer) -> list[dict]:
    """The history without the figures a mark keeps out of comparisons, and
    without the revenue growth of part of a year."""
    hist, i = m.history(co), co.grid['ytd']
    bad = m.bad_periods(co, m.dq_checks(co))
    if bad:  # a report that does not close: the whole period stays out
        hist = [dict.fromkeys(row) if j in bad else row for j, row in enumerate(hist)]
    if co.twelve:  # a percentage of a base too small to compare is no usual level either (UTHK 2024: ROE 374)
        hist = [{**row, **dict.fromkeys(_too_large(row))} for row in hist]
    hist = [{**row, **(extra if j not in bad else {})} for j, (row, extra) in enumerate(zip(hist, _own_figures(co)))]
    marked = {k for k, v in ((co.twelve or {}).get('metrics') or {}).items() if v['marks']} | {PART_REVENUE}
    return hist if i < 0 else [*hist[:i], {k: None if k in marked else v for k, v in hist[i].items()}, *hist[i + 1:]]


def scores(co: m.Issuer, sel, at, pool, metrics, of=None) -> list[dict]:
    """Self and peer percentiles of each metric (ТЗ «Процентили для „Коэффициентов“»);
    `of` is the column of the year the figures of `of_year` are compared on, where it is not the period's own."""
    out = []
    for k, own in _own_places(co, sel, metrics).items():
        share = below(at, co.ticker, pool, k)
        peer = None if share is None else (share if dict(metrics)[k] > 0 else 100 - share)
        out.append({'k': k, 'self': own['self'], 'peer': peer, 'lv': own['lv'], 'last': own['last'], **_dated(co, k, of)})
    return out


def _place_in(past, value, direction) -> float | None:
    """The share of the company's own earlier figures this one is better than; two of them at least make a past."""
    return (sum((v - value) * direction < 0 for v in past) + sum(v == value for v in past) / 2) / len(past) * 100 if len(past) >= 2 else None


def _own_places(co: m.Issuer, sel, metrics) -> dict[str, dict]:
    """{metric: the latest figure up to the chosen period, its column and its place among the company's own past}."""
    hist, out = judged_history(co), {}
    for k, direction in metrics:
        ys = [i for i in range(co.grid['n']) if i <= sel and hist[i].get(k) is not None]
        if not ys:
            continue
        last = ys[-1]
        lv = hist[last][k]
        prev = [hist[i][k] for i in ys if i not in (last, co.grid['ytd'], _repeats(co, k, last))]
        # Part of a year is not set against whole ones, nor a rate over years against one over another number of them.
        alone = k in coefficients.OVER_YEARS or k in PART_YEAR and last == co.grid['ytd']
        out[k] = {'self': None if alone else _place_in(prev, lv, direction), 'lv': lv, 'last': last}
    return out


def _is_market(k) -> bool:
    """Whether the figure stands on today's price, whatever period is chosen."""
    return k in MARKET or k in coefficients.TODAY


def _valued(priced: dict, k) -> list:
    """What the figure was at the ends of the company's past years."""
    return [v for row in priced.values() if (v := row['v'].get(k)) is not None]


def _points(own: dict, priced: dict, rows: dict, metrics) -> dict[str, list]:
    """The «к себе × к отрасли» matrix and the lists above it: every metric with a place both in the
    company's past and in its group is a point, and the lists are the upper and the lower half of the points."""
    quad, good, bad = [], [], []
    for k, direction in metrics:
        row = rows[k]
        if not row['pp']:
            continue
        of = {part: row[part] for part in ('of',) if part in row}
        if _is_market(k):
            point = {'self': _place_in(_valued(priced, k), row['mv'], direction), 'lv': row['mv'], 'today': True}
        else:
            point = own.get(k) or {'self': None}
        if point['self'] is None:
            continue
        quad.append({'k': k, 'self': point['self'], 'peer': row['pp']['gd'], **{part: v for part, v in point.items() if part != 'self'}, **of})
        (good if row['pp']['gd'] >= 50 else bad).append({'k': k, 'n': row['pp']['n'], 'word': row['pp']['word'], **of})
    return {'quad': quad, **{name: sorted(side, key=lambda x: -x['n']) for name, side in (('good', good), ('bad', bad))}}


def _dated(co, k, of) -> dict:
    return {'of': of} if of is not None and k in of_year(co) else {}


# --------------------------------------------- a full year in place of twelve months
def standing_year(co: m.Issuer) -> int | None:
    """The column of the full year that stands for the issuer's twelve months, None where it has these (or neither)."""
    base = (co.twelve or {}).get('base')
    return co.grid['index'].get(str(base['year'])) if base and base['kind'] != 'ttm' and co.grid['ytd'] >= 0 else None


def of_year(co: m.Issuer) -> frozenset:
    """What is of that year then: all that is struck on the income statement. The balance is the latest one all the same."""
    record = unified_metrics.METRICS['bank' if co.kind == 'bank' else 'industry']
    if co.kind == 'bank':
        return frozenset(record)
    flows = {k for k, *_ in coefficients.KEYS[coefficients.family_of(co)]} - coefficients.AT_DATE - coefficients.OVER_YEARS - coefficients.TODAY
    return frozenset({*record, *flows, *TWELVE_SUMS, *EBITDA, *WHOLE_YEAR})


def _repeats(co: m.Issuer, k, last) -> int | None:
    """The column whose very figure the unfinished period shows again: no past to set it against."""
    return standing_year(co) if last == co.grid['ytd'] and k in of_year(co) else None


def on_year(at: dict, year: dict, flows) -> dict[str, dict]:
    """The rows `at` of the period chosen with `flows` of the year's rows in place of
    their own: one and the same year for every company, and none for one without it."""
    out = {}
    for t in dict.fromkeys((*at, *year)):
        row, then = at.get(t) or {}, year.get(t) or {}
        marks = {**{k: v for k, v in (row.get('marks') or {}).items() if k not in flows}, **{k: v for k, v in (then.get('marks') or {}).items() if k in flows}}
        out[t] = {**{k: v for k, v in row.items() if k != 'marks'}, **{k: then.get(k) for k in flows}, **({'marks': marks} if marks else {})}
    return out


# ------------------------------------------------------- «Коэффициенты»
def _self_rows(co: m.Issuer, sel, metrics):
    """The heat map's own-history half: values by year, usual level, trend."""
    drawn, hist, grid = m.history(co), judged_history(co), co.grid
    ys = [i for i in range(grid['n']) if any(v is not None and k not in AMOUNTS for k, v in drawn[i].items())]
    rows = {}
    for k, unit, direction in metrics:
        market = _is_market(k)
        hv = [None if market else hist[i].get(k) for i in ys]
        if k in coefficients.ALL and (not direction or k in coefficients.OVER_YEARS):
            rows[k] = {'heat': [None] * len(ys), 'trend': None}  # an amount, or a rate of its own number of years: nothing to set it against
            continue
        part = k in PART_YEAR
        year = _repeats(co, k, grid['ytd'])
        again = year is not None and hist[year].get(k) is not None  # the year's figure stands in both columns: one of them counts
        vals = [v for i, v in zip(ys, hv) if v is not None and not ((part or again) and i == grid['ytd'])]
        med = median(vals)
        span = ((max(vals) - min(vals)) or 1) if vals else 1
        last_i = next((i for i, v in zip(reversed(ys), reversed(hv)) if i <= sel and v is not None), None)
        last_v = hist[last_i][k] if last_i is not None else None
        prev = [hist[i].get(k) for i in ys if last_i is not None and i < last_i and i not in (grid['ytd'], _repeats(co, k, last_i))][-3:]
        prev = [v for v in prev if v is not None]
        trend = None
        # Beside months of revenue growth the sign would be the last full year's, against the figure it stands by.
        months = k == PART_REVENUE and 0 <= grid['ytd'] <= sel and drawn[grid['ytd']].get(k) is not None
        if not market and last_v is not None and prev and not months and not (part and last_i == grid['ytd']):
            a = sum(prev) / len(prev)
            dlt, th = (last_v - a) * direction, abs(a) * .1 + (1 if unit == '%' else .05)
            trend = 'up' if dlt > th else 'dn' if dlt < -th else 'eq'
        heat = [None if v is None or (part and i == grid['ytd']) else max(-1.0, min(1.0, (v - med) / span * 2 * direction))
                for i, v in zip(ys, hv)]
        rows[k] = {**({} if k in coefficients.ALL else {'hv': [None if market else drawn[i].get(k) for i in ys]}), 'med': med, 'heat': heat, 'trend': trend}
    return ys, rows


def _priced_heat(ys, priced, k, direction) -> list:
    """The colour of the past years of a figure that stands on a price, against what is usual for the company; today's has none."""
    values = [(priced.get(i) or {'v': {}})['v'].get(k) for i in ys]
    held = [v for v in values if v is not None]
    med, span = median(held), ((max(held) - min(held)) or 1) if held else 1
    return [None if v is None else max(-1.0, min(1.0, (v - med) / span * 2 * direction)) for v in values]


def _pool_rows(co, chosen, today, metrics, of=None):
    """The heat map's peer half: median of the group and the issuer's place in it.
    Both are (rows, pool): of the chosen period, and of the latest one, where
    today's multiples stand whatever period is chosen. `of` as in `scores`."""
    rows = {}
    for k, _unit, direction in metrics:
        market = _is_market(k)
        at, pool = today if market and co.twelve else chosen
        mv, share = (at.get(co.ticker) or {}).get(k), below(at, co.ticker, pool, k)
        pp = None
        if share is not None and direction:
            gd = share if direction > 0 else 100 - share
            word = ('cheaper' if gd >= 50 else 'pricier') if market and k != 'dy' else ('better' if gd >= 50 else 'worse')
            pp = {'gd': gd, 'word': word, 'n': gd if gd >= 50 else 100 - gd}
        rows[k] = {'mv': mv, 'pmed': usual(at, co.ticker, pool, k), 'pp': pp, **_dated(co, k, of)}
        if rows[k]['pmed'] is None and k not in coefficients.ALL and sum((at.get(x, {}).get('marks') or {}).get(k, {}).get('status') == 'other_period' for x in pool) >= 2:
            rows[k]['why'] = 'other_period'  # the group has the figure, of other twelve months (MCBA: 2025 beside 14 banks)
    return rows


# ------------------------------------------------------ circular matrix
def _matches(vals, ms, a, b):
    w, l, eq = [], [], []
    for idx, (k, direction) in enumerate(ms):
        x, y = vals[a][idx], vals[b][idx]
        if x is None or y is None:
            continue
        item = {'k': k, 'a': x * direction, 'b': y * direction}
        (w if x > y else l if x < y else eq).append(item)
    return w, l, eq


def _chord(ids_or_periods, vals, ms, self_idx):
    n = len(vals)
    if n < 2 or self_idx < 0:
        return None
    wins = [[0] * n for _ in range(n)]
    for a in range(n):
        for b in range(n):
            if a != b:
                wins[a][b] = len(_matches(vals, ms, a, b)[0])
    rivals = []
    for b in range(n):
        if b == self_idx:
            continue
        w, l, eq = _matches(vals, ms, self_idx, b)
        rivals.append({'b': b, 'w': w, 'l': l, 'eq': eq})
    rivals.sort(key=lambda r: -(len(r['w']) - len(r['l'])))
    strong = []
    for i in range(n):
        out = []
        for idx, (k, _d) in enumerate(ms):
            v = vals[i][idx]
            if v is None:
                continue
            others = [row[idx] for j, row in enumerate(vals) if j != i and row[idx] is not None]
            if len(others) < 2:
                continue
            better = sum(x < v for x in others)
            out.append({'k': k, 'sh': better / len(others), 'better': better, 'worse': len(others) - better, 'of': len(others)})
        strong.append({'top': sorted([x for x in out if x['sh'] >= 0.7], key=lambda x: -x['sh']),
                       'low': sorted([x for x in out if x['sh'] <= 0.3], key=lambda x: x['sh'])})
    return {'members': ids_or_periods, 'self': self_idx, 'rivals': rivals, 'wins': wins, 'strong': strong,
            'matched': any(r['w'] or r['l'] for r in rivals)}


def chord_peers(co, at, pool, ms, size_key):
    """The issuer against up to eight peers closest in size, each side scored
    only on a full year: with fewer than half the metrics every match is a 0:0."""
    def enough(x):
        return sum(at.get(x, {}).get(k) is not None for k, _ in ms) * 2 >= len(ms)

    me_ok = enough(co.ticker)
    base = at.get(co.ticker, {}).get(size_key) if me_ok else None
    near = []
    if m._gt(base, 0):
        cands = [x for x in pool if m._gt(at.get(x, {}).get(size_key), 0) and enough(x)]
        near = sorted(cands, key=lambda x: abs(math.log(at[x][size_key] / base)))[:8]
    ids = [co.ticker, *near] if near else []
    vals = [[at[x][k] * d if at.get(x, {}).get(k) is not None else None for k, d in ms] for x in ids]
    result = _chord(ids, vals, ms, 0)
    return result or {'members': [], 'reason': 'no_peers' if me_ok else 'no_self'}


def chord_years(co, sel, ms):
    """The issuer's periods against each other; one whose profit is a full year's is that year itself and stays out."""
    hist, again = judged_history(co), co.grid['ytd'] if standing_year(co) is not None else None
    ys = [i for i in range(co.grid['n']) if i <= sel and i != again and sum(hist[i].get(k) is not None for k, _ in ms) >= 6]
    vals = [[hist[i][k] * d if hist[i].get(k) is not None else None for k, d in ms] for i in ys]
    return _chord(ys, vals, ms, len(ys) - 1) or {'members': [], 'reason': 'years'}


# ------------------------------------------------------------- «Аналоги»
def industry_peers(co, at, same, every):
    """Cards and medians of «Аналоги» for the sector group (when it has three
    companies with the issuer) and for every company of its type; the rows themselves are `at`."""
    if co.ticker not in at:
        return None
    out = {}
    for name, members in (('same', same), ('all', every)):
        if name == 'same' and len(same) + 1 < FEWEST:
            continue
        med = {k: usual(at, co.ticker, members, k) for k in RV_COLUMNS}
        cards = {k: None if at[co.ticker].get(k) is None else {'v': at[co.ticker][k], 'p': below(at, co.ticker, members, k), 'med': med[k]}
                 for k in RV_CARDS if k not in coefficients.HIDDEN[coefficients.family_of(co)]}
        out[name] = {'cards': cards, 'med': med}
    return out


def bank_peers(co, at, others):
    if co.ticker not in at:
        return None
    at = {t: {**row, 'as': row.get('A')} for t, row in at.items()}
    med = {k: usual(at, co.ticker, others, k) for k in BANK_RV_COLUMNS}
    cards = {}
    for k, direction in BANK_CARDS:
        share = below(at, co.ticker, others, k)
        cards[k] = None if share is None else {'v': at[co.ticker][k], 'gd': share if direction > 0 else 100 - share, 'med': med[k]}
    return {'cards': cards, 'med': med}


# ------------------------------------------------------------ registry
def registry_row(ticker: str, view: dict[str, Any]) -> dict[str, Any]:
    """One issuer's line of the «Реестр расхождений», read off the very view
    its own Quality tab draws (issuer_service.statement), so the two say the
    same: `blocking` / `warnings` are its auditor's counted findings, `block`
    / `warn` the table's periods with a cell marked ✕ / ! (a cell shows its
    worst check; a note, a missing report and a report outside the table mark
    none), `top` the table's first ✕, else its first !, and `issuer` what the
    auditor says of the issuer as a whole (a stale report), uncounted."""
    n = len((view.get('grid') or {}).get('keys') or [])
    marks: dict[tuple, str] = {}
    first: dict[str, dict] = {}
    for c in view.get('dq') or []:
        if c.get('row') == 'have' or c.get('lvl') not in ('block', 'warn') or not 0 <= c.get('y', -1) < n:
            continue
        cell = (c['row'], c['y'])
        if marks.get(cell) != 'block':
            marks[cell] = c['lvl']
        first.setdefault(c['lvl'], c)
    audit = view.get('audit') or []
    top = first.get('block') or first.get('warn')
    return {'t': ticker, 'bank': view.get('kind') == 'bank',
            'blocking': sum(a['lvl'] == 'block' for a in audit), 'warnings': sum(a['lvl'] == 'warn' for a in audit),
            'block': len({y for (_, y), v in marks.items() if v == 'block'}),
            'warn': len({y for (_, y), v in marks.items() if v == 'warn'}),
            'top': {**top, 'keys': view['grid']['keys']} if top else None,
            'issuer': view.get('auditIssuer') or [], 'reports': view.get('reports')}


# ------------------------------------------------------------- CBU tables
CBU_KINDS = ('structure', 'npl', 'main')


def cbu_day(grid, i) -> str:
    """The CBU table that holds period i's end: «на 1 января» of the next year,
    or the day after a year-to-date report."""
    key = grid['keys'][i]
    if key.isdigit():
        return f'{int(key) + 1:04d}-01-01'
    return (date.fromisoformat(key.removeprefix('asof:')) + timedelta(days=1)).isoformat()


def _mn(v):
    return None if v is None else v * 1000


def _share(part, other):
    return part / (part + other) * 100 if part is not None and other is not None and part + other > 0 else None


def _bank_shares(table: dict, owner: dict[str, set], rows: dict[str, dict]) -> None:
    """Each bank's part of the assets, loans and deposits of every bank of the
    country, off the amounts themselves (the table's own percentages are
    rounded), and its place among them by assets."""
    total = table.get('sector') or {}
    for r in ranked_banks(table):
        ts = owner.get(r.get('ticker')) or set()
        if len(ts) == 1:
            row = rows.setdefault(next(iter(ts)), {})
            row.update({key: r[field] / total[field] * 100 if r.get(field) is not None and (total.get(field) or 0) > 0 else None
                        for key, field in (('msa', 'assets_bn'), ('msl', 'loans_bn'), ('msd', 'deposits_bn'))},
                       cbuA=_mn(r.get('assets_bn')), place=[r['assets_rank'], r['rank_population']] if r['assets_rank'] else None)


def cbu_at(grid, tables: dict[tuple[str, str], dict], aliases: dict[str, list[str]]) -> dict[int, dict]:
    """{period: {date, src, rows: {page ticker: figures}}} from the CBU tables
    keyed by (kind, date). Only the table of the period end's own date is
    used: a later or earlier month is a different balance. Amounts are
    millions of sum; a component the CBU withheld stays None."""
    owner = {}
    for t, names in aliases.items():
        for x in {t, *(names or ())}:
            owner.setdefault(x, set()).add(t)
    out = {}
    for i in range(grid['n']):
        day = cbu_day(grid, i)
        rows, src = {}, {}
        for kind in CBU_KINDS:
            table = tables.get((kind, day))
            if not table:
                continue
            src[kind] = table.get('source_url')
            if kind == 'main':
                _bank_shares(table, owner, rows)
                continue
            for r in table.get('rows') or []:
                ts = owner.get(r.get('ticker')) or set()
                if len(ts) != 1:
                    continue
                row = rows.setdefault(next(iter(ts)), {})
                if kind == 'npl':
                    row['npl'] = r.get('npl_pct')
                    continue
                hl, cl = r.get('household_loans_bn'), r.get('company_loans_bn')
                hd, cd = r.get('household_deposits_bn'), r.get('company_deposits_bn')
                row.update(HL=_mn(hl), CL=_mn(cl), HD=_mn(hd), CD=_mn(cd), hls=_share(hl, cl), hds=_share(hd, cd))
        if rows:
            out[i] = {'date': day, 'src': src, 'rows': rows}
    return out


# ------------------------------------------------------------- payload
def live_period(co: m.Issuer) -> int | None:
    """The period today's market multiples stand beside: the latest one the page offers."""
    years = m.avail_years(co)
    return m.peer_year(co, max(years)) if years else None


def compare_view(co: m.Issuer, sector, group: dict[str, m.Issuer], sectors: dict[str, str], market, cbu=None) -> dict[str, Any]:
    """`group` holds every issuer on the page's grid (the issuer itself with its full lines), of
    which only those of its own type are its peers; `cbu` is `cbu_at` of the bank group."""
    bank, co.sector = co.kind == 'bank', sector
    for t, x in group.items():
        x.sector = sector if t == co.ticker else sectors.get(t)
    own = coefficients.family_of(co)
    group = {t: x for t, x in group.items() if coefficients.family_of(x) == own}
    live = live_period(co)
    cbu = cbu or {}
    end = ((co.twelve or {}).get('base') or {}).get('end')

    def mk(year):
        return market if year == live else {}
    shown = lambda metrics: tuple(x for x in metrics if x[0] not in coefficients.HIDDEN[own] and (x[0] not in coefficients.ALL or x[0] in dict.fromkeys(k for k, *_ in coefficients.KEYS[own])))
    ratio_metrics = (*shown(BMX if bank else MX), *coefficients.KEYS[own])
    score_metrics = shown(BSM if bank else SM)
    # What the matrix may draw: the whole table but its amounts, the familiar ones first.
    matrix_metrics = tuple(({**dict(score_metrics), **{k: direction for k, _, direction in ratio_metrics if direction}}).items())
    co.coefficients = [coefficients.laid(co, i, None, ((cbu.get(i) or {}).get('rows') or {}).get(co.ticker) if bank else None) for i in range(co.grid['n'])]
    chord_metrics = tuple(x for x in score_metrics if x[0] != 'er')
    size_key = 'as' if bank else 'rev'
    years, sels = {}, {}
    mine = (market or {}).get(co.ticker)
    bad = m.bad_periods(co, m.dq_checks(co)) if mine else {}
    now = max(m.avail_years(co), default=None)  # the column of today's figures; `live` is the year before where its report cannot be compared
    priced = {i: row for i in range(co.grid['n']) if i != now and (row := market_years.priced(co, i, mine, i in bad))}

    def add(year):
        at = peer_at(group, co.kind, year, mk(year), (cbu.get(year) or {}).get('rows') if bank else None, end, co.ticker if co.twelve else None, co.ticker)
        every = [t for t in at if t != co.ticker]
        years[year] = {'at': at, 'all': every, 'same': every if own != 'enterprise' else [t for t in every if sectors.get(t) == sector]}
        if bank:
            c = cbu.get(year)
            years[year]['cbu'] = {'date': c['date'], 'src': c['src']} if c else None

    periods = [(sel, m.peer_year(co, sel)) for sel in m.avail_years(co)]
    stands = standing_year(co)
    for year in (*(year for _, year in periods), *(() if stands is None else (stands,))):
        if year not in years:
            add(year)
    for sel, year in periods:
        y = years[year]
        at = y['at']
        ys, self_rows = _self_rows(co, sel, ratio_metrics)
        for k, _unit, direction in ratio_metrics:
            if priced and direction and k in market_years.KEYS:
                self_rows[k]['heat'] = _priced_heat(ys, priced, k, direction)
        # No twelve months of its own: what the profit is in is set against that very year of the others (MCBA: 2025 beside 2025).
        of = stands if sel == co.grid['ytd'] and stands != year else None
        beside, lists = at, y
        if of is not None:
            beside = on_year(at, years[of]['at'], of_year(co))
            lists = {name: list(dict.fromkeys((*y[name], *years[of][name]))) for name in ('same', 'all')}
        pools, places = {}, _own_places(co, sel, matrix_metrics)
        for name in ('same', 'all'):
            pool = lists[name] if len(lists[name]) + 1 >= FEWEST else []  # two companies of a type are nobody to compare with
            rows = _pool_rows(co, (beside, pool), (years[live]['at'], years[live][name]), ratio_metrics, of)
            pools[name] = {'rows': rows, **_points(places, priced, rows, matrix_metrics),
                           'chord': chord_peers(co, beside, pool, chord_metrics, size_key)}
        entry = {'year': year, 'ys': ys, 'self': self_rows, 'pools': pools, 'chordYears': chord_years(co, sel, chord_metrics), **({} if of is None else {'of': of})}
        if bank:
            checked = m.bank_checked(co)
            ov = m.near_idx(co, sel, lambda j: checked[j]['bal'] and co.g('NP', j) is not None and m.bank_pl_ok(co, j))
            entry['overview'] = sorted([s for s in scores(co, ov, beside, lists['all'], score_metrics, of) if s['peer'] is not None],
                                       key=lambda s: -s['peer'])
            entry['peers'] = bank_peers(co, at, y['all'])
        else:
            entry['peers'] = industry_peers(co, at, y['same'], y['all'])
        sels[sel] = entry
    if bank:
        for y in years.values():
            y['at'] = {t: {**row, 'as': row.get('A')} for t, row in y['at'].items()}
    told = [{**{part: row[part] for part in ('v', 'say', 'n', 'marks')},
             **({'day': cbu_day(co.grid, i), 'place': (((cbu.get(i) or {}).get('rows') or {}).get(co.ticker) or {}).get('place')} if bank else {})}
            for i, row in enumerate(co.coefficients)]
    return {'kind': co.kind, 'years': years, 'sel': sels, 'live': live,
            'coef': {'family': own, 'keys': coefficients.KEYS[own], 'hidden': coefficients.HIDDEN[own], 'own': told, 'chord': len(chord_metrics), **({'priced': priced} if priced else {})}}


def convert_compare(view: dict[str, Any], rates: list[dict | None]) -> dict[str, Any]:
    """Peer amounts in dollars at the period's rates, a marked amount of the last
    full year at that year's; ratios and percentiles untouched."""
    def rate(k, i):
        r = rates[i] or {}
        return (r.get('flow12') if view['kind'] != 'bank' else None) or r.get('flow') if k in FLOW_MONEY else r.get('stock')

    def money(k, v, i):
        return None if v is None or rate(k, i) is None else v / rate(k, i)

    def conv(row, i):
        out = {k: money(k, v, i) if k in MONEY else v for k, v in row.items()}
        if row.get('marks'):
            out['marks'] = {k: {**v, 'value': money(k, v['value'], i - 1 if v.get('year') else i)} if k in MONEY and (v.get('year') or k in coefficients.MONEY) else v for k, v in row['marks'].items()}
        return out

    def told(row, i):
        marks = {k: {**v, 'value': money(k, v['value'], i)} if k in coefficients.MONEY else v for k, v in row['marks'].items()}
        return {**row, 'v': {k: money(k, v, i) if k in coefficients.MONEY else v for k, v in row['v'].items()}, 'marks': marks}

    years = {y: {**v, 'at': {t: conv(row, y) for t, row in v['at'].items()}} for y, v in view['years'].items()}
    sels = {}
    for sel, entry in view['sel'].items():
        peers = entry.get('peers')
        if peers:
            y = entry['year']
            if 'med' in peers:
                peers = {**peers, 'med': conv(peers['med'], y)}
            else:
                peers = {name: {**p, 'med': conv(p['med'], y)} for name, p in peers.items()}
        sels[sel] = {**entry, 'peers': peers}
        if entry.get('pools'):  # the issuer's amount and the group's, beside the ratios
            sels[sel]['pools'] = {name: {**pool, 'rows': {k: {**r, **{f: money(k, r[f], view['live'] if k in coefficients.TODAY else r.get('of', entry['year'])) for f in ('mv', 'pmed')}} if k in coefficients.MONEY else r
                                                         for k, r in pool['rows'].items()}} for name, pool in entry['pools'].items()}
    return {**view, 'years': years, 'sel': sels, 'coef': {**view['coef'], 'own': [told(row, i) for i, row in enumerate(view['coef']['own'])],
                                                                  **({'priced': {i: told(row, i) for i, row in view['coef']['priced'].items()}} if view['coef'].get('priced') else {})}}


def _short(value):
    """Eight significant digits: more than any figure of the page is drawn with."""
    if isinstance(value, float):
        return float(f'{value:.8g}') if math.isfinite(value) else value
    if isinstance(value, dict):
        return {k: _short(v) for k, v in value.items()}
    return [_short(v) for v in value] if isinstance(value, list) else value


def _said(row: dict) -> dict:
    """A row without what it has no figure for: the page reads a missing one as none."""
    return {k: v for k, v in row.items() if v is not None and not (isinstance(v, list) and v and all(x is None for x in v))}


def light(view: dict[str, Any]) -> dict[str, Any]:
    """The comparison as it is sent. Every period repeats a row for each
    indicator and each group, so the empty ones and the last digits of a float
    were a third of the answer. The companies' own figures (`years`) stay whole:
    the page's sums and its Excel files are read off them."""
    sels = {}
    for sel, entry in view['sel'].items():
        rows = {k: {**_said(r), **({'heat': [None if x is None else round(x, 2) + 0.0 for x in r['heat']]} if any(x is not None for x in r['heat']) else {})} for k, r in entry['self'].items()}
        pools = {name: {**pool, 'rows': {k: _said(r) for k, r in pool['rows'].items()}} for name, pool in entry['pools'].items()}
        peers = entry['peers']
        if peers:
            peers = {**peers, 'med': _said(peers['med'])} if 'med' in peers else {name: {**p, 'med': _said(p['med'])} for name, p in peers.items()}
        sels[sel] = _short({**entry, 'self': rows, 'pools': pools, 'peers': peers})
    return {**view, 'sel': sels}
