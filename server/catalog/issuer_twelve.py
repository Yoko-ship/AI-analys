"""An issuer's twelve months and quarter-end balances, read off its statement
columns, and the record of indicators every page shows (`unified.metrics`).

`read` is what the statements hold; `record` decides the period with the
market's own row (`unified.periods`), so a page and «Рынок» cannot differ.
Amounts are millions of sum, as in `issuer_model`.
"""
from __future__ import annotations

from datetime import date
from typing import Any

import fundamentals
from server.catalog import coefficients, issuer_forms, issuer_model as m
from server.catalog.table_rows import _usable, _values, lines_of
from unified import metrics, periods, status

FLOWS = {'industry': {'rev': 'F2010', 'gp': 'F2030', 'op': 'F2100', 'int': 'F2180', 'np': 'F2270'},
         'bank': {k: k for k in ('II', 'IL', 'IE', 'PR', 'NI', 'NE', 'OTH', 'OPX', 'NP')}}
# The market's row holds these flows; it decides them where it has them.
MARKET = {'industry': {'rev': 'revenue', 'gp': 'gross_profit', 'op': 'operating_income', 'np': 'net_income'},
          'bank': {'II': 'revenue', 'NP': 'net_income'}}
# Which filed lines an indicator is struck on, to say why it is missing.
READS = {'industry': {'gm': ('F2010', 'F2030'), 'om': ('F2010', 'F2100'), 'nm': ('F2010', 'F2270'), 'roe': ('F2270',),
                      'roa': ('F2270',), 'ic': ('F2100', 'F2180'), 'at': ('F2010',)},
         'bank': {'nim': ('II', 'IE'), 'yiea': ('II',), 'yl': ('IL',), 'cof': ('IE',), 'spr': ('IL', 'IE'), 'cor': ('PR',),
                  'cir': ('II', 'IE', 'NI', 'NE', 'OPX'), 'nis': ('II', 'IE', 'NI', 'NE'), 'roe': ('NP',), 'roa': ('NP',)}}
_READ = {kind: {code for codes in reads.values() for code in codes} for kind, reads in READS.items()}
ON_BALANCE = frozenset({'roe', 'roa', 'at', 'nim', 'yiea', 'yl', 'cof', 'spr', 'cor'})
# «Прочие беспроцентные доходы»: read for the one-off rule alone, not a line of the page.
OTHER_INCOME = 'BANK_PL:4д'
THOUSAND = m.THOUSAND_TO_BASE
# Every quarter end a page may still open is judged, not only those of the twelve months.
HISTORY_FROM = 2015
# The statement layer's verdict on the line «Итого активов»: the two sides disagree
# (financial_columns.observations.check). An unfilled or uncovered form has other reasons.
TOTAL_ASSETS = frozenset({'F1:400', 'BANK_BS:14'})
AMORTISATION = 'F1:021'
# Two filings give different values: neither is shown to be wrong, so the balance is unread, not refuted.
UNSETTLED_BALANCE = m.UNSETTLED
# Growth from a base a hundred times smaller compares nothing (as analysis.TIMES_THRESHOLD in «Сравнение компаний»).
GROWTH_TIMES = 100
# What a page may strike on the amount a refused line files, marked and apart from the figures (`_as_filed`).
AS_FILED = {'nm': ('rev', 'np'), 'roe': ('np',), 'roa': ('np',)}
REFUTED_BALANCE = frozenset({'SOURCE_BALANCE_MISMATCH', 'SOURCE_INSURANCE_BALANCE_MISMATCH', 'SOURCE_PASSIVE_TOTAL_MISMATCH'})


