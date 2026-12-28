"""What an issuer's own reports say about each other, line by line (ТЗ «единый
расчёт и аудитор», 26.12.2026, §6 and the auditor's logic).

A year-end stands in several filings: as the close of its own annual report,
and as «на начало периода» of every report of the next year. Up to five
witnesses to one date, so the majority decides; this module never corrects,
it says what is filed, what the others say and what the difference looks like.

Pure: filings and cells in, plain dicts out, amounts in thousands of sum as
filed. The audit run (server.audit.statements) and the company page
(server.catalog.issuer_service) read the same answers.

Thresholds, measured on the 71 issuers' 2 874 filings of the local catalogue
copy (2026-12-26), 55 614 year-end lines with next-year openings beside them:

* a group diagnosis needs `GROUP_LINES` lines off by one same power of ten and
  half of the lines compared. Only CBSK 2021 is one (24 of 26 lines, ×100); the
  next issuer-year has three such lines (YRFS 2023, ×1000).
* `SCALE_JUMP` against both neighbouring years at once, five lines or more:
  CBSK 2021, GRBK 2024, JASM 2024. One line alone jumps in 220 issuer-years.
"""
from __future__ import annotations

import math
import re
from collections import defaultdict
from typing import Any, Iterable

TOLERANCE = 1e-3        # an opening is often filed coarser than the close: 17 856 for 17 856,70
UNIT = 1.0              # thousand of sum
GROUP_LINES = 5
GROUP_SHARE = 0.5
MIN_WITNESSES = 2
SCALE_JUMP = 20.0
BALANCE_FORMS = ('F1', 'BANK_BS', 'INSURANCE_BS')
TOTALS = {'bank': ('BANK_BS:14', 'BANK_BS:25', 'BANK_BS:30'), 'industry': ('F1:400', 'F1:770', 'F1:480')}
PROFIT = {'bank': ('BANK_PL:9', 'BANK_PL:11'), 'industry': ('F2:240', 'F2:270')}   # before tax, net
REVENUE = {'bank': 'BANK_PL:1л', 'industry': 'F2:010'}


# The totals a report cannot leave at nought over filled parts (FIN-16). The
# headers inside them (a bank's 26 and 28, form 1's 070) are: 826 noughts at 62
# issuers there, all of a form that prints only the parts.
MAIN_TOTALS = frozenset({
    'BANK_BS:14', 'BANK_BS:25', 'BANK_BS:30', 'BANK_PL:1л', 'BANK_PL:2л', 'BANK_PL:3', 'BANK_PL:4е', 'BANK_PL:5е', 'BANK_PL:7з',
    'BANK_PL:9', 'BANK_PL:11', 'F1:130', 'F1:390', 'F1:400', 'F1:480', 'F1:770', 'F1:780', 'F2:030', 'F2:220', 'F2:240', 'F2:270'})


def number(raw) -> float | None:
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def line_name(raw: Any) -> str:
    """A form's line in one row of Russian: forms print an Uzbek line above it,
    a number before it and the lines it is a sum of behind it."""
    text = [part.strip() for part in str(raw or '').splitlines() if part.strip()]
    name = re.sub(r'\s+', ' ', text[-1] if text else '')
    name = re.sub(r'^(?:\d+\.?\s*)?(?:[а-я]\.\s*|\d+\s+[а-я]\.\s*)?', '', name)
    name = re.sub(r',?\s*\((?:стр|сатр)[^)]*\)', '', name)
    name = re.sub(r'[,:]?\s*в том числе:?$', '', name).strip(' ,:')
    return name.capitalize() if name.isupper() and len(name) > 5 else name


def same(a: float, b: float) -> bool:
    return abs(a - b) <= max(UNIT, TOLERANCE * max(abs(a), abs(b)))


def power_of_ten(filed: float, agreed: float) -> int | None:
    """100 when `filed` is a hundred times `agreed`, −100 when a hundredth;
    None when the two do not differ by a whole power of ten."""
    if not filed or not agreed or (filed < 0) != (agreed < 0):
        return None
    log = math.log10(abs(filed / agreed))
    whole = round(log)
    if not whole or abs(log - whole) > TOLERANCE / 2:
        return None
    return 10 ** whole if whole > 0 else -(10 ** -whole)


