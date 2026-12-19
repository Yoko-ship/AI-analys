"""How an issuer ranks among its peers, for every period of its page.

Peers are every industrial issuer (or every bank) of the catalogue peer pack,
placed on the issuer's own period grid. For each period the page can choose
this module returns the «Коэффициенты» heat map and percentiles, the
«к себе × к отрасли» matrix, the circular matrix with its match scores, the
«Аналоги» table and cards, and the bank overview's strengths — for both
comparison groups (the issuer's sector, and everyone), so switching the group
or the year on the page asks the server nothing.

Market multiples (P/E, P/B, dividend yield, E/P, five-year growth) come from
the terminal screener and are today's, whatever the period.
"""
from __future__ import annotations

import math
from typing import Any

from server.catalog import issuer_model as m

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
# Amounts that are not ratios: never part of a ratio heat map row.
AMOUNTS = frozenset({'A', 'NL', 'DEP', 'E', 'NP', 'as', 'rev', 'np', 'eq'})
MONEY = frozenset({'rev', 'np', 'eq', 'as', 'ebitda', 'A', 'NL', 'DEP', 'E', 'NP'})
FLOW_MONEY = frozenset({'rev', 'np', 'ebitda', 'NP'})
RV_COLUMNS = ('rev', 'ebitda', 'np', 'gm', 'om', 'em', 'nm', 'rg', 'eq', 'as', 'roe', 'roa', 'de', 'cr', 'pe', 'pb', 'ep', 'dy', 'cagr')
BANK_RV_COLUMNS = ('as', 'NL', 'DEP', 'E', 'NP', 'lg', 'roe', 'roa', 'nim', 'yiea', 'spr', 'cir', 'nis', 'cor', 'res', 'ldr', 'dsh',
                   'tdsh', 'iea', 'er', 'liq', 'pe', 'pb', 'dy')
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
def peer_at(group: dict[str, m.Issuer], kind, i, market) -> dict[str, dict]:
    """Every issuer of the kind whose indicators exist at period i, with today's multiples."""
    out = {}
    for t, co in group.items():
        if co.kind != kind:
            continue
        hist = m.history(co)
        if i < 0 or i >= len(hist):
            continue
        h = hist[i]
        if (h.get('roe') is None and h.get('nim') is None) if kind == 'bank' else (h.get('nm') is None and h.get('roe') is None):
            continue
        mk = market.get(t) or {}
        out[t] = {**h, 'y': i, 'pe': mk.get('pe'), 'pb': mk.get('pb'), 'dy': mk.get('dy')}
    return out


def scores(co: m.Issuer, sel, at, pool, metrics) -> list[dict]:
    """Self and peer percentiles of each metric (ТЗ «Процентили для „Коэффициентов“»)."""
    hist, me, out = m.history(co), at.get(co.ticker) or {}, []
    for k, direction in metrics:
        ys = [i for i in range(co.grid['n']) if i <= sel and hist[i].get(k) is not None]
        if not ys:
            continue
        last = ys[-1]
        lv = hist[last][k]
        prev = [hist[i][k] for i in ys if i != last and i != co.grid['ytd']]
        self_pct = None
        if len(prev) >= 2:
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
    hist, grid = m.history(co), co.grid
    ys = [i for i in range(grid['n']) if any(v is not None and k not in AMOUNTS for k, v in hist[i].items())]
    rows = {}
    for k, unit, direction in metrics:
        market = k in MARKET
        hv = [None if market else hist[i].get(k) for i in ys]
        vals = [v for v in hv if v is not None]
        med = median(vals)
        span = ((max(vals) - min(vals)) or 1) if vals else 1
        last_i = next((i for i, v in zip(reversed(ys), reversed(hv)) if i <= sel and v is not None), None)
        last_v = hist[last_i][k] if last_i is not None else None
        prev = [hist[i][k] for i in ys if last_i is not None and i < last_i and i != grid['ytd']][-3:]
        prev = [v for v in prev if v is not None]
        trend = None
        if not market and last_v is not None and prev:
            a = sum(prev) / len(prev)
            dlt, th = (last_v - a) * direction, abs(a) * .1 + (1 if unit == '%' else .05)
            trend = 'up' if dlt > th else 'dn' if dlt < -th else 'eq'
        heat = [None if v is None else max(-1.0, min(1.0, (v - med) / span * 2 * direction)) for v in hv]
        rows[k] = {'hv': hv, 'med': med, 'heat': heat, 'trend': trend}
    return ys, rows