def read(ticker: str, own: str, full: dict, load) -> dict[str, Any] | None:
    """{'end', 'annual': whether it is a year, 'flows': {line: twelve months},
    'points': {line: {quarter end: balance}}, 'refuted': [lines],
    'wear': {quarter end: accumulated depreciation} of an enterprise,
    'held': {year: [lines a check took off it]},
    'refused': [quarter ends whose balance does not add up],
    'unsettled': [year ends whose filings give different balances],
    'lines': what `coefficients` are struck on beside the page's lines}; `load` reads
    the issuer's quarter-end columns."""
    kind = issuer_forms.drawn_kind(own)
    columns = full.get('columns') or []
    grid = m.build_grid(c['key'] for c in columns)
    if not grid['n']:
        return None
    table = load(ticker, view='full', freq='quarter', form='NSBU', scope='separate', include_sources=False,
                 include_ratios=False, from_year=HISTORY_FROM)
    quarters, blocked = _quarters(ticker, own, kind, table)
    lines = coefficients.read(own, full, table)
    unsettled, held = sorted(_blocked_ends(own, full, UNSETTLED_BALANCE)), held_lines(own, full)
    if grid['ytd'] < 0:
        end = f"{grid['keys'][-1]}-12-31"
        return {'end': end, 'annual': True, 'flows': {}, 'points': {}, 'refuted': [], 'held': held, 'refused': _refused_quarters(quarters, blocked), 'unsettled': unsettled, 'lines': lines}
    end, ttm = grid['ytdDate'], f"ttm:{grid['ytdDate']}"
    drawn = issuer_forms.as_drawn(own, {r['id']: r for r in lines_of(full)})
    flows, refuted = {}, []
    for line, row in drawn.items():
        code = 'OTH' if line == OTHER_INCOME else m.line_code(kind, line)
        if code in FLOWS[kind].values():
            cell = (row.get('cells') or {}).get(ttm)
            value = _usable(cell)
            if value is not None:
                flows[code] = value * THOUSAND
            elif (cell or {}).get('quality') == 'blocked':
                refuted.append(code)
    mixed = _not_last_years_months(kind, drawn, ttm)
    if mixed:
        flows = {}  # year + this year's − something else: not twelve months
    since = f'{int(end[:4]) - 1}-01-01'
    points = {code: {day: v for day, v in line.items() if day >= since} for code, line in _points(quarters).items()}
    return {'end': end, 'annual': False, 'flows': flows, 'refuted': refuted, 'held': held, 'points': {code: line for code, line in points.items() if line},
            'wear': {day: v for day, v in _wear(quarters).items() if day >= since},
            'refused': _refused_quarters(quarters, blocked), 'unsettled': unsettled, 'lines': lines, **({'mixed_months': True} if mixed else {})}


def held_lines(own: str, table: dict) -> dict[str, list[str]]:
    """{year: [lines]} of the income statement a check took off: they were filed,
    so what lacks them has an error in the report, not a gap (UZMK 2025)."""
    kind, out = issuer_forms.drawn_kind(own), {}
    for line, row in issuer_forms.as_drawn(own, {r.get('id'): r for r in lines_of(table)}).items():
        code = m.line_code(kind, line)
        for key, cell in (row.get('cells') or {}).items() if code in _READ[kind] else ():
            if len(key) == 4 and (cell or {}).get('quality') == 'blocked':
                out.setdefault(key, []).append(code)
    return out


def _not_last_years_months(kind: str, drawn: dict, ttm: str) -> bool:
    """Whether what the twelve months take off cannot be last year's same period:
    the whole of last year printed in that column (`periods.comparative_refuted`),
    or more income than that year had (OHDN, 9 months of 2025: 209 bn of 112)."""
    latest = ttm.removeprefix('ttm:')
    year = str(int(latest[:4]) - 1)
    found: dict[str, dict] = {'earlier': {}, 'year': {}, 'taken': {}}
    for line, row in drawn.items():
        name = {'rev': 'revenue', 'II': 'revenue', 'np': 'net_income', 'NP': 'net_income'}.get(
            next((k for k, code in FLOWS[kind].items() if code == m.line_code(kind, line)), None)) if line != OTHER_INCOME else None
        for part in ((row.get('cells') or {}).get(ttm) or {}).get('components') or () if name else ():
            if part.get('period_end') == f'{year}-12-31':
                found['year'][name] = part.get('value')
            elif part.get('period_end') == year + latest[4:]:
                found['taken'][name] = part.get('value')
                if part.get('role') == 'COMPARATIVE':
                    found['earlier'][name] = part.get('value')
    return periods.comparative_refuted(found['earlier'], None, found['year']) is not None or not periods.reconciles(found['taken'], found['year'])


def _blocked_ends(own: str, table: dict, reasons: frozenset | None, lines=TOTAL_ASSETS) -> set[str]:
    """The days whose total assets (or other `lines`) the statement layer withholds for one of
    `reasons` (None: for any), on whichever line the issuer's own form (an insurer's too) keeps them."""
    drawn = issuer_forms.as_drawn(own, {r.get('id'): r for r in lines_of(table)})
    keys = {str(key).removeprefix('asof:') for line in lines for key, cell in ((drawn.get(line) or {}).get('cells') or {}).items()
            if (cell or {}).get('quality') == 'blocked' and (reasons is None or cell.get('reason') in reasons)}
    return {f'{key}-12-31' if len(key) == 4 else key for key in keys}


