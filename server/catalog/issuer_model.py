"""The catalogue issuer page's indicators, computed on the server.

ТЗ «каталог эмитентов UZStock — общее» (16.12.2026) describes the formulas;
the page only formats what this module returns (project rule ТЗ §10.7: a
component may format and colour, never compute). Every period of the issuer
is computed at once, so changing the year or the units on the page still
asks the server nothing.

Money is kept in millions of sum (statement cells are thousands). A period
grid holds the annual years from FIRST_YEAR and, last, the latest
year-to-date report when it is later than every annual one.

The arithmetic mirrors the page's former client model line by line, including
its treatment of an empty value: a missing line is None, never zero, and a
comparison with a missing value behaves as the original did (see `_ge0`).
"""
from __future__ import annotations

import math
import re
from typing import Any, Callable

from audit import filed_lines
from financial_columns.as_filed import SHOWN
from unified import status

FIRST_YEAR = 2020
THOUSAND_TO_BASE = 1e-3
# Assets and liabilities + equity further apart than this share of the assets
# make a period's balance an error (problem report 20.12.2026 §4.3: OCBK's 7%
# and TNBN's 3% gaps were warnings). The site auditor's FIN-01 holds every
# period to the same bound (config/thresholds.json audit.balance_tolerance_pct).
BALANCE_ERROR_PCT = 1.0

BANK_LINES = {
    'II': 'BANK_PL:1л', 'IL': 'BANK_PL:1з', 'IE': 'BANK_PL:2л', 'PR': 'BANK_PL:3а', 'NI': 'BANK_PL:4е', 'NE': 'BANK_PL:5е',
    'FXI': 'BANK_PL:4б', 'FXE': 'BANK_PL:5б',
    'OPX': 'BANK_PL:7з', 'PBT': 'BANK_PL:9', 'NP': 'BANK_PL:11',
    'CASH': 'BANK_BS:1', 'CBU': 'BANK_BS:2', 'IB': 'BANK_BS:3', 'S4': 'BANK_BS:4', 'TS': 'BANK_BS:4а', 'TSN': 'BANK_BS:4г', 'INVG': 'BANK_BS:5а', 'INVR': 'BANK_BS:5б', 'INV': 'BANK_BS:5в',
    'REPO': 'BANK_BS:6', 'L7': 'BANK_BS:7', 'L7A': 'BANK_BS:7а', 'L7B': 'BANK_BS:7б', 'RES': 'BANK_BS:7в', 'NL': 'BANK_BS:7г',
    'BILL': 'BANK_BS:8а', 'A': 'BANK_BS:14', 'DD': 'BANK_BS:15', 'SD': 'BANK_BS:16', 'TD': 'BANK_BS:17',
    'DEP': 'DERIVED:customer_funds', 'DUE': 'BANK_BS:19', 'BOR': 'BANK_BS:21', 'SUB': 'BANK_BS:22', 'L': 'BANK_BS:25', 'E': 'BANK_BS:30',
}
_BANK_CODE = {line: code for code, line in BANK_LINES.items()}
_FORM_LINE = re.compile(r'^(F[12]):(\d{3})$')
_DATE = re.compile(r'^\d{4}-\d{2}-\d{2}$')


# --------------------------------------------------------------- JS semantics
def _truthy(v) -> bool:
    """A JavaScript truth test: null, 0 and NaN are false."""
    return v is not None and v != 0 and not (isinstance(v, float) and math.isnan(v))


def _ge0(v) -> bool:
    """`v >= 0` where an empty value counts as zero (JavaScript's null >= 0)."""
    return (v or 0) >= 0


def _gt(v, bound) -> bool:
    """`v > bound` where an empty value counts as zero."""
    return (v or 0) > bound


def _avg(a, b):
    return None if a is None else (a if b is None else (a + b) / 2)


def _q(a, b):
    return None if a is None or b is None or b == 0 else a / b


def _finite(v):
    return v if v is not None and math.isfinite(v) else None


# --------------------------------------------------------------- period grid
def slot_key(key) -> str | None:
    """A column key as a grid slot: '2024', 'asof:2026-09-30'; TTM columns are not periods."""
    k = str(key or '')
    if re.fullmatch(r'\d{4}', k):
        return k
    if k.startswith('ttm:'):
        return None
    date = k.removeprefix('asof:')
    return f'asof:{date}' if _DATE.match(date) else None


def build_grid(column_keys) -> dict[str, Any]:
    """Years FIRST_YEAR…last, then the latest year-to-date report if it is
    later than every annual one. Columns are matched by label, never by position."""
    slots = [s for s in map(slot_key, column_keys) if s]
    years = [int(s) for s in slots if s.isdigit() and int(s) >= FIRST_YEAR]
    dates = sorted(s[5:] for s in slots if s.startswith('asof:'))
    last_year = max(years) if years else None
    later = [d for d in dates if last_year is None or int(d[:4]) > last_year]
    ytd_date = later[-1] if later else None
    end = max(last_year if last_year is not None else FIRST_YEAR - 1,
              int(ytd_date[:4]) - 1 if ytd_date else FIRST_YEAR - 1)
    keys = [str(y) for y in range(FIRST_YEAR, end + 1)]
    ytd, months = -1, 12
    if ytd_date:
        months = int(ytd_date[5:7])
        ytd = len(keys)
        keys.append(f'asof:{ytd_date}')
    return {'keys': keys, 'ytd': ytd, 'months': months, 'ytdDate': ytd_date, 'n': len(keys),
            'index': {k: i for i, k in enumerate(keys)}}