def shifted(value: float, factor: int) -> float:
    """`value` with the factor taken out: what the line should read."""
    return value / factor if factor > 0 else value * -factor


def agreed(witnesses: Iterable[tuple[str, float]]) -> tuple[float, list[str], int] | None:
    """(what most of the reports say, which ones, out of how many)."""
    said = list(witnesses)
    best: list[tuple[str, float]] = []
    for _, value in said:
        backers = [(end, v) for end, v in said if same(v, value)]
        if len(backers) > len(best):
            best = backers
    if len(best) < MIN_WITNESSES or len(best) * 2 <= len(said):
        return None
    # The most exact of them: the one with the most digits after the point.
    value = max((v for _, v in best), key=lambda v: len(repr(v).partition('.')[2].rstrip('0')))
    return value, sorted(end for end, _ in best), len(said)


def _culprit(own: dict[tuple[str, str], dict]) -> str:
    """Whose error a shifted line is. «ours» when the amount we hold is not the
    one printed in the filing; the issuer's when it is (CBSK 2021: Openinfo's
    own form prints 13 860 612 300 over 138 606 123 of liabilities and equity)."""
    for cell in own.values():
        printed = number(str(cell.get('raw_value')).replace(' ', '').replace('\xa0', '').replace(',', '.'))
        held = number(cell.get('value'))
        if printed is None or held is None:
            continue
        if not same(printed, held):
            return 'ours'
    return 'issuer'