def _quarters(ticker: str, own: str, kind: str, table: dict) -> tuple[m.Issuer, set[str]]:
    """The issuer on a grid of its quarter ends, and the ends whose filed
    balance the statement layer has already refuted."""
    values, slots = _values(table)
    values = issuer_forms.as_drawn(own, values)
    keys = [s.removeprefix('asof:') for s in slots]
    grid = {'keys': keys, 'ytd': -1, 'months': 12, 'ytdDate': None, 'n': len(keys), 'index': {f'asof:{k}': i for i, k in enumerate(keys)}}
    blocked, unread = _blocked_ends(own, table, REFUTED_BALANCE), _blocked_ends(own, table, None, (AMORTISATION,))
    return m.Issuer(ticker, kind, grid, m.series(kind, grid, keys, {line: [v.get(s) for s in slots] for line, v in values.items()}),
                    reasons={m.line_code(kind, AMORTISATION): ['blocked' if k in unread else None for k in keys]} if unread else None), blocked


def _refused_quarters(co: m.Issuer, blocked=frozenset()) -> list[str]:
    """Quarter ends whose two sides disagree. A total the statement layer has
    refuted reads as a gap here, so those days come as `blocked`; a gap for any
    other reason says nothing against the balance (UVGT 2026Q2: the split of
    the assets is off, the totals add up)."""
    out = set(blocked)
    for i, key in enumerate(co.grid['keys']):
        a, liab, e = (co.g(code, i) for code in (('A', 'L', 'E') if co.kind == 'bank' else ('F1400', 'F1770', 'F1480')))
        if None not in (a, liab, e) and abs(a - liab - e) > max(abs(a), abs(liab + e)) * m.BALANCE_ERROR_PCT / 100:
            out.add(key)
    return sorted(out)


def _points(co: m.Issuer) -> dict[str, dict[str, float]]:
    """Balance lines at the quarter ends whose balance adds up (ТЗ §3: only
    those may enter an average)."""
    keys, out = co.grid['keys'], {}
    for i, key in enumerate(keys):
        if co.kind == 'bank':
            c = m.bank_checked(co)[i]
            gross = c['GL'] if c['GL'] is not None else c['NL'] + c['RES'] if c['NL'] is not None and c['RES'] is not None else None
            row = {**{k: c[k] for k in ('A', 'L', 'E', 'NL', 'IEA')}, 'GL': gross}
        else:
            row = {} if m.bad_bal(co, i) else {'A': co.g('F1400', i), 'E': co.g('F1480', i)}
        for code, value in row.items():
            if value is not None:
                out.setdefault(code, {})[key] = value
    return out


def _wear(co: m.Issuer) -> dict[str, float]:
    """An enterprise's accumulated depreciation at the quarter ends whose balance
    adds up. A report without the amortisation line has none; one whose line a
    check refused has an amount nobody knows, so that day gives no figure."""
    if co.kind == 'bank':
        return {}
    found = {key: m.worn(co, i) for i, key in enumerate(co.grid['keys']) if not m.bad_bal(co, i) and not co.refusal('F1021', i)}
    return {key: v for key, v in found.items() if v is not None}


def _ebitda(flow: dict, wear: dict, end: str) -> dict | None:
    """EBITDA (оценка) of the twelve months: operating profit and the growth of
    accumulated depreciation since the same day a year earlier, as
    `issuer_model.industry_history` strikes it for a year. Less depreciation
    than a year ago means write-offs, and the year's own is not to be known."""
    op, rev, now, before = flow.get('op'), flow.get('rev'), wear.get(end), wear.get(f'{int(end[:4]) - 1}{end[4:]}')
    if op is None or now is None or before is None or now < before:
        return None
    value = op + now - before
    return {'value': value, 'margin': value / rev * 100 if rev is not None and rev > 0 else None}