def annual_k(grid, i) -> float:
    """Annualising factor: 1 for a year, 12/months for a year-to-date report."""
    return 12 / grid['months'] if i == grid['ytd'] else 1


# ------------------------------------------------------------------- lines
def line_code(kind, line_id) -> str | None:
    """'F2:010' → 'F2010'; bank line ids → II, NL, …; anything else is not used."""
    if kind == 'bank':
        return _BANK_CODE.get(line_id)
    m = _FORM_LINE.match(line_id or '')
    return m.group(1) + m.group(2) if m else None


def series(kind, grid, columns, lines) -> dict[str, list]:
    """{code: [value per period | None]} in millions from {line: [thousands per column]}."""
    out: dict[str, list] = {}
    for line_id, values in lines.items():
        code = line_code(kind, line_id)
        if not code:
            continue
        row = [None] * grid['n']
        for key, raw in zip(columns, values):
            slot = grid['index'].get(slot_key(key))
            if slot is None or raw is None:
                continue
            try:
                number = float(raw)
            except (TypeError, ValueError):
                continue
            if math.isfinite(number):
                row[slot] = number * THOUSAND_TO_BASE
        if any(v is not None for v in row) or code not in out:
            out[code] = row
    return out


class Issuer:
    """One issuer's lines on its grid, with memoised indicator history."""

    def __init__(self, ticker, kind, grid, lines, refuted=None, reasons=None):
        self.ticker, self.kind, self.grid, self.d = ticker, kind, grid, lines
        # Lines the statement layer refuted (a total its own lines or the other
        # side contradict), at their filed amounts, and the layer's reason code:
        # never drawn or used, only quoted by the data check so it can say what
        # was withheld and why.
        self.w, self.wr = refuted or {}, reasons or {}
        # {code: [{'v', 'reason'} | None]}: the refused lines as the page shows
        # them, marked (`as_filed`). No figure is computed from it.
        self.filed = {}
        # {code: [{'filed', 'reason'} | None]}: what the filing says where a
        # line of it was corrected (`corrected`).
        self.corrected = {}
        # The issuer's record of the unified calculation (issuer_twelve.record).
        self.twelve = None
        # The revenue of the year before the first one: {'year', 'v': millions |
        # None, 'reason': why a check refused it}. Growth of that first year
        # reads it and nothing else does: the page has no column for it.
        self.opening = None
        # The statement template, which names its set of coefficients (coefficients.family).
        self.template = None
        # Its industry: a financial company may file an enterprise's forms (coefficients.family).
        self.sector = None
        # They themselves by period, as the comparison laid them (issuer_compare).
        self.coefficients = None
        self._hist = self._ok = self._shown = None

    def g(self, code, i):
        row = self.d.get(code)
        return row[i] if row is not None and 0 <= i < len(row) else None

    def refusal(self, code, i):
        """Why the statement layer refused a line that has no figure here, else None."""
        row = self.wr.get(code)
        return row[i] if row is not None and 0 <= i < len(row) and self.g(code, i) is None else None


def issuer(ticker, kind, columns, lines, refuted=None, reasons=None, shown=None, opening=None) -> Issuer:
    """`shown` is what the page may show of the refused lines, (amounts, reasons)
    by line; without it, the refuted amounts whose reason allows it.
    `opening` is `issuer_lines.opening`, in thousands as the lines are."""
    grid = build_grid(columns)
    why: dict[str, list] = {}
    for line_id, codes in (reasons or {}).items():
        code = line_code(kind, line_id)
        if code:
            row = why.setdefault(code, [None] * grid['n'])
            for key, reason in zip(columns, codes):
                slot = grid['index'].get(slot_key(key))
                if slot is not None and reason:
                    row[slot] = reason
    co = Issuer(ticker, kind, grid, series(kind, grid, columns, lines), series(kind, grid, columns, refuted or {}), why)
    if shown is None:
        shown = ({line: [v if reason in SHOWN else None for v, reason in zip(row, (reasons or {}).get(line) or [])]
                  for line, row in (refuted or {}).items()}, reasons or {})
    co.filed = as_filed(co, columns, *shown)
    co.opening = opened(opening)
    return co


def opened(opening: dict | None) -> dict | None:
    """`issuer_lines.opening` in millions."""
    return opening and {**opening, 'v': None if opening['v'] is None else opening['v'] * THOUSAND_TO_BASE}


def as_filed(co: Issuer, columns, amounts, reasons) -> dict[str, list]:
    """{code: [{'v': millions | None, 'reason': code} | None per period]} of the
    lines a check refused, where the page has no figure: the filed amount when
    it may be shown (financial_columns.as_filed), else the reason alone. QZSM,
    9 months of 2026: 6 404 m before tax, no tax, 4 692 m net; the report does
    say it, so the page shows it, marked, apart from the lines its indicators
    are calculated from."""
    shown, out = series(co.kind, co.grid, columns, amounts), {}
    for line_id, codes in reasons.items():
        code = line_code(co.kind, line_id)
        if not code:
            continue
        row = out.get(code) or [None] * co.grid['n']
        for key, reason in zip(columns, codes):
            slot = co.grid['index'].get(slot_key(key))
            if slot is not None and reason and co.g(code, slot) is None:
                row[slot] = {'v': (shown.get(code) or {slot: None})[slot], 'reason': reason}
        if any(row):
            out[code] = row
    return out