def _pool_rows(co, at, pool, metrics):
    """The heat map's peer half: median of the group and the issuer's place in it."""
    me, rows, good, bad = at.get(co.ticker) or {}, {}, [], []
    for k, _unit, direction in metrics:
        market = k in MARKET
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
    hist = m.history(co)
    ys = [i for i in range(co.grid['n']) if i <= sel and sum(hist[i].get(k) is not None for k, _ in ms) >= 6]
    vals = [[hist[i][k] * d if hist[i].get(k) is not None else None for k, d in ms] for i in ys]
    return _chord(ys, vals, ms, len(ys) - 1) or {'members': [], 'reason': 'years'}


# ------------------------------------------------------------- «Аналоги»
def _row(at, t, market):
    mk = market.get(t) or {}
    return {**at[t], 'ep': mk.get('ep'), 'cagr': mk.get('cg5')}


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
def registry(group_own_grids: dict[str, m.Issuer], meta: dict[str, dict]) -> list[dict]:
    """Every issuer's statement checks (on its own grid) beside the site auditor's verdict."""
    out = []
    for t, co in group_own_grids.items():
        checks = m.dq_checks(co)
        top = next((c for c in checks if c['lvl'] == 'block'), None) or next((c for c in checks if c['lvl'] == 'warn'), None)
        info = meta.get(t) or {}
        out.append({'t': t, 'bank': co.kind == 'bank', 'audit': info.get('audit'),
                    'block': sum(c['lvl'] == 'block' for c in checks), 'warn': sum(c['lvl'] == 'warn' for c in checks),
                    'top': {**top, 'keys': co.grid['keys']} if top else None})
    return out


# ------------------------------------------------------------- payload
def compare_view(co: m.Issuer, sector, group: dict[str, m.Issuer], sectors: dict[str, str], market) -> dict[str, Any]:
    """`group` holds every peer on the issuer's grid (the issuer itself with its full lines)."""
    bank = co.kind == 'bank'
    ratio_metrics = BMX if bank else MX
    score_metrics = BSM if bank else SM
    chord_metrics = tuple(x for x in score_metrics if x[0] != 'er')
    size_key = 'as' if bank else 'rev'
    years, sels = {}, {}
    for sel in m.avail_years(co):
        year = m.peer_year(co, sel)
        if year not in years:
            at = peer_at(group, co.kind, year, market)
            every = [t for t in at if t != co.ticker]
            same = [t for t in every if sectors.get(t) == sector]
            years[year] = {'at': at, 'all': every, 'same': same}
        y = years[year]
        at = y['at']
        ys, self_rows = _self_rows(co, sel, ratio_metrics)
        pools = {}
        for name in ('same', 'all'):
            pool = y[name]
            rows, good, bad = _pool_rows(co, at, pool, ratio_metrics)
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
            entry['peers'] = industry_peers(co, at, y['same'], y['all'], market)
        sels[sel] = entry
    for y in years.values():
        y['at'] = {t: (_row(y['at'], t, market) if not bank else {**y['at'][t], 'as': y['at'][t].get('A')}) for t in y['at']}
    return {'kind': co.kind, 'years': years, 'sel': sels}


def convert_compare(view: dict[str, Any], rates: list[dict | None]) -> dict[str, Any]:
    """Peer amounts in dollars at the period's rates; ratios and percentiles untouched."""
    def conv(row, i):
        r = rates[i] or {}
        return {k: (None if v is None or r.get('flow' if k in FLOW_MONEY else 'stock') is None
                    else v / r['flow' if k in FLOW_MONEY else 'stock']) if k in MONEY else v for k, v in row.items()}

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
