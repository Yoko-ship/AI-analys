"""How an issuer ranks among its peers, for every period of its page.

Peers are every industrial issuer (or every bank) of the catalogue peer pack,
placed on the issuer's own period grid. For each period the page can choose
this module returns the «Коэффициенты» heat map and percentiles, the
«к себе × к отрасли» matrix, the circular matrix with its match scores, the
«Аналоги» table and cards, and the bank overview's strengths — for both
comparison groups (the issuer's sector, and everyone), so switching the group
or the year on the page asks the server nothing.

Market multiples (P/E, P/B, dividend yield, E/P, five-year growth) come from
the terminal screener and are today's: they stand beside the issuer's latest
period only (`live`), because today's price says nothing of an earlier year and
the share count of that date is not kept.

A bank's loans and deposits of households and companies, and its NPL share,
come from the CBU tables published for the first day after the period ends.
"""
from __future__ import annotations

import math
from typing import Any

from datetime import date, timedelta

from server.catalog import issuer_model as m
from unified import status

# (key, unit, direction): direction 1 = higher is better.
MX = (('rg', '%', 1), ('gm', '%', 1), ('om', '%', 1), ('nm', '%', 1), ('roe', '%', 1), ('roa', '%', 1),
      ('de', '×', -1), ('er', '%', 1), ('cr', '×', 1), ('ic', '×', 1), ('at', '×', 1), ('pe', '×', -1), ('pb', '×', -1), ('dy', '%', 1))
SM = (('rg', 1), ('gm', 1), ('om', 1), ('nm', 1), ('roe', 1), ('roa', 1), ('de', -1), ('er', 1), ('cr', 1), ('ic', 1), ('at', 1))
BMX = (('lg', '%', 1), ('dg', '%', 1), ('nim', '%', 1), ('yiea', '%', 1), ('yl', '%', 1), ('cof', '%', -1), ('spr', 'п.п.', 1),
       ('nis', '%', 1), ('cir', '%', -1), ('roe', '%', 1), ('roa', '%', 1), ('cor', '%', -1), ('res', '%', -1), ('iea', '%', 1),
       ('ldr', '%', -1), ('dsh', '%', 1), ('tdsh', '%', 1), ('er', '%', 1), ('liq', '%', 1), ('pe', '×', -1), ('pb', '×', -1), ('dy', '%', 1))
BSM = (('lg', 1), ('dg', 1), ('nim', 1), ('iea', 1), ('spr', 1), ('nis', 1), ('cir', -1), ('roe', 1), ('roa', 1), ('cor', -1),
       ('res', -1), ('ldr', -1), ('er', 1), ('liq', 1))
MARKET = frozenset({'pe', 'pb', 'dy'})
# Growth since the previous year end: a year-to-date figure covers fewer months
# than a year and is not annualised, so it is shown but never judged against
# whole years (heat, usual level, trend, own percentile).
PART_YEAR = frozenset({'lg', 'dg'})
# The same of revenue: months against the same months of last year. The history
# draws it; every comparison stays with whole years (`WHOLE_YEAR`).
PART_REVENUE = 'rg'
# Amounts that are not ratios: never part of a ratio heat map row.
AMOUNTS = frozenset({'A', 'NL', 'DEP', 'E', 'NP', 'as', 'rev', 'gp', 'op', 'np', 'eq'})
MONEY = frozenset({'rev', 'gp', 'op', 'np', 'eq', 'as', 'ebitda', 'A', 'NL', 'DEP', 'E', 'NP', 'HL', 'CL', 'HD', 'CD'})
FLOW_MONEY = frozenset({'rev', 'gp', 'op', 'np', 'ebitda', 'NP'})
# An enterprise's sums the twelve-month record holds under the same names.
TWELVE_SUMS = ('rev', 'gp', 'op', 'np')
RV_COLUMNS = ('rev', 'gp', 'op', 'ebitda', 'np', 'gm', 'om', 'em', 'nm', 'rg', 'eq', 'as', 'roe', 'roa', 'de', 'cr', 'pe', 'pb', 'ep', 'dy', 'cagr')
BANK_RV_COLUMNS = ('as', 'NL', 'DEP', 'E', 'NP', 'lg', 'roe', 'roa', 'nim', 'yiea', 'spr', 'cir', 'nis', 'cor', 'res', 'ldr', 'dsh',
                   'tdsh', 'iea', 'er', 'liq', 'pe', 'pb', 'dy', 'npl', 'HL', 'CL', 'hls', 'HD', 'CD', 'hds')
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


