"""The auditor's checks of the unified calculation (ТЗ «единый расчёт», §6).

A right report does not make a right ratio. Every indicator is calculated once
(`unified`) and the pages only show it; these checks read what each page
publishes and work back from the figure to the profit it was made of, with
arithmetic of their own.

Pure: plain dicts in, plain dicts out.

`surfaces` is {page: {ticker: {metric: {'value', 'end'}}}} — what «Рынок»
(market), «Каталог» (catalog) and the screener show for one issuer; `end` is the
last day of the period the page says the figure is over.
"""
from __future__ import annotations

from typing import Any

SAME = 1e-3             # one figure on every page: the same to a thousandth
IDENTITY = 0.01         # P/B ÷ P/E against ROE
PAGES = ('market', 'catalog', 'screener')
METRICS = ('pe', 'pb', 'ps', 'roe', 'roa')
MONTHS = {1: 3, 2: 6, 3: 9}


def _near(a, b, tolerance=SAME) -> bool:
    return a is not None and b is not None and abs(a - b) <= tolerance * max(abs(a), abs(b), 1e-12)


def same_everywhere(surfaces: dict[str, dict], ticker: str) -> list[dict[str, Any]]:
    """CALC-01: metrics that differ between pages, with what each one shows. A
    page that does not carry the metric says nothing; one that carries it empty
    beside a figure elsewhere disagrees."""
    out = []
    for metric in METRICS:
        shown = {page: surfaces[page][ticker][metric].get('value') for page in PAGES
                 if metric in (surfaces.get(page) or {}).get(ticker, {})}
        values = list(shown.values())
        if len(values) < 2 or all(v is None for v in values):
            continue
        if any(v is None for v in values) or not all(_near(values[0], v) for v in values[1:]):
            out.append({'metric': metric, 'shown': shown})
    return out


def profits(fin: dict | None, field: str = 'net_income') -> dict[str, float]:
    """The flows a figure could have been made of: the twelve months to the
    latest report, the last full year, and the unfinished period multiplied up
    to a year, which nothing may use. `fin` is the settled statement row."""
    if not fin or fin.get(field) is None:
        return {}
    now, quarter = float(fin[field]), int(fin.get('quarter') or 0)
    if quarter not in MONTHS:
        return {'year': now}
    out = {'scaled': now * 12 / MONTHS[quarter]}
    year, before = (fin.get('annual') or {}).get(field), (fin.get('prior') or {}).get(field)
    if year is not None:
        out['year'] = float(year)
        if before is not None:
            out['twelve'] = float(year) + now - float(before)
    return out


def _made_of(metric: str, shown: dict, record: dict, fin: dict | None, cap: float | None) -> str | None:
    """Which of `profits` the published figure stands on, or None when it
    cannot be told (two of them alike, a loss, no price)."""
    value = shown.get('value')
    if not value:
        return None
    if metric == 'pe':
        implied = cap / value if cap else None
    elif metric == 'ps':
        implied = cap / value if cap else None
    else:
        base = (record.get('average') or {}).get('E')
        implied = value / 100 * base * 1e6 if base else None
    if implied is None:
        return None
    found = [name for name, amount in profits(fin, 'revenue' if metric == 'ps' else 'net_income').items() if _near(implied, amount)]
    # Alike to a thousandth: nothing to tell apart, and nothing wrong either.
    return found[0] if len(found) == 1 else 'twelve' if 'twelve' in found else None


def basis(surfaces: dict[str, dict], ticker: str, record: dict, fin: dict | None, cap: float | None) -> list[dict[str, Any]]:
    """CALC-02 and CALC-03: published figures that stand on an older period than
    the latest report allows, or on an unfinished period multiplied up."""
    base, able = record.get('base') or {}, 'twelve' in profits(fin)
    out = []
    for page in PAGES:
        row = (surfaces.get(page) or {}).get(ticker) or {}
        for metric in ('pe', 'ps', 'roe'):
            shown = row.get(metric) or {}
            if shown.get('value') is None:
                continue
            stands_on = _made_of(metric, shown, record, fin, cap)
            if stands_on == 'scaled':
                out.append({'rule': 'CALC-03', 'page': page, 'metric': metric, 'value': shown['value'], 'end': shown.get('end')})
            elif able and base.get('kind') == 'ttm' and (stands_on == 'year' or (shown.get('end') and shown['end'] < base['end'])):
                out.append({'rule': 'CALC-02', 'page': page, 'metric': metric, 'value': shown['value'], 'end': shown.get('end'), 'latest': base['end']})
    return out


def identity(pe, pb, roe, average, last) -> dict[str, float] | None:
    """MUL-06: P/B ÷ P/E = ROE × average equity ÷ last equity. None when it
    closes or does not apply (a loss, negative equity, no fresh price: the
    figures are then not there)."""
    if not all(isinstance(x, (int, float)) and x > 0 for x in (pe, pb, roe, average, last)):
        return None
    ratio, expected = pb / pe * 100, roe * average / last
    return None if _near(ratio, expected, IDENTITY) else {'ratio': ratio, 'expected': expected, 'gap_pct': abs(ratio - expected) / expected * 100}


def one_off(record: dict) -> dict[str, Any] | None:
    """CALC-04: reserves and other income both above 5% of loans."""
    if not record.get('one_off'):
        return None
    flows, loans, taken = record.get('flows') or {}, (record.get('average') or {}).get('GL'), record.get('deduction')
    amount = (taken or {}).get('amount') or 0
    reserves, other = (flows.get(k) + amount if flows.get(k) is not None else None for k in ('PR', 'OTH'))
    return {'end': record['end'], 'reserves': reserves, 'other_income': other, 'loans': loans,
            'deducted': amount or None, 'source': (taken or {}).get('source')}


def incomparable(record: dict) -> list[dict[str, Any]]:
    """CALC-05: indicators above 300% either way."""
    return [{'metric': k, 'value': m.get('computed')} for k, m in (record.get('metrics') or {}).items() if m.get('status') == 'incomparable']


def every(surfaces: dict[str, dict], ticker: str, record: dict, fin: dict | None, cap: float | None) -> dict[str, list[dict]]:
    """{rule: what it found} for one issuer; an empty list is a check that passed."""
    stands = basis(surfaces, ticker, record, fin, cap)
    market = (surfaces.get('market') or {}).get(ticker) or {}
    value = {k: (market.get(k) or {}).get('value') for k in ('pe', 'pb', 'roe')}
    broken = identity(value['pe'], value['pb'], value['roe'], (record.get('average') or {}).get('E'), record.get('equity'))
    unusual = one_off(record)
    return {'CALC-01': same_everywhere(surfaces, ticker), 'CALC-02': [x for x in stands if x['rule'] == 'CALC-02'],
            'CALC-03': [x for x in stands if x['rule'] == 'CALC-03'], 'CALC-04': [unusual] if unusual else [],
            'CALC-05': incomparable(record),
            # Of the latest report there is: a year the figures fall back to is not «old» while newer months are filed.
            'CALC-06': [{'end': record['end']}] if record.get('old_balance') else [],
            'MUL-06': [{**value, **broken}] if broken else []}