def corrected(kind, grid, lines, columns, rows) -> dict[str, list]:
    """{code: [{'filed': millions, 'reason', 'calc'?} | None per period]} of the
    page's `lines` that stand at a corrected amount (table_rows.corrected)."""
    out: dict[str, list] = {}
    for line_id, cells in rows.items():
        code = line_code(kind, line_id)
        for key, x in zip(columns, cells):
            slot = grid['index'].get(slot_key(key))
            if x and slot is not None and (lines.get(code) or [None] * grid['n'])[slot] is not None:
                out.setdefault(code, [None] * grid['n'])[slot] = {**x, 'filed': x['filed'] * THOUSAND_TO_BASE}
    return out


# -------------------------------------------------------------- industrials
def bad_bal(co: Issuer, i) -> bool:
    """A balance is unusable when it is missing, the assets are not positive,
    assets − equity − liabilities exceeds BALANCE_ERROR_PCT of assets, or
    non-current assets exceed the total (ТЗ «Балансовые показатели за год не
    считаются…»): the year the data check calls an error is the year left out."""
    if i < 0 or i >= co.grid['n']:
        return True
    a, e, liab, nc = co.g('F1400', i), co.g('F1480', i), co.g('F1770', i), co.g('F1130', i)
    if not _truthy(a) or a <= 0 or e is None:
        return True
    if nc is not None and nc > a * 1.01:
        return True
    return liab is not None and abs(a - e - liab) / a * 100 > BALANCE_ERROR_PCT


def worn(co: Issuer, i) -> float | None:
    """Accumulated depreciation (line 011) with amortisation (021) at the period's end."""
    return None if co.g('F1011', i) is None else co.g('F1011', i) + (co.g('F1021', i) or 0)


def industry_history(co: Issuer) -> list[dict]:
    if co._hist is not None:
        return co._hist
    grid, g, out = co.grid, co.g, []

    def bad(i):
        return bad_bal(co, i)

    def dp(j):
        return worn(co, j)

    for i in range(grid['n']):
        r, k, bal, annual = g('F2010', i), annual_k(grid, i), not bad(i), i != grid['ytd']
        e, a = (g('F1480', i), g('F1400', i)) if bal else (None, None)
        pi = i - 1
        e0 = g('F1480', pi) if pi >= 0 and not bad(pi) else None
        a0 = g('F1400', pi) if pi >= 0 and not bad(pi) else None
        np_, op, ie = g('F2270', i), g('F2100', i), g('F2180', i)
        liab, ca, cl = (g('F1770', i), g('F1390', i), g('F1600', i)) if bal else (None, None, None)
        gm = _q(g('F2030', i), r) if _truthy(r) else None
        prev_r = g('F2010', i - 1) if i >= 1 else (co.opening or {}).get('v')
        h = {
            'rg': (r / prev_r - 1) * 100 if annual and r is not None and _truthy(prev_r) else None,
            'gm': None if gm is None or not math.isfinite(gm) else gm * 100,
            'om': op / r * 100 if _truthy(r) and op is not None else None,
            'nm': np_ / r * 100 if _truthy(r) and np_ is not None else None,
            'roe': np_ * k / _avg(e, e0) * 100 if np_ is not None and _gt(_avg(e, e0), 0) else None,
            'roa': np_ * k / _avg(a, a0) * 100 if np_ is not None and _truthy(_avg(a, a0)) else None,
            'de': _q(liab, e),
            'er': _q(e, a) * 100 if _q(e, a) is not None else None,
            'cr': _q(ca, cl),
            'ic': _q(op, abs(ie)) if _truthy(ie) else None,
            'at': r * k / _avg(a, a0) if r is not None and _truthy(_avg(a, a0)) else None,
            'rev': r, 'gp': g('F2030', i), 'op': op, 'np': np_, 'eq': e, 'as': a, 'ebitda': None, 'em': None,
        }
        # EBITDA (оценка): operating profit + growth of accumulated depreciation and amortisation.
        if (annual and i >= 1 and op is not None and dp(i) is not None and dp(i - 1) is not None
                and not bad(i) and not bad(i - 1) and dp(i) - dp(i - 1) >= 0):
            h['ebitda'] = op + dp(i) - dp(i - 1)
            h['em'] = h['ebitda'] / r * 100 if _gt(r, 0) else None
        out.append(h)
    co._hist = out
    return out


# --------------------------------------------------------------------- banks
def _net_loans(g, i, a):
    """Net loans and leases of a sound balance, or None.

    Line 7г is the filed net amount, but some banks leave it 0 (AGBA, INFB), file
    a stray figure (BRBN 2025: 75 bn against 24 trn of loans) or copy 7а into it
    without taking the reserve off (AGBA 2024); some file the reserve 7в with a
    minus sign (ORFI, GRBK). The parts 7а + 7б − |7в| confirm 7г, replace it when
    it is missing or stray, and win over it when line 7 sides with them. A 7г that
    nothing confirms must be a tenth of the assets to count. Line 7 alone decides
    nothing: banks file it gross or net.
    """
    filed = g('NL', i) if _gt(g('NL', i), 0) else None
    loans, leases, res = g('L7A', i), g('L7B', i), g('RES', i)
    parts = (loans or 0) + (leases or 0) - abs(res) if _gt(loans, 0) and res is not None else None
    parts = parts if _gt(parts, 0) else None
    if parts is None:
        return filed if _gt(filed, 0.1 * a) else None
    if filed is None:
        return parts
    tol = 0.001 * a
    if abs(filed - parts) <= tol:
        return filed
    line7 = g('L7', i)
    sides_with_parts = line7 is not None and abs(line7 - parts) <= tol and abs(line7 - filed) > tol
    return parts if sides_with_parts or filed <= 0.1 * a else filed