def _share_below(v, others):
    return sum(x < v for x in others) / len(others) * 100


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
        large = _too_large(h)
        return {**h, **dict.fromkeys(large), 'marks': {**(h.get('marks') or {}), **large}} if large else h
    same = (rec['base'] or {}).get('end') == end
    return {**h, **{k: v['value'] if same and status.counted(v) else None for k, v in rec['metrics'].items()},
            'marks': {**(h.get('marks') or {}), **{k: {'value': v['value'], 'status': v['status'] if v['marks'] else 'other_period', **({'refuted': v['refuted']} if v.get('refuted') else {}), **_of_sound_year(v)}
                                                   for k, v in rec['metrics'].items() if v['marks'] or not same}}, 'base': rec['base']}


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


def peer_at(group: dict[str, m.Issuer], kind, i, market, cbu=None, end=None, own=None) -> dict[str, dict]:
    """`end` is the last day of the twelve months of the page's issuer, `own` its ticker:
    its row is there even with no ROE or margin to compare, as its multiples stand on it.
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
        if t != own and ((h.get('roe') is None and h.get('nim') is None) if kind == 'bank' else (h.get('nm') is None and h.get('roe') is None)):
            continue
        mk = market.get(t) or {}
        if kind != 'bank' and i == co.grid['ytd']:
            if not co.twelve:
                continue
            h = _over_twelve(co, h, hist[i - 1] if i else {}, co.grid['keys'][i - 1] if i else None, end)
        h = _counted(co, h, i, end)
        priced = {k: v for k, v in (mk.get('marks') or {}).items() if k in MARKET or k == 'ep'}
        if end and (mk.get('unified') or {}).get('pe_end') not in (None, end):  # P/E of other twelve months, like ROE of them
            priced |= {k: {'value': mk[k], 'status': 'other_period'} for k in ('pe', 'ep') if mk.get(k) is not None}
            if (priced.get('ep') or {}).get('status') == status.OVER_100:  # «>100×» is a word for P/E alone
                priced['ep'] = {**priced['ep'], 'status': 'other_period'}
        for k in ('pe', 'pb', 'ep'):  # no figure for want of a report's line, not of a price (UTGA's P/B)
            if mk.get(k) is None and k not in priced and ((mk.get('metric_reasons') or {}).get(k) or {}).get('code') == 'MISSING_FINANCIALS':
                priced[k] = {'value': None, 'status': status.NO_DATA}
        if priced:
            h = {**h, 'marks': {**(h.get('marks') or {}), **priced}}
        out[t] = {**h, **((cbu or {}).get(t) or {}), 'y': i, **{k: None if k in priced else mk.get(k) for k in ('pe', 'pb', 'dy')}}
    return out


def judged_history(co: m.Issuer) -> list[dict]:
    """The history without the figures a mark keeps out of comparisons, and
    without the revenue growth of part of a year."""
    hist, i = m.history(co), co.grid['ytd']
    bad = m.bad_periods(co, m.dq_checks(co))
    if bad:  # a report that does not close: the whole period stays out
        hist = [dict.fromkeys(row) if j in bad else row for j, row in enumerate(hist)]
    if co.twelve:  # a percentage of a base too small to compare is no usual level either (UTHK 2024: ROE 374)
        hist = [{**row, **dict.fromkeys(_too_large(row))} for row in hist]
    marked = {k for k, v in ((co.twelve or {}).get('metrics') or {}).items() if v['marks']} | {PART_REVENUE}
    return hist if i < 0 else [*hist[:i], {k: None if k in marked else v for k, v in hist[i].items()}, *hist[i + 1:]]


def scores(co: m.Issuer, sel, at, pool, metrics) -> list[dict]:
    """Self and peer percentiles of each metric (ТЗ «Процентили для „Коэффициентов“»)."""
    hist, me, out = judged_history(co), at.get(co.ticker) or {}, []
    for k, direction in metrics:
        ys = [i for i in range(co.grid['n']) if i <= sel and hist[i].get(k) is not None]
        if not ys:
            continue
        last = ys[-1]
        lv = hist[last][k]
        prev = [hist[i][k] for i in ys if i != last and i != co.grid['ytd']]
        self_pct = None
        if len(prev) >= 2 and not (k in PART_YEAR and last == co.grid['ytd']):
            self_pct = (sum((v - lv) * direction < 0 for v in prev) + sum(v == lv for v in prev) / 2) / len(prev) * 100
        mv = me.get(k)
        pv = [at[x][k] for x in pool if x in at and at[x].get(k) is not None]
        below = _share_below(mv, pv) if mv is not None and len(pv) >= 2 else None
        peer = None if below is None else (below if direction > 0 else 100 - below)
        out.append({'k': k, 'self': self_pct, 'peer': peer, 'lv': lv, 'last': last})
    return out


# ------------------------------------------------------- «Коэффициенты»
def _self_rows(co: m.Issuer, sel, metrics):
    """The heat map's own-history half: values by year, usual level, trend."""
    drawn, hist, grid = m.history(co), judged_history(co), co.grid
    ys = [i for i in range(grid['n']) if any(v is not None and k not in AMOUNTS for k, v in drawn[i].items())]
    rows = {}
    for k, unit, direction in metrics:
        market = k in MARKET
        hv = [None if market else hist[i].get(k) for i in ys]
        part = k in PART_YEAR
        vals = [v for i, v in zip(ys, hv) if v is not None and not (part and i == grid['ytd'])]
        med = median(vals)
        span = ((max(vals) - min(vals)) or 1) if vals else 1
        last_i = next((i for i, v in zip(reversed(ys), reversed(hv)) if i <= sel and v is not None), None)
        last_v = hist[last_i][k] if last_i is not None else None
        prev = [hist[i][k] for i in ys if last_i is not None and i < last_i and i != grid['ytd']][-3:]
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
        rows[k] = {'hv': [None if market else drawn[i].get(k) for i in ys], 'med': med, 'heat': heat, 'trend': trend}
    return ys, rows