def _base(raw, fin, methods) -> dict | None:
    """The period of the issuer's profit. The market's row decides; its
    statement columns stand in only where the row has no earlier period at all."""
    statement = {'kind': 'ttm', 'year': int(raw['end'][:4]), 'end': raw['end']}
    has = 'F2270' in raw['flows'] or 'NP' in raw['flows']
    if raw['annual']:
        return {'kind': 'year', 'year': int(raw['end'][:4]), 'end': raw['end']}
    if not fin or periods.row_end(fin).isoformat() != raw['end']:
        return statement if has else None
    base = periods.base_of(fin, methods.get('net_income'))
    if (base is None or base['kind'] == 'last_year') and has and not fin.get('prior_refused'):
        return statement
    return base


def _profit(kind: str, row: dict | None) -> float | None:
    return (row or {}).get('NP' if kind == 'bank' else 'np')


def _last_year_held(base: dict | None, kind: str, years: dict[int, dict], latest: int) -> dict | None:
    """The full year that stands for the twelve months is the last one there is
    (ТЗ §3, 3), though the market's row may know only one before it (PLST: 2024
    in the row, the annual of 2025 in the statements)."""
    if base is not None and base['kind'] != 'last_year':
        return base
    held = max((y for y, row in years.items() if y < latest and _profit(kind, row) is not None), default=None)
    if held is None or (base and base['year'] >= held):
        return base
    return {'kind': 'last_year', 'year': held, 'end': f'{held}-12-31'}


def _with_margin(kind: str, row: dict, base: dict | None, fin: dict | None, off: set) -> dict:
    """The year's row, with a net margin of the market's own year where the
    statement columns hold neither line of it: P/E and P/S stand on that very
    profit and revenue (UPOS 2025, UTGA 2023)."""
    if kind == 'bank' or not base or row.get('np') is not None or row.get('rev') is not None or off & set(READS[kind]['nm']):
        return row
    held = next((r for r in (fin, (fin or {}).get('annual')) if r and not int(r.get('quarter') or 0) and r.get('year') == base['year']), None) or {}
    profit, revenue = held.get('net_income'), held.get('revenue')
    return {**row, 'nm': profit / revenue * 100} if profit is not None and revenue and revenue > 0 else row


def _off(raw: dict, *periods_: str) -> set[str]:
    """The income statement's lines a check took off any of the periods."""
    return {line for period in periods_ for line in (raw.get('held') or {}).get(period) or ()}


def with_held(raw: dict | None, co: m.Issuer) -> dict | None:
    """`raw` with every line the page hides, of the latest report too."""
    if raw is None:
        return None
    held = {day: set(lines) for day, lines in (raw.get('held') or {}).items()}
    for code, at in m.held_lines(co).items():
        if code in _READ['bank'] if co.kind == 'bank' else code.startswith('F2'):
            for i in at:
                held.setdefault(co.grid['keys'][i].removeprefix('asof:'), set()).add(code)
    return {**raw, 'held': {day: sorted(lines) for day, lines in held.items()}}


def _row_equity(fin: dict | None, latest: date) -> float | None:
    """The equity of the market's own row where its balance adds up. It answers
    only whether equity is below zero: a balance refused by the statement
    columns stays refused."""
    filed = (fin or {}).get('balance') or {}
    assets, funding = filed.get('assets_end'), filed.get('funding_end')
    if not fin or periods.row_end(fin) != latest or not assets or funding is None or abs(assets - funding) / abs(assets) * 100 > m.BALANCE_ERROR_PCT:
        return None
    return filed.get('equity_end')


def _refused_ends(years: dict[int, dict], end: str, refused: bool, quarters=(), unsettled=()) -> list[str]:
    """The days whose balance the site does not trust, over the whole history:
    a figure struck on one is withheld on every page (`server.metrics.refused`).
    A year the catalogue draws is judged by its own column, the latest balance
    by the record, every other day by the quarter's columns. An `unsettled`
    year has no figure in the catalogue, but nothing says its balance is wrong."""
    drawn = {f'{y}-12-31': row.get('eq', row.get('E')) is None for y, row in years.items() if any(v is not None for v in row.values())}
    found = {day for day in quarters if day not in drawn} | {day for day, bad in drawn.items() if bad and day not in unsettled}
    return sorted((found - {end}) | ({end} if refused else set()))