def bank_securities(co: Issuer, i):
    """Securities net of reserves as the balance adds them up: 4г, else the
    subtotal 4, else 4а (banks leave the total lines blank: BRBN, OCBK, GRBK).
    None when none of the lines could be read."""
    vals = [co.g(c, i) for c in ('TSN', 'S4', 'TS')]
    return next((v for v in vals if _gt(v, 0)), 0 if any(v is not None for v in vals) else None)


def bank_investments(co: Issuer, i):
    """Investments net of reserves: 5в, else 5а − |5б| (AGBA, SQBN leave 5в blank)."""
    net, gross, res = co.g('INV', i), co.g('INVG', i), co.g('INVR', i)
    if _gt(net, 0):
        return net
    if _gt(gross, 0):
        return gross - abs(res or 0)
    return 0 if net is not None or gross is not None else None


def bank_shown(co: Issuer, code, i):
    """A bank line as the balance card draws it."""
    if code == 'NL':
        return bank_checked(co)[i]['NL']
    if code == 'TS':
        return bank_securities(co, i)
    if code == 'INVG':
        return bank_investments(co, i)
    return co.g(code, i)


def bank_nonint(co: Issuer, i) -> dict:
    """Non-interest income and expense as filed, and the net result of the
    currency dealing they hold gross (`financial_columns.bank_income`)."""
    from financial_columns import bank_income
    ni, ne = co.g('NI', i), co.g('NE', i)
    return {'NI': ni, 'NE': ne, 'FX': bank_income.fx_result(ni=ni, ne=ne, gain=co.g('FXI', i), loss=co.g('FXE', i))}


def bank_checked(co: Issuer) -> list[dict]:
    """Validated balance lines per period (ТЗ «Проверки перед расчётом»)."""
    if co._ok is not None:
        return co._ok
    g, out = co.g, []
    # Demand or term deposits at nought beside filled reports: the split by kind is unknown, not 0%.
    unsplit = {i for code in ('DD', 'TD') for run, _, _ in zero_gaps(co, code) for i in run}
    for i in range(co.grid['n']):
        a, liab, e = g('A', i), g('L', i), g('E', i)
        bal = _gt(a, 0) and _gt(e, 0) and _gt(liab, 0) and abs(a - liab - e) / a * 100 <= BALANCE_ERROR_PCT
        nl = _net_loans(g, i, a) if bal else None
        ii, ie = g('II', i), g('IE', i)
        ab = (g('L7A', i) or 0) + (g('L7B', i) or 0)
        gl = None
        if bal:
            if ab > 0.1 * a:
                gl = ab
            elif _gt(g('L7', i), 0.1 * a):
                gl = g('L7', i)
            elif nl is not None and g('RES', i) is not None:
                gl = nl + abs(g('RES', i))
        iea = None
        if gl is not None:
            iea = sum(g(c, i) or 0 for c in ('CBU', 'IB', 'TS', 'INVG', 'REPO')) + gl + (g('BILL', i) or 0)
        dsum = (g('DD', i) or 0) + (g('SD', i) or 0) + (g('TD', i) or 0)
        dep = g('DEP', i) if bal and _gt(g('DEP', i), 0) else None
        res = abs(g('RES', i)) if g('RES', i) is not None else None
        out.append({
            'bal': bal, 'A': a if bal else None, 'L': liab if bal else None, 'E': e if bal else None, 'NL': nl, 'GL': gl,
            'IEA': iea if iea is not None and iea > 0.3 * a and iea < 1.05 * a else None, 'DEP': dep,
            'DD': {'d': g('DD', i) or 0, 's': g('SD', i) or 0, 't': g('TD', i) or 0}
            if i not in unsplit and _truthy(dep) and abs(dsum - dep) / dep < 0.05 else None,
            'RES': res if nl is not None and res is not None and res >= 0 else None,
            'NII': ii - ie if _gt(ii, 0) and ie is not None else None,
            **bank_nonint(co, i),
        })
    co._ok = out
    return out


def bank_pl_ok(co: Issuer, i) -> bool:
    """A bank's P&L for a period is usable when its interest income is positive
    and not a units slip: more than 8× below every neighbouring period,
    annualised (SQBN 2024 was filed as single sums against trillions around it)."""
    ii = co.g('II', i)
    if not _gt(ii, 0):
        return False

    def yearly(j):
        v = co.g('II', j) if 0 <= j < co.grid['n'] else None
        return v * annual_k(co.grid, j) if _gt(v, 0) else None

    near = [v for v in (yearly(i - 1), yearly(i + 1)) if v is not None]
    return not (near and all(ii * annual_k(co.grid, i) < v / 8 for v in near))