def _pool_rows(co, chosen, today, metrics):
    """The heat map's peer half: median of the group and the issuer's place in it.
    Both are (rows, pool): of the chosen period, and of the latest one, where
    today's multiples stand whatever period is chosen."""
    rows, good, bad = {}, [], []
    for k, _unit, direction in metrics:
        market = k in MARKET
        at, pool = today if market and co.twelve else chosen
        me = at.get(co.ticker) or {}
        mv = me.get(k)
        pv = [at[x][k] for x in pool if x in at and at[x].get(k) is not None]
        pp = None
        if mv is not None and len(pv) >= 2:
            gd = _share_below(mv, pv) if direction > 0 else 100 - _share_below(mv, pv)
            word = ('cheaper' if gd >= 50 else 'pricier') if market and k != 'dy' else ('better' if gd >= 50 else 'worse')
            n = gd if gd >= 50 else 100 - gd
            pp = {'gd': gd, 'word': word, 'n': n}
            if gd >= 70:
                good.append({'k': k, 'n': n, 'word': word})
            if gd <= 30:
                bad.append({'k': k, 'n': n, 'word': word})
        rows[k] = {'mv': mv, 'pmed': median(pv), 'pp': pp}
        if not pv and sum((at.get(x, {}).get('marks') or {}).get(k, {}).get('status') == 'other_period' for x in pool) >= 2:
            rows[k]['why'] = 'other_period'  # the group has the figure, of other twelve months (MCBA: 2025 beside 14 banks)
    good.sort(key=lambda x: -x['n'])
    bad.sort(key=lambda x: -x['n'])
    return rows, good[:4], bad[:4]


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
    hist = judged_history(co)
    ys = [i for i in range(co.grid['n']) if i <= sel and sum(hist[i].get(k) is not None for k, _ in ms) >= 6]
    vals = [[hist[i][k] * d if hist[i].get(k) is not None else None for k, d in ms] for i in ys]
    return _chord(ys, vals, ms, len(ys) - 1) or {'members': [], 'reason': 'years'}


# ------------------------------------------------------------- «Аналоги»
def _row(at, t, market):
    mk = market.get(t) or {}
    return {**at[t], 'ep': None if 'ep' in (at[t].get('marks') or {}) else mk.get('ep'), 'cagr': mk.get('cg5')}