def growth(kind: str, raw: dict, fin: dict | None) -> dict | None:
    """Revenue of an unfinished year against the same months of the year before:
    {'value': % | None, 'end', 'base_end', 'reason': why there is none}. Only
    these two periods matter, whatever became of the last full year (AGMKP).

    `fin` is the settled row of the market, whose lines are the checked ones.
    The reasons: 'line', this year's revenue is refused or absent;
    'prior_refused', last year's contradicts its own year (`periods.settle`);
    'no_prior', 'zero', 'negative', 'tiny', what is wrong with it otherwise."""
    if kind == 'bank' or raw['annual']:
        return None
    end = date.fromisoformat(raw['end'])
    base_end = periods.months_later(end, -12)
    out = {'value': None, 'end': raw['end'], 'base_end': base_end.isoformat(), 'reason': None}
    if not fin or periods.row_end(fin) != end:
        return {**out, 'reason': 'no_prior'}
    now, prior = fin.get('revenue'), fin.get('prior') or {}
    if now is None or FLOWS[kind]['rev'] in _off(raw, raw['end']):
        return {**out, 'reason': 'line'}
    before = prior.get('revenue') if periods.row_end(prior) == base_end else None
    if before is None:
        return {**out, 'reason': 'prior_refused' if fin.get('prior_refused') else 'no_prior'}
    if before <= 0:
        return {**out, 'reason': 'negative' if before else 'zero'}
    if abs(now) / before >= GROWTH_TIMES:
        return {**out, 'reason': 'tiny'}
    return {**out, 'value': (now / before - 1) * 100}


def profit_months(kind: str, raw: dict, fin: dict | None) -> dict | None:
    """Net profit since January beside the same months of last year, millions:
    {'now', 'before', 'reason': why they cannot be compared}, by the rules of `growth`."""
    if raw['annual']:
        return None
    end, prior = date.fromisoformat(raw['end']), (fin or {}).get('prior') or {}
    if not fin or periods.row_end(fin) != end:
        return {'reason': 'no_prior'}
    now, before = fin.get('net_income'), prior.get('net_income') if periods.row_end(prior) == periods.months_later(end, -12) else None
    if now is None or FLOWS[kind]['NP' if kind == 'bank' else 'np'] in _off(raw, raw['end']):
        return {'reason': 'line'}
    if before is None or fin.get('prior_refused'):
        return {'reason': 'prior_refused' if fin.get('prior_refused') else 'no_prior'}
    return {'now': now * THOUSAND, 'before': before * THOUSAND, 'reason': None}


def filed_amounts(co: m.Issuer) -> dict[str, dict[str, dict]]:
    """{line: {period as `held` names it: {'v': millions | None, 'reason'}}} of
    the refused lines (`Issuer.filed`)."""
    return {code: {key.removeprefix('asof:'): cell for key, cell in zip(co.grid['keys'], row) if cell} for code, row in co.filed.items()}


def _twelve_as_filed(name: str, raw: dict, fin: dict | None, filed: dict) -> tuple[float, list[dict], list[float]] | None:
    """(millions, [what was refused in it], those three parts) of a flow over the twelve months:
    the year, this year's months and less last year's, a refused part at the amount
    its report files. None where a part is not known, or where last year's
    months are not that period (`periods.settle`, `_not_last_years_months`)."""
    latest = date.fromisoformat(raw['end'])
    if not fin or raw.get('mixed_months') or fin.get('prior_refused') or periods.row_end(fin) != latest:
        return None
    before, year = fin.get('prior') or {}, str(latest.year - 1)
    if periods.row_end(before) != periods.months_later(latest, -12):
        return None
    annual, line, field, why = fin.get('annual') or {}, FLOWS['industry'][name], MARKET['industry'][name], []

    def part(key, end, row):
        if line not in _off(raw, key):
            return None if row.get(field) is None else row[field] * THOUSAND
        cell = (filed.get(line) or {}).get(key) or {}
        why.append({'line': line, 'period': end, 'reason': cell.get('reason')})
        return cell.get('v')
    parts = [part(year, f'{year}-12-31', annual if annual.get('year') == int(year) else {}), part(raw['end'], raw['end'], fin), before.get(field)]
    if None in parts:
        return None
    parts[2] *= THOUSAND
    return parts[0] + parts[1] - parts[2], why, parts


def _year_average(year: dict, before: dict, alone: bool = False) -> dict[str, float]:
    """Equity and assets of a full year against the one before it; the year's own
    closing balance only where it may stand `alone`."""
    found = {code: (year.get(own, year.get(code)), before.get(own, before.get(code))) for code, own in (('E', 'eq'), ('A', 'as'))}
    return {code: m._avg(*pair) for code, pair in found.items() if pair[0] is not None and (alone or pair[1] is not None)}