def bank_history(co: Issuer) -> list[dict]:
    if co._hist is not None:
        return co._hist
    grid, checked, out = co.grid, bank_checked(co), []
    balance_lines = {'CASH', 'CBU', 'IB'}
    for i in range(grid['n']):
        pl = bank_pl_ok(co, i)

        def g(key, j=i, pl=pl):
            return co.g(key, j) if pl or key in balance_lines else None

        v = {**checked[i], **({} if pl else {'NII': None, 'NI': None, 'NE': None})}
        p = checked[i - 1] if i >= 1 else {}
        k = annual_k(grid, i)
        a_a, a_e, a_nl, a_l = _avg(v['A'], p.get('A')), _avg(v['E'], p.get('E')), _avg(v['NL'], p.get('NL')), _avg(v['L'], p.get('L'))
        gl = v['GL'] if v['GL'] is not None else (v['NL'] + v['RES'] if v['NL'] is not None and v['RES'] is not None else None)
        gl0 = p.get('GL') if p.get('GL') is not None else (
            p['NL'] + p['RES'] if p.get('NL') is not None and p.get('RES') is not None else None)
        nii = v['NII']
        nni = v['NI'] - v['NE'] if v['NI'] is not None and v['NE'] is not None else None
        oi = nii + nni if nii is not None and nni is not None else None
        np_ = g('NP')
        cir = g('OPX') / oi * 100 if _gt(oi, 0) and g('OPX') is not None else None
        if cir is not None and (cir < 5 or cir > 150):
            cir = None
        yl = _q(g('IL') * k if _gt(g('IL'), 0) else None, a_nl)
        cof = _q(g('IE') * k if g('IE') is not None else None, a_l)
        a_iea = _avg(v['IEA'], p.get('IEA'))
        dd = v['DD']
        h = {
            # Growth runs from the previous year end: a year against the year
            # before, nine months against 31 December (build_grid puts the
            # year-to-date column right after the last year), not annualised.
            'lg': (v['NL'] / p['NL'] - 1) * 100 if i >= 1 and _truthy(v['NL']) and _truthy(p.get('NL')) else None,
            'dg': (v['DEP'] / p['DEP'] - 1) * 100 if i >= 1 and _truthy(v['DEP']) and _truthy(p.get('DEP')) else None,
            'nim': nii * k / a_iea * 100 if nii is not None and _truthy(a_iea) else None,
            'yiea': g('II') * k / a_iea * 100 if _gt(g('II'), 0) and _truthy(a_iea) else None,
            'iea': v['IEA'] / v['A'] * 100 if _truthy(v['IEA']) and _truthy(v['A']) else None,
            'tdsh': dd['t'] / (dd['d'] + dd['s'] + dd['t']) * 100 if dd else None,
            'yl': yl * 100 if yl is not None else None,
            'cof': cof * 100 if cof is not None else None,
            'cor': g('PR') * k / _avg(gl, gl0) * 100 if g('PR') is not None and _truthy(_avg(gl, gl0)) else None,
            'cir': cir,
            'nis': nni / oi * 100 if _gt(oi, 0) and nni is not None else None,
            'roe': np_ * k / a_e * 100 if np_ is not None and _truthy(a_e) else None,
            'roa': np_ * k / a_a * 100 if np_ is not None and _truthy(a_a) else None,
            'ldr': v['NL'] / v['DEP'] * 100 if _truthy(v['NL']) and _truthy(v['DEP']) else None,
            'dsh': v['DEP'] / v['L'] * 100 if _truthy(v['DEP']) and _truthy(v['L']) else None,
            'er': v['E'] / v['A'] * 100 if _truthy(v['E']) and _truthy(v['A']) else None,
            'res': v['RES'] / gl * 100 if v['RES'] is not None and _truthy(gl) else None,
            'liq': ((g('CASH') or 0) + (g('CBU') or 0) + (g('IB') or 0)) / v['A'] * 100 if _truthy(v['A']) else None,
            'A': v['A'], 'NL': v['NL'], 'DEP': v['DEP'], 'E': v['E'], 'NP': g('NP'), 'as': v['A'],
        }
        h['spr'] = h['yl'] - h['cof'] if h['yl'] is not None and h['cof'] is not None else None
        if h['yl'] is not None and h['yl'] > 60:
            h['yl'] = h['spr'] = None
        out.append(h)
    co._hist = out
    return out


def full_history(co: Issuer) -> list[dict]:
    """The indicators as filed: the calculation before the unified one."""
    return bank_history(co) if co.kind == 'bank' else industry_history(co)


def history(co: Issuer) -> list[dict]:
    """The indicators the pages show: the unfinished period's are over twelve
    months, from the issuer's record of the unified calculation, when it carries
    one; its revenue grows from the same months of last year (issuer_twelve.growth)."""
    rows, i = full_history(co), co.grid['ytd']
    if not co.twelve or i < 0 or co.twelve['end'] != co.grid['ytdDate']:
        return rows
    if co._shown is None:
        grown = co.twelve.get('growth')
        co._shown = [*rows[:i], {**rows[i], **{k: None if v['status'] == status.SOUND_YEAR else v['value'] for k, v in co.twelve['metrics'].items()}, **({'rg': grown['value']} if grown else {})}, *rows[i + 1:]]
    return co._shown


def held_lines(co: Issuer) -> dict[str, list[int]]:
    """{line: [periods]} a check took off the page: filed, and not «нет строки»
    in the reason under an empty indicator (UZMK 2025, line 270)."""
    out = {code: [i for i, reason in enumerate(row) if reason and co.g(code, i) is None] for code, row in co.wr.items()}
    return {code: at for code, at in out.items() if at}


# The statement layer's verdict where filings state different amounts for one date and none is shown to be wrong.
FILINGS_DIFFER = 'CONFLICTING_SOURCE_VALUES'
# Beside it, the verdict where they give one amount and one of them is empty there or fails its own sums.
UNSOUND = 'FILING_UNSOUND'
UNSETTLED = frozenset({FILINGS_DIFFER, UNSOUND})
BALANCE_LINES = {'bank': ('A', 'L', 'E'), 'industry': ('F1400', 'F1770', 'F1480')}


def differing_lines(co: Issuer, reasons=frozenset({FILINGS_DIFFER})) -> dict[str, list[int]]:
    """{line: [periods]} left out because the company's filings give different
    amounts; with `UNSETTLED`, because they are not alike in any way."""
    out = {code: [i for i in at if co.wr[code][i] in reasons] for code, at in held_lines(co).items()}
    return {code: at for code, at in out.items() if at}


def balance_differs(co: Issuer, i, reasons=frozenset({FILINGS_DIFFER})) -> bool:
    """Whether the period's balance is missing because the filings disagree on a total."""
    lines = differing_lines(co, reasons)
    return any(i in lines.get(code, ()) for code in BALANCE_LINES['bank' if co.kind == 'bank' else 'industry'])