def industry_peers(co, at, same, every, market):
    """Cards and medians of «Аналоги» for the sector group (when it has three
    companies) and for all industrial issuers; the rows themselves are `at`."""
    if co.ticker not in at:
        return None
    me = _row(at, co.ticker, market)
    out = {}
    for name, members in (('same', same), ('all', every)):
        if name == 'same' and len(same) < 3:
            continue
        pool = [me, *[_row(at, t, market) for t in members]]
        others = pool[1:]
        cards = {}
        for k in RV_CARDS:
            v = me.get(k)
            a = [r[k] for r in others if r.get(k) is not None]
            cards[k] = None if v is None else {'v': v, 'p': _share_below(v, a) if a else None, 'med': median(a)}
        out[name] = {'cards': cards, 'med': {k: median([r.get(k) for r in pool]) for k in RV_COLUMNS}}
    return out


def bank_peers(co, at):
    if co.ticker not in at:
        return None
    rows = [{**at[t], 'as': at[t].get('A')} for t in at]
    me = next(r for r, t in zip(rows, at) if t == co.ticker)
    others = [r for r, t in zip(rows, at) if t != co.ticker]
    cards = {}
    for k, direction in BANK_CARDS:
        v, a = me.get(k), [r[k] for r in others if r.get(k) is not None]
        if v is None or not a:
            cards[k] = None
            continue
        gd = _share_below(v, a) if direction > 0 else 100 - _share_below(v, a)
        cards[k] = {'v': v, 'gd': gd, 'med': median(a)}
    return {'cards': cards, 'med': {k: median([r.get(k) for r in rows]) for k in BANK_RV_COLUMNS}}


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
CBU_KINDS = ('structure', 'npl')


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
    """`group` holds every peer on the issuer's grid (the issuer itself with its full lines);
    `cbu` is `cbu_at` of the bank group."""
    bank = co.kind == 'bank'
    live = live_period(co)
    cbu = cbu or {}
    end = ((co.twelve or {}).get('base') or {}).get('end')

    def mk(year):
        return market if year == live else {}
    ratio_metrics = BMX if bank else MX
    score_metrics = BSM if bank else SM
    chord_metrics = tuple(x for x in score_metrics if x[0] != 'er')
    size_key = 'as' if bank else 'rev'
    years, sels = {}, {}

    def add(year):
        at = peer_at(group, co.kind, year, mk(year), (cbu.get(year) or {}).get('rows') if bank else None, end, co.ticker if co.twelve else None)
        every = [t for t in at if t != co.ticker]
        years[year] = {'at': at, 'all': every, 'same': [t for t in every if sectors.get(t) == sector]}
        if bank:
            c = cbu.get(year)
            years[year]['cbu'] = {'date': c['date'], 'src': c['src']} if c else None

    periods = [(sel, m.peer_year(co, sel)) for sel in m.avail_years(co)]
    for _, year in periods:
        if year not in years:
            add(year)
    for sel, year in periods:
        y = years[year]
        at = y['at']
        ys, self_rows = _self_rows(co, sel, ratio_metrics)
        pools = {}
        for name in ('same', 'all'):
            pool = y[name]
            rows, good, bad = _pool_rows(co, (at, pool), (years[live]['at'], years[live][name]), ratio_metrics)
            pools[name] = {'rows': rows, 'good': good, 'bad': bad,
                           'quad': [s for s in scores(co, sel, at, pool, score_metrics) if s['self'] is not None and s['peer'] is not None],
                           'chord': chord_peers(co, at, pool, chord_metrics, size_key)}
        entry = {'year': year, 'ys': ys, 'self': self_rows, 'pools': pools, 'chordYears': chord_years(co, sel, chord_metrics)}
        if bank:
            checked = m.bank_checked(co)
            ov = m.near_idx(co, sel, lambda j: checked[j]['bal'] and co.g('NP', j) is not None and m.bank_pl_ok(co, j))
            entry['overview'] = sorted([s for s in scores(co, ov, at, y['all'], score_metrics) if s['peer'] is not None],
                                       key=lambda s: -s['peer'])
            entry['peers'] = bank_peers(co, at)
        else:
            entry['peers'] = industry_peers(co, at, y['same'], y['all'], mk(year))
        sels[sel] = entry
    for year, y in years.items():
        y['at'] = {t: (_row(y['at'], t, mk(year)) if not bank else {**y['at'][t], 'as': y['at'][t].get('A')}) for t in y['at']}
    return {'kind': co.kind, 'years': years, 'sel': sels, 'live': live}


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
            out['marks'] = {k: {**v, 'value': money(k, v['value'], i - 1)} if k in MONEY and v.get('year') else v for k, v in row['marks'].items()}
        return out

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
    return {**view, 'years': years, 'sel': sels}
