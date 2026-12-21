"""The arithmetic of an issuer's own filing, checked as filed.

An issuer's report states most figures twice: a total and the lines it is the
sum of, a net amount and the gross and reserve it is made of, a closing column
and an opening one. When the two disagree the error is the issuer's, and the
site must say so in its data check rather than quietly pick one of them
(UZStock problem report 20.12.2026, section 6: Trastbank's nine months of 2026
list asset lines 161.8 bn above their own total, add the investment reserve
instead of subtracting it, file gross loans as 0 with the amount in the header
line, leave the opening column empty and total its interest expense 1.0 bn
above its lines).

Nothing here changes a figure. Every finding names the report, the column,
the line and both amounts, and is shown as the issuer's error beside figures
published exactly as filed.

Two kinds of arithmetic are read:

* the bank forms' (BANK_BS, BANK_PL), which print no formulas — the sums below
  are the form's own structure (line 14 is lines 1–13 at their net amounts,
  line 2л is 2е + 2к, …);
* every other form's printed formulas, read from the row labels
  («Денежные средства, всего (стр.330+340+350+360)»), so a form version with
  other line numbers carries its own arithmetic.

What counts as a disagreement (`MATERIAL`, measured on the 159 NSBU filings of
the local catalogue copy, 2026-12-21): amounts are whole thousands of sum, so a
total may miss its lines by a thousand per line; beyond that, a gap must exceed
a millionth of the filing's total assets. Below it sit slips of a single
thousand-sum digit at the largest issuers and the trace of an issuer totalling
its header line instead of the net line (ALKB 2024: 251 thousand of 23.3
trillion, 1·10⁻⁸); every gap the report names is far above it — M K Leasing's
5 m sum in line 320, Trastbank's 1.0 bn in line 2л (4·10⁻⁵ of its assets) and
161.8 bn in line 14. A filing whose balance was not read has no scale and is
not judged.
"""
from __future__ import annotations

import logging
import re
from typing import Any, Iterable

from financial_analysis.balance_subtotals import label_formula

logger = logging.getLogger(__name__)

THOUSAND_TO_MILLION = 1e-3
ROUNDING = 1.0        # thousand sum per line of a sum
MATERIAL = 1e-6       # of the filing's total assets
BALANCE_FORMS = ('BANK_BS', 'F1', 'INSURANCE_BS')
COLUMNS = ('current', 'previous')
# The total-assets line of each balance form, the scale every gap is measured on.
TOTAL_ASSETS = {'BANK_BS': '14', 'F1': '400', 'INSURANCE_BS': '400'}


def _terms(*codes, sign=1):
    return tuple((sign, c) for c in codes)


# A bank's asset groups: (header line, gross lines, reserve, net line). The net
# amount of a group is its net line; banks that leave it empty file the net in
# the header line instead, and line 14 is read with whichever they filled.
GROUPS = (
    ('4', ('4а', '4б'), '4в', '4г'),
    ('5', ('5а',), '5б', '5в'),
    ('7', ('7а', '7б'), '7в', '7г'),
    ('8', ('8а',), '8б', '8в'),
    ('12', ('12а', '12б'), '12в', '12г'),
)

# The bank forms' sums: (form, total, ((sign, line), …)). «net:4» is group 4's
# net amount. A minus line («Минус: оценка возможных убытков») is accepted with
# either sign as filed, because banks write it both ways.
BANK_SUMS = (
    ('BANK_BS', '14', _terms('1', '2', '3', 'net:4', 'net:5', '6', 'net:7', 'net:8', '9', '10', '11', 'net:12', '13')),
    ('BANK_BS', '25', _terms(*(str(n) for n in range(15, 25)))),
    ('BANK_BS', '26', _terms('26а', '26б')),
    ('BANK_BS', '28', _terms('28а', '28б', '28в')),
    ('BANK_BS', '30', _terms('26', '27', '28', '29')),
    ('BANK_PL', '1л', _terms('1а', '1б', '1в', '1г', '1д', '1е', '1ж', '1з', '1и', '1к')),
    ('BANK_PL', '2е', _terms('2а', '2б', '2в', '2г', '2д')),
    ('BANK_PL', '2к', _terms('2ж', '2з', '2и')),
    ('BANK_PL', '2л', _terms('2е', '2к')),
    ('BANK_PL', '3', _terms('1л') + _terms('2л', sign=-1)),
    ('BANK_PL', '3б', _terms('3') + _terms('3а', sign=-1)),
    ('BANK_PL', '4е', _terms('4а', '4б', '4в', '4г', '4д')),
    ('BANK_PL', '5е', _terms('5а', '5б', '5в', '5г', '5д')),
    ('BANK_PL', '6', _terms('3б', '4е') + _terms('5е', sign=-1)),
    ('BANK_PL', '7з', _terms('7а', '7б', '7в', '7г', '7д', '7е', '7ж')),
    ('BANK_PL', '9', _terms('6') + _terms('7з', '8', sign=-1)),
    ('BANK_PL', '10', _terms('9') + _terms('9а', sign=-1)),
    ('BANK_PL', '11', _terms('10', '10а', '10б')),
)