def year_closes(docs: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Every year-end held to the openings of the next year's reports: per year
    {year, compared, kept (lines the reports agree with, noughts left out), lines: [{line, label, filed, agreed, reports, of}],
    factor, culprit}. Only years with a disagreement."""
    own: dict[str, dict[str, dict]] = defaultdict(dict)
    said: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    labels: dict[str, str] = {}
    for doc in docs:
        end = str(doc.get('period_end') or '')
        if len(end) != 10:
            continue
        for row in doc.get('rows') or []:
            if row.get('source_form') not in BALANCE_FORMS or not row.get('source_code'):
                continue
            line = f"{row['source_form']}:{row['source_code']}"
            labels.setdefault(line, line_name(row.get('raw_label')) or line)
            now, before = row.get('current') or {}, row.get('previous') or {}
            if end.endswith('-12-31') and number(now.get('value')) is not None:
                own[end[:4]].setdefault(line, now)
            opening = number(before.get('value'))
            if opening is not None and before.get('quality') == 'valid':
                said[str(int(end[:4]) - 1)][line].append((end, opening))
    out = []
    for year in sorted(own):
        compared, off, kept = 0, [], []
        for line, cell in own[year].items():
            verdict = agreed(said[year].get(line, ())) if year in said else None
            if verdict is None:
                continue
            compared += 1
            value, reports, of = verdict
            filed = number(cell['value'])
            if same(filed, value):
                kept.append({'line': line, 'label': labels[line], 'filed': filed, 'says': value})
                continue
            off.append({'line': line, 'label': labels[line], 'filed': filed, 'agreed': value, 'reports': reports, 'of': of,
                        'factor': power_of_ten(filed, value)})
        if not off:
            continue
        # A nought on both sides says nothing about a shift; the lines that can.
        judged = sum(1 for line in own[year] if (v := number(own[year][line]['value'])) and agreed(said[year].get(line, ())))
        factor = _group(off, judged)
        out.append({'year': year, 'compared': compared, 'kept': [k for k in kept if k['filed']], 'lines': off, 'factor': factor,
                    'culprit': _culprit({(year, x['line']): own[year][x['line']] for x in off if x['factor'] == factor})
                    if factor else 'unclear'})
    return out


def _group(off: list[dict], judged: int) -> int | None:
    """The one power of ten a whole statement slipped by, or None: a single
    line's disagreement is never given a diagnosis."""
    counts: dict[int, int] = defaultdict(int)
    for line in off:
        if line['factor']:
            counts[line['factor']] += 1
    if not counts:
        return None
    factor, n = max(counts.items(), key=lambda kv: kv[1])
    return factor if n >= GROUP_LINES and n >= GROUP_SHARE * judged else None


def scale_jumps(years: list[str], lines: dict[str, list]) -> list[dict[str, Any]]:
    """Years where five lines or more stand twenty times away from the year
    before and the year after at once, the same way: units, not business."""
    out = []
    for i in range(1, len(years) - 1):
        up, down = [], []
        for line, values in lines.items():
            if line.startswith('DERIVED'):
                continue
            a, b, c = (number(v) for v in values[i - 1:i + 2])
            if not a or not b or not c or min(abs(a), abs(c)) < 1000 * UNIT:
                continue
            entry = {'line': line, 'before': a, 'filed': b, 'after': c}
            if abs(b) >= SCALE_JUMP * max(abs(a), abs(c)):
                up.append(entry)
            elif abs(b) * SCALE_JUMP <= min(abs(a), abs(c)):
                down.append(entry)
        found = max(up, down, key=len)
        if len(found) >= GROUP_LINES:
            out.append({'year': years[i], 'lines': found})
    return out


# Lines a going concern of the kind does not hold at nought while the same line
# is filled in its other reports: a nought there is an amount filed in another
# line. Term and demand deposits are among them (AGBA 2023 and 9 months of
# 2026, BRBN since 2022, HMKB 2018, OCBK 2024, GRBK 2024, SQBN 2018); savings
# deposits are not: twelve banks do without them for years.
ZERO_GAP_LINES = {
    'bank': ('CASH', 'CBU', 'IB', 'TS', 'INVG', 'NL', 'DEP', 'DD', 'TD'),
    'industry': ('F1012', 'F1140', 'F1210', 'F1320'),
}
ZERO_GAP_MIN_SHARE = 0.01   # a neighbour counts as filled from this share of its period's assets


def zero_runs(values: list, assets: list) -> list[tuple[list[int], int | None, int | None]]:
    """Runs of a filed nought beside periods where the line is filled:
    [(periods, the filled one before, the filled one after)]. A run is a gap
    when every neighbour it has is filled; an unread line is unknown, not nought."""
    reported = [i for i, a in enumerate(assets) if a]
    out, k = [], 0
    while k < len(reported):
        if values[reported[k]] != 0:
            k += 1
            continue
        end = k
        while end < len(reported) and values[reported[end]] == 0:
            end += 1
        left = reported[k - 1] if k else None
        right = reported[end] if end < len(reported) else None
        sides = [s for s in (left, right) if s is not None]
        if sides and all(values[s] is not None and values[s] >= ZERO_GAP_MIN_SHARE * assets[s] for s in sides):
            out.append((reported[k:end], left, right))
        k = end
    return out


def pretax_below_net(pretax: float | None, net: float | None) -> bool:
    """A profit before tax under a positive net profit: tax is never negative.
    Rounding and a thousandth aside; a nought before tax counts (BRBN 2023:
    0 before tax, 236 bn net)."""
    if pretax is None or net is None or net <= UNIT:
        return False
    return net - pretax > max(UNIT, TOLERANCE * net)


def nine_months_above_year(kind: str, docs: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Years whose nine-month revenue is above the whole year's own."""
    line, held = REVENUE['bank' if kind == 'bank' else 'industry'], {}
    for doc in docs:
        end = str(doc.get('period_end') or '')
        for row in doc.get('rows') or []:
            if f"{row.get('source_form')}:{row.get('source_code')}" == line:
                value = number((row.get('current') or {}).get('value'))
                if value is not None:
                    held.setdefault(end, value)
    out = []
    for end, annual in sorted(held.items()):
        nine = held.get(f'{end[:4]}-09-30')
        # A year at nought is a report whose figures were not read, not a year without sales.
        if end.endswith('-12-31') and nine and annual > 0 and nine > annual and not same(nine, annual):
            out.append({'year': end[:4], 'nine': nine, 'annual': annual, 'line': line})
    return out


def unread_years(docs: Iterable[dict[str, Any]]) -> list[str]:
    """Report dates whose filing is there but holds no amounts: the total and
    every other balance line at nought or empty (SQBN 2024, Openinfo 362: a
    balance of noughts and an income statement of its own line numbers)."""
    out = []
    for doc in docs:
        rows = [r for r in doc.get('rows') or [] if r.get('source_form') in BALANCE_FORMS]
        # Both columns: some banks file the period's balance in the left one.
        if len(rows) >= GROUP_LINES and not any(number((r.get(side) or {}).get('value')) for r in rows for side in ('current', 'previous')):
            out.append(str(doc.get('period_end')))
    return sorted(out)


# ---------------------------------------------- the three rules of 27.12.2026
# Reserves above half of the loans they stand against: GRBK 2024 at 98.5%, no
# other bank above 6% (customer's own reading of 18 banks).
RESERVE_SHARE = 50.0
LINE_JUMP = 10.0          # one line this far from both the year before and the year after…
NEIGHBOURS_WITHIN = 3.0   # …which are near one another: a line that swings by itself proves nothing
LINE_JUMP_SHARE = 0.01    # of the assets (an income line: of the revenue) at a neighbour
_FLOW_FORMS = ('F2', 'BANK_PL', 'INSURANCE_PL')
# What two uploads of one income statement have in common.
ALIKE = {'bank': (REVENUE['bank'], *PROFIT['bank']), 'industry': (REVENUE['industry'], 'F2:030', PROFIT['industry'][1])}


def reserve_share(lines: dict[str, Any]) -> dict[str, float] | None:
    """{loans, reserves, share} of one bank report whose reserves pass half of
    its gross loans, thousands and percent; None where they do not or are not filed."""
    held = {code: number(lines.get(f'BANK_BS:{code}')) or 0.0 for code in ('7', '7а', '7б', '7в')}
    loans = held['7а'] + held['7б'] or held['7']
    reserves = abs(held['7в'])
    if loans <= 0 or reserves <= 0 or reserves / loans * 100 <= RESERVE_SHARE:
        return None
    return {'loans': loans, 'reserves': reserves, 'share': reserves / loans * 100}


def line_jumps(kind: str, periods: list[str], lines: dict[str, list]) -> list[dict[str, Any]]:
    """One line of a year-end ten times away from the year before and the year
    after at once: {line, year, before, filed, after, times}. `periods` are
    years in order, the last of them may be next year's report («2026-09-30»):
    it stands for the year that is not over. Years whose whole statement jumps
    are `scale_jumps`'s, a nought is `zero_runs`'s."""
    bank = 'bank' if kind == 'bank' else 'industry'
    base = {True: lines.get(REVENUE[bank]) or [], False: lines.get(TOTALS[bank][0]) or []}
    whole = {x['year'] for x in scale_jumps(periods, lines)}
    out = []
    for i in range(1, len(periods) - 1):
        years = [int(p[:4]) for p in periods[i - 1:i + 2]]
        if years != [years[0], years[0] + 1, years[0] + 2] or len(periods[i]) != 4 or periods[i] in whole:
            continue
        for line, values in lines.items():
            if line.startswith('DERIVED'):
                continue
            a, b, c = (number(v) for v in values[i - 1:i + 2])
            if not a or not b or not c or max(abs(a), abs(c)) > NEIGHBOURS_WITHIN * min(abs(a), abs(c)):
                continue
            far = abs(b) / max(abs(a), abs(c)) if abs(b) > abs(a) else min(abs(a), abs(c)) / abs(b)
            if far < LINE_JUMP:
                continue
            of = base[line.partition(':')[0] in _FLOW_FORMS]
            shares = [abs(v) / abs(whole_) for v, j in ((a, i - 1), (c, i + 1))
                      if j < len(of) and (whole_ := number(of[j]))]
            if shares and max(shares) > LINE_JUMP_SHARE:
                out.append({'line': line, 'year': periods[i], 'before': a, 'filed': b, 'after': c, 'times': far, 'next': periods[i + 1]})
    return out


def years_alike(kind: str, years: list[str], lines: dict[str, list]) -> list[dict[str, Any]]:
    """Neighbouring years whose revenue, gross and net profit are the same
    amounts: one report loaded under two years. The later one is `year`."""
    names, out = ALIKE['bank' if kind == 'bank' else 'industry'], []
    for i in range(1, len(years)):
        if len(years[i]) != 4 or len(years[i - 1]) != 4 or int(years[i]) != int(years[i - 1]) + 1:
            continue
        pairs = [tuple(number((lines.get(name) or [None] * len(years))[j]) for j in (i - 1, i)) for name in names]
        if all(a and a == b for a, b in pairs):
            out.append({'years': [years[i - 1], years[i]], 'year': years[i],
                        'lines': [{'line': name, 'filed': b} for name, (_, b) in zip(names, pairs)]})
    return out