def debt_to_equity(co: Issuer, i) -> float | None:
    """All liabilities on equity, from a balance that adds up and has positive
    equity. For a bank these are mostly deposits, so the overview shows the
    figure while the bank ratio tables and rankings still leave it out."""
    if co.kind == 'bank':
        row = bank_checked(co)[i]
        liabilities, equity = row['L'], row['E']
    else:
        liabilities, equity = (None, None) if bad_bal(co, i) else (co.g('F1770', i), co.g('F1480', i))
    return liabilities / equity if liabilities is not None and _gt(equity, 0) else None


# ---------------------------------------------------------- period choice
def avail_years(co: Issuer) -> list[int]:
    rng = range(co.grid['n'])
    if co.kind == 'bank':
        checked = bank_checked(co)
        return [i for i in rng if checked[i]['bal'] or co.g('NP', i) is not None]
    return [i for i in rng if co.g('F2010', i) is not None or co.g('F1400', i) is not None]


def auto_year(co: Issuer) -> int:
    """Default: the latest period with a profit and loss statement, or the
    unfinished year whose twelve months the market's figures stand on."""
    last, ytd = co.grid['n'] - 1, co.grid['ytd']
    if ((co.twelve or {}).get('base') or {}).get('kind') == 'ttm' and ytd in avail_years(co):
        return ytd
    if co.kind == 'bank':
        checked = bank_checked(co)
        for i in range(last, -1, -1):
            if checked[i]['bal'] and co.g('NP', i) is not None and bank_pl_ok(co, i):
                return i
        return max(0, last)
    for i in range(last, -1, -1):
        if co.g('F2270', i) is not None:
            return i
    return max(0, last)


def near_idx(co: Issuer, want: int, ok: Callable[[int], bool]) -> int:
    """The wanted period if it has the data, else the nearest one (the later on a tie)."""
    if ok(want):
        return want
    best = None
    for i in range(co.grid['n']):
        if ok(i) and (best is None or abs(i - want) < abs(best - want)
                      or (abs(i - want) == abs(best - want) and i > best)):
            best = i
    return want if best is None else best


def peer_year(co: Issuer, sel: int) -> int:
    """The column a choice is compared on. An industrial issuer's unfinished year
    is compared over its twelve months; where these are its last full year, or
    under the old calculation, on that year's own column."""
    if co.kind == 'bank' or sel != co.grid['ytd']:
        return sel
    return sel if ((co.twelve or {}).get('base') or {}).get('kind') == 'ttm' else sel - 1


# ------------------------------------------------------------ data quality
def _pctd(a, b):
    return abs(a - b) / abs(b) * 100 if _truthy(b) else None


def _gap_pct(assets, sides):
    """How far the two sides of a balance differ, in % of assets. Zero assets
    beside filed liabilities and equity have no percentage (None): the gap is
    still a blocking one, and the answer stays a valid JSON number or null."""
    if assets == 0:
        return 0.0 if sides == 0 else None
    return abs(assets - sides) / abs(assets) * 100


def _pretax_below_net(pretax, net) -> bool:
    return filed_lines.pretax_below_net(*(None if v is None else v * 1000 for v in (pretax, net)))


JUMP = 8


def filed(co: Issuer, code, i) -> float | None:
    """A line as filed, a refuted one included: a figure the page hides can
    still be a hundred times off (CBSK 2021: assets of 13 861 bn)."""
    shown, held = co.g(code, i), co.w.get(code)
    return shown if shown is not None else held[i] if held and 0 <= i < len(held) else None


# Form 2's own equations: (check, the statement layer's reason, terms, optional
# terms, filed total). Signs are the form's: deductions are filed negative.
FORM2_SUMS = (('gross_profit', 'SOURCE_GROSS_PROFIT_MISMATCH', ('F2010', 'F2020'), (), 'F2030'),
              ('operating_profit', 'SOURCE_OPERATING_PROFIT_MISMATCH', ('F2030', 'F2040', 'F2090'), (), 'F2100'),
              ('net_profit', 'SOURCE_NET_PROFIT_MISMATCH', ('F2240', 'F2250'), ('F2260',), 'F2270'))
OWN_ARITHMETIC = frozenset(reason for _, reason, *_ in FORM2_SUMS)


def _form2_checks(co: Issuer, i, add) -> None:
    """One warning per equation of form 2 that the filed lines fail: by over 1%
    of revenue, or by whatever made the statement layer refute them."""
    r = co.g('F2010', i)
    for code, reason, terms, optional, total in FORM2_SUMS:
        refuted = any(co.refusal(line, i) == reason for line in (*terms, *optional, total))
        if not refuted and code == 'operating_profit':
            continue  # the statement layer alone judges this one
        read = (lambda line: filed(co, line, i)) if refuted else (lambda line: co.g(line, i))
        parts, extra, value = [read(line) for line in terms], [read(line) for line in optional], read(total)
        if value is None or None in parts:
            continue
        computed = sum(parts) + sum(x for x in extra if x is not None)
        if refuted or (_truthy(r) and abs(computed - value) > abs(r) * 0.01):
            add('warn', 'pl', i, code, computed=computed, filed=value, **({'other': extra[0]} if optional else {}))