def _num(cell) -> float | None:
    if not isinstance(cell, dict):
        return None
    value = cell.get('value')
    if value is None:
        value = cell.get('raw_value')
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number else None


def _code(row) -> str:
    return str(row.get('source_code') or '').strip().lower().replace(' ', '')


def _tables(doc) -> dict[str, dict[str, dict[str, Any]]]:
    """{form: {line: row}} of one filing; the first row of a line wins."""
    out: dict[str, dict[str, dict[str, Any]]] = {}
    for row in doc.get('rows') or []:
        form, code = row.get('source_form'), _code(row)
        if form and code:
            out.setdefault(form, {}).setdefault(code, row)
    return out


def _value(rows, code, column):
    if code.startswith('net:'):
        return _group_net(rows, code[4:], column)
    row = rows.get(code)
    return _num(row.get(column)) if row else None


def _group(header):
    return next(g for g in GROUPS if g[0] == header)


def _group_net(rows, header, column):
    """A group's net amount as filed: the net line, else the header line, else 0."""
    _, _, _, net_line = _group(header)
    net, head = _value(rows, net_line, column), _value(rows, header, column)
    if net is None and head is None:
        return None
    return net or head or 0.0


def _sum(rows, terms, column, absolute_minus=False):
    """The terms' sum, or None when any line is missing from the filing."""
    total = 0.0
    for sign, code in terms:
        value = _value(rows, code, column)
        if value is None:
            return None
        total += sign * (abs(value) if absolute_minus and sign < 0 else value)
    return total


def _finding(code, form, column, line, **args):
    return {'code': code, 'form': form, 'col': column, 'line': line, **args}


def _material(gap, lines, scale):
    return abs(gap) > max(ROUNDING * lines, MATERIAL * abs(scale or 0))


def _shown(code):
    return code[4:] if code.startswith('net:') else code


def _check_sums(form, rows, sums, column, scale):
    for _, total_line, terms in sums:
        filed = _value(rows, total_line, column)
        if filed is None:
            continue
        as_filed = _sum(rows, terms, column)
        if as_filed is None or not _material(filed - as_filed, len(terms), scale):
            continue
        # A minus line is written both ways: «Минус: оценка убытков» as a positive
        # amount, an expense on form 2 as a negative one. Taken off by its size,
        # it is the same arithmetic — and the reading shown to the reader.
        computed = _sum(rows, terms, column, absolute_minus=True)
        if not _material(filed - computed, len(terms), scale):
            continue
        # Lines left at nought under a filled total are a skipped detail, not a
        # contradiction (an issuer who files only the total).
        if all(not _value(rows, code, column) for _, code in terms):
            continue
        yield _finding('filing_sum', form, column, total_line,
                       parts=[_shown(c) if s > 0 else f'-{_shown(c)}' for s, c in terms], filed=filed, computed=computed)


def _check_groups(rows, column, scale):
    """Net = gross − reserve inside each asset group; the reserve's sign as filed
    does not matter, a reserve added to the gross does."""
    for header, gross_lines, reserve_line, net_line in GROUPS:
        net, reserve, head = _value(rows, net_line, column), _value(rows, reserve_line, column), _value(rows, header, column)
        grosses = [_value(rows, g, column) for g in gross_lines]
        gross = sum(g or 0 for g in grosses)
        # A gross of a few hundredths (SQBN 2025 line 7б: −0.03) is nought.
        nought = abs(gross) <= ROUNDING * len(gross_lines)
        if nought and head and net:
            # The gross lines at nought while the amount sits in the header line.
            yield _finding('filing_gross_in_header', 'BANK_BS', column, gross_lines[0], header=header,
                           header_value=head, filed=0.0)
            continue
        if not net or nought or reserve is None:
            continue
        expected = gross - abs(reserve)
        lines = len(gross_lines) + 1
        if not _material(net - expected, lines, scale):
            continue
        args = dict(gross_lines=list(gross_lines), reserve_line=reserve_line, filed=net, computed=expected)
        if reserve and not _material(net - (gross + abs(reserve)), lines, scale):
            yield _finding('filing_reserve_added', 'BANK_BS', column, net_line, reserve=abs(reserve), **args)
        else:
            yield _finding('filing_net', 'BANK_BS', column, net_line, **args)