def _as_filed(raw: dict, fin: dict | None, out: dict, filed: dict | None, years: dict[int, dict], below) -> dict | None:
    """{'flows': {flow: {'value', 'why', 'parts' of twelve months}}, 'metrics': {code: {'value', 'marks', 'why'}},
    'used': the flows and average balances the metrics were struck on}:
    an enterprise's figures left blank only because a check refused a line of
    its income statement, struck on the amount the report files. Every other
    rule for showing a figure holds. For the company page and «Рынок» (its file
    too), which print them marked: `metrics` and `flows` of the record stay
    blank, and nothing that ranks, averages, compares or audits reads these."""
    base, wanted = out['base'], [k for k in AS_FILED if out['metrics'][k]['status'] == status.REPORT_ERROR and out['metrics'][k].get('refuted') == 'line']
    if not base or not filed or not wanted:
        return None
    if base['kind'] == 'ttm':
        flows, average = dict(out['flows']), out['average']
    else:
        flows, before = dict(years.get(base['year']) or {}), years.get(base['year'] - 1) or {}
        average = _year_average(flows, before, alone=True)
    found = {}
    for name in {name for k in wanted for name in AS_FILED[k]} & set(out['refused_flows']):
        if base['kind'] == 'ttm':
            got = _twelve_as_filed(name, raw, fin, filed)
        else:
            line, key = FLOWS['industry'][name], str(base['year'])
            cell = (filed.get(line) or {}).get(key) or {}
            got = None if cell.get('v') is None else (cell['v'], [{'line': line, 'period': base['end'], 'reason': cell['reason']}], None)
        flows[name] = got[0] if got else None
        if got:
            found[name] = {'value': got[0], 'why': got[1], **({'parts': got[2]} if got[2] else {})}
    if not found:
        return None
    struck, shown = metrics.company(flows, average), {}
    for k in wanted:
        why = [w for name in AS_FILED[k] if name in found for w in found[name]['why']]
        judged = status.judge(k, struck[k], old=out['old'], negative_equity=k == 'roe' and below)
        if why and judged['value'] is not None:
            shown[k] = {'value': judged['value'], 'marks': judged['marks'], 'why': why}
    used = {**{k: flows.get(k) for k in ('np', 'rev')}, **{k: average.get(k) for k in ('E', 'A')}}
    return {'flows': found, 'metrics': shown, 'used': {k: v for k, v in used.items() if v is not None}}


def drawn(rec: dict) -> dict[str, dict]:
    """The record's indicators as the catalogue draws them. One left blank because
    a line was refused stands on the amount the report files, under its mark: the
    figure «Рынок» prints beside «≠», and before an earlier year's, as there.
    `metrics` itself stays blank for whatever ranks, averages or audits."""
    filed = (rec.get('as_filed') or {}).get('metrics') or {}
    return {**rec['metrics'], **{k: status.filed_mark(f) for k, f in filed.items() if k in rec['metrics']}}