def assets_jump(co: Issuer, i) -> float | None:
    """How many times the asset total moved in a year when it is a slip of
    units, else None. A total that comes back to the size it had two years
    before is the return from the slip, not another one."""
    code = 'A' if co.kind == 'bank' else 'F1400'
    a, a0 = filed(co, code, i), filed(co, code, i - 1) if i > 0 else None
    if not (_gt(a, 0) and _gt(a0, 0)) or 1 / JUMP <= a / a0 <= JUMP:
        return None
    before = filed(co, code, i - 2) if i > 1 else None
    if _gt(before, 0) and 1 / JUMP <= a / before <= JUMP and assets_jump(co, i - 1):
        return None
    return max(a / a0, a0 / a)


def bad_periods(co: Issuer, checks: list[dict]) -> dict[int, dict]:
    """{period: the check that spoils it}: a balance that does not close, lacks a
    total or slipped its units. The whole column carries the mark, whatever
    figure of it can still be calculated, and stays out of medians."""
    out: dict[int, dict] = {}
    for c in checks:
        if c['lvl'] == 'block' and c['y'] >= 0 and (c['row'] in ('bal', 'next') or c['code'] == 'assets_jump'):
            out.setdefault(c['y'], {'code': c['code'], 'args': c['args']})
    return out


def dq_checks(co: Issuer) -> list[dict]:
    """Statement checks per period (ТЗ «Где именно расходится»). Each check is
    {lvl, row, y, code, args}; the page words it, amounts in `args` are millions."""
    out, g, grid = [], co.g, co.grid

    def add(lvl, row, y, code, **args):
        out.append({'lvl': lvl, 'row': row, 'y': y, 'code': code, 'args': args})

    if co.kind == 'bank':
        checked = bank_checked(co)
        for i in range(grid['n']):
            a, liab, e = g('A', i), g('L', i), g('E', i)
            if a is None and g('NP', i) is None:
                if i != grid['ytd']:
                    add('info', 'have', i, 'no_report')
                continue
            if a is not None and liab is not None and e is not None:
                pc = _gap_pct(a, liab + e)
                if pc is None or pc > BALANCE_ERROR_PCT:
                    add('block', 'bal', i, 'bank_balance_gap', assets=a, sides=liab + e, pct=pc)
                elif pc > 0.5:
                    add('warn', 'bal', i, 'balance_drift', pct=pc)
            elif a is not None:
                add('block', 'bal', i, _unsettled_code(co, i) or 'bank_balance_total_missing')
            if checked[i]['bal'] and checked[i]['NL'] is None:
                add('warn', 'part', i, 'loans_unfilled')
            ds = (g('DD', i) or 0) + (g('SD', i) or 0) + (g('TD', i) or 0)
            dep = g('DEP', i)
            if _gt(dep, 0) and ds > 0 and _gt(_pctd(ds, dep), 5):
                add('warn', 'part', i, 'deposits_split', parts=ds, total=dep)
            if checked[i]['bal'] and checked[i]['GL'] is not None and checked[i]['IEA'] is None:
                add('warn', 'part', i, 'earning_assets_range')
            ii, np_, pbt = g('II', i), g('NP', i), g('PBT', i)
            if ii is not None and ii <= 0:
                add('block', 'pl', i, 'interest_income_nonpositive')
            elif ii is not None and not bank_pl_ok(co, i):
                add('block', 'jump', i, 'interest_income_units')
            if np_ is not None and pbt is not None and np_ > pbt * 1.02 and pbt > 0:
                add('warn', 'pl', i, 'profit_above_pretax')
            elif _pretax_below_net(filed(co, 'PBT', i), filed(co, 'NP', i)):
                add('block', 'pl', i, 'pretax_below_net', pretax=filed(co, 'PBT', i), net=filed(co, 'NP', i))
            if ii == 0 or np_ == 0:
                add('warn', 'zero', i, 'zero_for_empty')
            if times := assets_jump(co, i):
                add('block', 'jump', i, 'assets_jump', times=times)
        return _series_checks(co, out)
    for i in range(grid['n']):
        a, e, liab, r = g('F1400', i), g('F1480', i), g('F1770', i), g('F2010', i)
        if a is None and r is None and co.refusal('F2010', i) not in OWN_ARITHMETIC:
            if i != grid['ytd']:
                add('info', 'have', i, 'no_annual_report')
            continue
        if a is not None and e is not None and liab is not None:
            pc = _gap_pct(a, e + liab)
            if pc is None or pc > BALANCE_ERROR_PCT:
                add('block', 'bal', i, 'balance_gap', assets=a, sides=e + liab, pct=pc)
            elif pc > 0.5:
                add('warn', 'bal', i, 'balance_drift', pct=pc)
        elif a is not None:
            add('block', 'bal', i, _unsettled_code(co, i) or 'balance_total_missing')
        nc, ca = g('F1130', i), g('F1390', i)
        if _truthy(a) and nc is not None and nc > a * 1.01:
            add('block', 'bal', i, 'noncurrent_above_total', noncurrent=nc, assets=a)
        if _truthy(a) and nc is not None and ca is not None and _gt(_pctd(nc + ca, a), 1):
            add('warn', 'part', i, 'asset_sections', sections=nc + ca, assets=a)
        _form2_checks(co, i, add)
        if _pretax_below_net(filed(co, 'F2240', i), filed(co, 'F2270', i)):
            add('block', 'pl', i, 'pretax_below_net', pretax=filed(co, 'F2240', i), net=filed(co, 'F2270', i))
        for code in ('F2010', 'F1400'):
            v = g(code, i)
            neighbours = [x for x in (g(code, i - 1) if i > 0 else None, g(code, i + 1)) if _gt(x, 0)]
            if v == 0 and neighbours:
                add('warn', 'zero', i, 'revenue_zero' if code == 'F2010' else 'assets_zero')
        if times := assets_jump(co, i):
            add('block', 'jump', i, 'assets_jump', times=times)
        r0 = g('F2010', i - 1) if i > 0 and i != grid['ytd'] else None
        if _truthy(r) and _gt(r0, 0):
            ratio = r / r0
            if ratio > 8 or ratio < 1 / 8:
                add('warn', 'jump', i, 'revenue_jump', times=max(ratio, 1 / ratio))
    return _series_checks(co, out)