def _check_opening_column(form, rows):
    """An opening («на начало периода») column the issuer filed at nought.

    Only a column that was read counts: a bank's annual form comes without one
    (every cell `missing`), which is the form, not the issuer. Of the 17 banks'
    nine-month 2026 reports, 4 file the column as zeros on every line.
    """
    filled = [r for r in rows.values() if _num(r.get('current'))]
    if len(filled) < 5:
        return
    opening = [r.get('previous') for r in rows.values() if isinstance(r.get('previous'), dict)]
    read = [cell for cell in opening if cell.get('quality') == 'valid']
    if read and len(read) == len(opening) and all(not _num(cell) for cell in read):
        yield _finding('filing_opening_empty', form, 'previous', None, lines=len(filled))


def _formulas(rows) -> dict[str, tuple]:
    out = {}
    for code, row in rows.items():
        terms = label_formula(row.get('raw_label'))
        if terms:
            out[code] = tuple((sign, part[1:]) for sign, part in terms)
    return out


def check_filing(doc) -> list[dict[str, Any]]:
    """Every disagreement of one filing with its own arithmetic (amounts in thousands)."""
    out: list[dict[str, Any]] = []
    tables = _tables(doc)
    balance = next((tables[f] for f in BALANCE_FORMS if f in tables), {})
    balance_form = next((f for f in BALANCE_FORMS if f in tables), None)
    for form, rows in tables.items():
        if form in BALANCE_FORMS:
            out.extend(_check_opening_column(form, rows))
        opening_empty = any(f['code'] == 'filing_opening_empty' and f['form'] == form for f in out)
        for column in COLUMNS:
            if column == 'previous' and (opening_empty or not any('previous' in r for r in rows.values())):
                continue
            # Every gap of a column is measured against that column's total
            # assets; a filing whose balance was not read has no scale to judge
            # a gap by (SQBN 2024 filed its income in single sums), so its
            # arithmetic is left alone.
            scale = _value(balance, TOTAL_ASSETS.get(balance_form, ''), column) if balance_form else None
            if not scale:
                continue
            if form in ('BANK_BS', 'BANK_PL'):
                out.extend(_check_sums(form, rows, [s for s in BANK_SUMS if s[0] == form], column, scale))
                if form == 'BANK_BS':
                    out.extend(_check_groups(rows, column, scale))
            else:
                sums = [(form, total, terms) for total, terms in _formulas(rows).items()]
                out.extend(_check_sums(form, rows, sums, column, scale))
    return out


def slot_of(doc) -> str | None:
    """The page's period key of a filing: '2025' for a year end, 'asof:<date>' otherwise."""
    end = str(doc.get('period_end') or '')
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', end):
        return None
    return end[:4] if end.endswith('-12-31') else f'asof:{end}'


_MONEY = ('filed', 'computed', 'reserve', 'header_value')


def dq_entries(grid, docs: Iterable[dict]) -> list[dict[str, Any]]:
    """The filings' findings as the page's statement checks.

    Row «filing», attributed to the issuer (`src`), always a warning: the
    figures are published as filed. `y` is the period's column on the page, or
    -1 for a report outside it (a year before the grid, an earlier interim);
    `args.period` names the report either way. Amounts are millions.
    """
    out = []
    for doc in docs:
        slot = slot_of(doc)
        if slot is None:
            continue
        y = grid['index'].get(slot, -1)
        for f in check_filing(doc):
            args = {k: v for k, v in f.items() if k != 'code'}
            for key in _MONEY:
                if isinstance(args.get(key), (int, float)):
                    args[key] = args[key] * THOUSAND_TO_MILLION
            if args.get('filed') is not None and args.get('computed') is not None:
                args['diff'] = args['filed'] - args['computed']
            args['period'] = slot
            out.append({'lvl': 'warn', 'row': 'filing', 'y': y, 'code': f['code'], 'src': 'issuer', 'args': args})
    return out


def issuer_docs(ticker: str) -> list[dict]:
    """The issuer's current NSBU separate filings, as stored."""
    from catalogue.storage import get_catalog_conn
    from financial_columns import source_store

    c = get_catalog_conn()
    try:
        row = c.execute('SELECT org_id FROM catalog_companies WHERE ticker=?', (ticker.upper(),)).fetchone()
    finally:
        c.close()
    issuer_id = str(row['org_id']) if row and row['org_id'] else f'ticker:{ticker.upper()}'
    return source_store.read(issuer_id, standard='NSBU', scope='separate')


def for_issuer(ticker: str, grid) -> list[dict[str, Any]]:
    """`dq_entries` of the issuer's stored filings; an unreadable store adds nothing."""
    try:
        return dq_entries(grid, issuer_docs(ticker))
    except Exception:  # noqa: BLE001 — the page must survive a broken filing store
        logger.exception("filing checks unavailable for %s", ticker)
        return []