def record(kind: str, raw: dict | None, fin: dict | None, years: dict[int, dict], today: date, deduction: dict | None = None, filed: dict | None = None) -> dict | None:
    """The issuer's indicators over its twelve months.

    `fin` is the market's row (thousands, settled here), `years` the
    indicators of each full year already on the page: a year that stands for
    the twelve months is that very column. `filed` (`filed_amounts`) is read
    for `as_filed` alone."""
    if raw is None:
        return None
    fin = periods.settle(fin)
    flows12 = fundamentals.twelve_month_flows(fin, tuple(MARKET[kind].values()))
    base = _last_year_held(_base(raw, fin, flows12['methods']), kind, years, int(raw['end'][:4]))
    if base and base['kind'] == 'last_year' and years and base['year'] < min(years):
        base = None  # the row's only full year is older than the history the site holds (UZMT: 2019)
    latest = date.fromisoformat(raw['end'])
    old, old_balance = periods.old(base, latest, today), periods.is_old(latest, today)
    out = {'kind': kind, 'end': raw['end'], 'base': base, 'old': old, 'old_balance': old_balance, 'flows': {}, 'average': {}, 'metrics': {}, 'growth': growth(kind, raw, fin)}
    codes = metrics.METRICS[kind]
    equity = (raw['points'].get('E') or {}).get(raw['end'])
    own = equity if equity is not None else _row_equity(fin, latest)
    if base is None or base['kind'] != 'ttm':
        off = _off(raw, str(base['year'])) if base else set()
        row = _with_margin(kind, years.get(base['year'], {}) if base else {}, base, fin, off)
        out['refused_flows'] = [k for k, line in FLOWS[kind].items() if line in off]
        out['year_flows'] = {k: row[k] for k in ('NP', 'np', 'rev') if row.get(k) is not None}
        out['year_average'] = _year_average(row, years.get(base['year'] - 1) or {}) if base else {}
        # The latest balance itself, whatever year the profit is of.
        last = (years.get(latest.year) or {}) if raw['annual'] else {'E': equity, 'A': (raw['points'].get('A') or {}).get(raw['end'])}
        out['balance_refused'] = bool(last) and last.get('eq', last.get('E')) is None
        held = [y.get('eq', y.get('E')) for y in (row, years.get(base['year'] - 1, {}) if base else {})]
        mean = m._avg(*held)
        below = status.equity_below(own, mean)
        out['equity'], out['equity_below'] = last.get('eq', last.get('E')), below
        out['assets'] = last.get('as', last.get('A'))

        def refuted(k):
            if row.get(k) is not None:
                return None
            return 'line' if off & set(READS[kind][k]) else 'balance' if raw['annual'] and out['balance_refused'] and k in ON_BALANCE else None
        out['metrics'] = {k: {**status.judge(k, row.get(k), old=old, negative_equity=k == 'roe' and below, period=base is not None, refuted=refuted(k)), 'average': 'year'} for k in codes}
        out['refused_ends'] = _refused_ends(years, raw['end'], out['balance_refused'], raw.get('refused') or (), raw.get('unsettled') or ())
        out['as_filed'] = _as_filed(raw, fin, out, filed, years, below) if kind != 'bank' else None
        return out
    flow = {k: raw['flows'].get(line) for k, line in FLOWS[kind].items()}
    for k, name in MARKET[kind].items():
        if flows12['methods'].get(name) == 'ttm':
            flow[k] = flows12['values'][name] * THOUSAND
    # A line the site refuses in a report these months are made of: the market's row still holds it (UZMK 2025).
    off = _off(raw, str(base['year'] - 1), raw['end'])
    out['refused_flows'] = [k for k, line in FLOWS[kind].items() if line in off]
    flow.update(dict.fromkeys(out['refused_flows']))
    if kind != 'bank':
        out['ebitda'] = _ebitda(flow, raw.get('wear') or {}, raw['end'])
    average, how = {}, {}
    for code, points in raw['points'].items():
        average[code], how[code] = metrics.average(points, raw['end'])
    below = status.equity_below(own, average.get('E'))
    unusual = kind == 'bank' and metrics.one_off(flow, average)
    taken = deduction if unusual and deduction and deduction.get('period') == raw['end'] else None
    counted = metrics.deducted(flow, (taken or {}).get('amount'))
    values = metrics.FORMULAS[kind](counted, average)
    for k in codes:
        refuted = [c for c in READS[kind][k] if c in raw['refuted'] or c in off] if values[k] is None else []
        why = 'line' if refuted else 'balance' if values[k] is None and k in ON_BALANCE and equity is None else None
        out['metrics'][k] = status.judge(k, values[k], old=old, one_off=unusual and not taken, refuted=why,
                                         negative_equity=k == 'roe' and below)
        out['metrics'][k]['average'] = how.get({'roe': 'E', 'roa': 'A', 'at': 'A', 'nim': 'IEA', 'yiea': 'IEA', 'yl': 'NL', 'cof': 'L', 'spr': 'NL', 'cor': 'GL'}.get(k))
    out.update(flows=counted, average=average, how=how, equity=equity, equity_below=below, assets=(raw['points'].get('A') or {}).get(raw['end']), balance_refused=equity is None, refused_ends=_refused_ends(years, raw['end'], equity is None, raw.get('refused') or (), raw.get('unsettled') or ()), one_off=unusual, deduction=taken)
    out['as_filed'] = _as_filed(raw, fin, out, filed, years, below) if kind != 'bank' else None
    return out


def years_of(co: m.Issuer) -> dict[int, dict]:
    """Each full year's indicators. Gross and operating profit stand beside their margins
    in the peer table alone: a year with nothing else is not one the catalogue draws."""
    return {int(k): {name: v for name, v in row.items() if name not in ('gp', 'op')} for k, row in zip(co.grid['keys'], m.full_history(co)) if k.isdigit()}