def _assets(co, i):
    return co.g('A' if co.kind == 'bank' else 'F1400', i)


def zero_gaps(co, code) -> list[tuple[list[int], int | None, int | None]]:
    """Runs of periods where the line is a nought that is a gap (audit.filed_lines)."""
    values = [bank_shown(co, code, i) if co.kind == 'bank' else co.g(code, i) for i in range(co.grid['n'])]
    return filed_lines.zero_runs(values, [_assets(co, i) for i in range(co.grid['n'])])


def _balance_shown(co, i) -> bool:
    """Whether the «Баланс» tab draws period i (issuer_view.balance_view)."""
    if co.kind == 'bank':
        return bank_checked(co)[i]['bal']
    return _truthy(co.g('F1400', i)) and not bad_bal(co, i)


def _series_checks(co: Issuer, out: list[dict]) -> list[dict]:
    """Checks across periods and against what the tabs draw (problem report
    20.12.2026 §4.4): a line at nought where the neighbouring reports fill it,
    and a period whose report was read but whose balance the «Баланс» tab
    leaves out."""
    n = co.grid['n']

    def add(lvl, row, y, code, **args):
        out.append({'lvl': lvl, 'row': row, 'y': y, 'code': code, 'args': args})

    def value(code, i):
        return bank_shown(co, code, i) if co.kind == 'bank' else co.g(code, i)

    for code in filed_lines.ZERO_GAP_LINES[co.kind]:
        for run, left, right in zero_gaps(co, code):
            for i in run:
                add('warn', 'zero', i, 'line_zero_gap', line=code,
                    before=value(code, left) if left is not None else None,
                    after=value(code, right) if right is not None else None)
    _refuted_balance_checks(co, out)
    explained = {c['y'] for c in out if c['row'] == 'bal' or (c['row'] == 'have' and c['code'] in ('no_report', 'no_annual_report'))}
    for i in range(n):
        if i in explained or _balance_shown(co, i):
            continue
        if any(row[i] is not None for row in co.d.values() if i < len(row)):
            add('warn', 'bal', i, _unsettled_code(co, i) or 'balance_not_shown')
    return out


def _unsettled_code(co, i) -> str | None:
    """The check's name for a balance left out because the filings are not alike."""
    return 'balance_filings_differ' if balance_differs(co, i) else 'balance_filing_unsound' if balance_differs(co, i, UNSETTLED) else None


# The balance totals per page and the form lines they are filed in.
BALANCE_TOTALS = {'bank': (('A', '14'), ('L', '25'), ('E', '30')),
                  'industry': (('F1400', '400'), ('F1770', '770'), ('F1480', '480'))}


def _refuted_balance_checks(co: Issuer, out: list[dict]) -> None:
    """A period whose balance totals the statement layer refuted, said with the
    amounts as filed (problem report 20.12.2026, review of §4.1).

    The tabs leave such a period out, as they must; without this the table
    could only say «баланс не прочитан» while the auditor, reading the same
    filing, said «не сходится на 7,1%». The filed totals are held to the same
    1% rule; a total refuted on other grounds is named with its amount.
    """
    if not co.w:
        return
    lines = BALANCE_TOTALS['bank' if co.kind == 'bank' else 'industry']
    for i in range(co.grid['n']):
        refuted = [line for code, line in lines if co.g(code, i) is None and co.w.get(code) and co.w[code][i] is not None]
        if not refuted:
            continue
        a, liab, e = (co.g(code, i) if co.g(code, i) is not None else (co.w.get(code) or [None] * (i + 1))[i]
                      for code, _ in lines)
        sides = liab + e if liab is not None and e is not None else None
        pct = _gap_pct(a, sides) if a is not None and sides is not None else None
        profit = co.g('NP' if co.kind == 'bank' else 'F2270', i)
        # OCBK, 9 months 2026: line 30 holds the period's net income, not the equity.
        equity_is_profit = bool(e and profit and abs(e - profit) <= 0.005 * abs(e))
        # The plain-total checks have nothing to compare for this period: this one replaces them.
        out[:] = [c for c in out if not (c['y'] == i and c['code'] in ('bank_balance_total_missing', 'balance_total_missing', 'balance_filings_differ', 'balance_filing_unsound'))]
        out.append({'lvl': 'block', 'row': 'bal', 'y': i, 'code': 'balance_refuted', 'args': {
            'assets': a, 'liabilities': liab, 'equity': e, 'sides': sides, 'pct': pct,
            'passive': None if co.kind == 'bank' else (co.w.get('F1780') or [None] * co.grid['n'])[i],
            'lines': [line for _, line in lines], 'refuted': refuted, 'equity_is_profit': equity_is_profit,
            'reasons': {line: (co.wr.get(code) or [None] * co.grid['n'])[i] for code, line in lines if line in refuted}}})
        # A period with a refuted total has a report: it is not «нет отчёта».
        out[:] = [c for c in out if not (c['y'] == i and c['row'] == 'have' and c['code'] in ('no_report', 'no_annual_report'))]


def dq_summary(co: Issuer) -> dict[str, int]:
    checks = dq_checks(co)
    return {'block': sum(c['lvl'] == 'block' for c in checks), 'warn': sum(c['lvl'] == 'warn' for c in checks)}
