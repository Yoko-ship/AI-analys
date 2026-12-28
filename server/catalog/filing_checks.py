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

from audit.filed_lines import TOLERANCE, TOTALS, unread_years, year_closes
from financial_analysis.balance_subtotals import label_formula
from financial_columns.registry import NSBU

logger = logging.getLogger(__name__)

THOUSAND_TO_MILLION = 1e-3
ROUNDING = 1.0        # thousand sum per line of a sum
MATERIAL = 1e-6       # of the filing's total assets
BALANCE_FORMS = ('BANK_BS', 'F1', 'INSURANCE_BS')
COLUMNS = ('current', 'previous')


def _line_of(form, metric):
    return next((code for code, name in NSBU.get(form, {}).items() if name == metric), None)


# The total-assets line of each balance form, the scale every gap is measured
# on, as the form registry names it. A hand-written table said 400 for the
# insurer's balance, whose total is line 490: line 400 is a part of its
# receivables, mostly nought, so no insurer's arithmetic was ever judged.
TOTAL_ASSETS = {form: _line_of(form, 'total_assets') for form in BALANCE_FORMS}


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


# A catch-all line of an income statement — «прочие …», the registry's
# other_* lines — names no account and has no breakdown on the form: what it
# holds is not disclosed. It is worth a note when it is a large share of its
# total: more than half of the printed sum it is a part of (it is then larger
# than every named line together), or, for other income that is no part of a
# sum (form 2's line 090), a tenth of revenue. Below 1% of the filing's total
# assets the line is too small to matter.
#
# Measured on the 111 non-bank filings of the local catalogue copy
# (2026-12-21; current column, 50 issuers): the note falls on 81 lines in 67
# filings of 31 issuers — 53 of them form 2's line 070 «Прочие операционные
# расходы», which holds more than half of the period's expenses in most
# filings. The report's two cases sit inside: Biokimyo's 070 at 65% of its
# line 040, M K Leasing's 090 at 11% of revenue. Balance-sheet «прочие» lines
# print their account («(4800)») and are not judged.
#
# A bank's income statement prints no formulas: its other non-interest income
# and expense (4д, 5д) are parts of the form's own sums 4е and 5е (BANK_SUMS)
# and are judged by the same share. On the same copy the note falls on 4д in
# 5 of 64 bank filings of 3 banks (SQBN's nine months of 2026: 9 553 of
# 11 913 bn, 80%; AGBA 2024, 2025 and 2026; IPTB 2025) and never on 5д. The
# other interest lines are left out: 2и, within 2к (interest on borrowings),
# is over half of it in 31 of the 64 filings of 12 banks, so a note there
# would sit on nearly every bank and single none out.
BANK_CATCH_ALL = {'BANK_PL': {'4д', '5д'}}
CATCH_ALL_TOTAL_SHARE = 0.5
CATCH_ALL_REVENUE_SHARE = 0.1
CATCH_ALL_MATERIAL = 0.01
INCOME_FORMS = {**{form: next(_line_of(form, name) for name in ('revenue', 'net_insurance_revenue') if _line_of(form, name))
                   for form in ('F2', 'INSURANCE_PL')}, 'BANK_PL': None}


def check_disclosure(doc) -> list[dict[str, Any]]:
    """Catch-all lines of the filing's income statement that hold a large share
    of their total (amounts in thousands, `pct` a percentage). A disclosure
    note, not an arithmetic error."""
    tables = _tables(doc)
    balance_form = next((f for f in BALANCE_FORMS if f in tables), None)
    # The filing's total assets, from the column that holds them: SQBN's nine
    # months of 2026 file the period's balance in the second column and
    # nought in the first.
    scale = next((v for column in COLUMNS
                  if (v := _value(tables[balance_form], TOTAL_ASSETS.get(balance_form, ''), column))),
                 None) if balance_form else None
    if not scale:
        return []
    out = []
    for form, revenue_line in INCOME_FORMS.items():
        rows = tables.get(form)
        if not rows:
            continue
        formulas = {**_formulas(rows), **{total: terms for f, total, terms in BANK_SUMS if f == form}}
        for code in rows:
            metric = NSBU.get(form, {}).get(code) or ''
            if not metric.startswith('other_') or code in formulas or code not in BANK_CATCH_ALL.get(form, {code}):
                continue
            value = _value(rows, code, 'current')
            if not value or abs(value) < CATCH_ALL_MATERIAL * abs(scale):
                continue
            # The printed sum the line is a part of, every term added.
            parent = next((total for total, terms in formulas.items()
                           if (1, code) in terms and all(sign > 0 for sign, _ in terms)), None)
            if parent:
                total, bound = parent, CATCH_ALL_TOTAL_SHARE
            elif metric.endswith('_income') and revenue_line:
                total, bound = revenue_line, CATCH_ALL_REVENUE_SHARE
            else:
                continue
            base = _value(rows, total, 'current')
            if not base or abs(value) < bound * abs(base):
                continue
            out.append(_finding('filing_catch_all', form, 'current', code, total=total, filed=value, base=base,
                                pct=abs(value) / abs(base) * 100, metric=metric,
                                total_metric=NSBU.get(form, {}).get(total)))
    return out


_MONEY = ('filed', 'computed', 'reserve', 'header_value', 'base')


def _left_as_closing(doc):
    """A bank filing whose balance stands in the left column, read as the
    statement layer reads it: that column is the period's own and there is no
    opening one (observations.closing_in_left_column)."""
    rows = [{**{k: v for k, v in r.items() if k != 'previous'}, 'current': r.get('previous')}
            if r.get('source_form') == 'BANK_BS' else r for r in doc.get('rows') or []]
    return {**doc, 'rows': rows}


def _rounding(finding) -> bool:
    """A gap below a thousandth of the amounts it is between is how the report
    was rounded, not an error to show (CBSK: 95 records, some of 0 and 0.02 bn)."""
    filed, computed = finding.get('filed'), finding.get('computed')
    return filed is not None and computed is not None and abs(filed - computed) < TOLERANCE * max(abs(filed), abs(computed))


def neighbour_entries(grid, docs: Iterable[dict]) -> list[dict[str, Any]]:
    """The reports held to each other, as the page's checks (row «next»): a
    year whose close the next year's reports contradict. A whole statement
    that slipped its units is an error; restated totals are a note. And a
    report that is there without its figures (row «have»)."""
    out, docs = [], list(docs)
    for x in year_closes(docs):
        y = grid['index'].get(x['year'], -1)
        totals = {line: n for n, line in enumerate(line for kind in TOTALS.values() for line in kind)}
        lines = [line for line in x['lines'] if (line['factor'] == x['factor'] if x['factor'] else line['line'] in totals)]
        if y < 0 or not lines:
            continue
        lead = min(lines, key=lambda line: totals.get(line['line'], len(totals)))
        out.append({'lvl': 'block' if x['factor'] else 'info', 'row': 'next', 'y': y, 'src': 'site',
                    'code': 'close_shifted' if x['factor'] else 'close_restated',
                    'args': {'line': lead['line'].split(':', 1)[1], 'name': lead['label'], 'filed': lead['filed'] * THOUSAND_TO_MILLION,
                             'agreed': lead['agreed'] * THOUSAND_TO_MILLION, 'reports': len(lead['reports']), 'count': len(lines),
                             'factor': x['factor'], 'period': x['year']}})
    for end in unread_years(docs):
        y = grid['index'].get(slot_of({'period_end': end}), -1)
        if y >= 0:
            out.append({'lvl': 'warn', 'row': 'have', 'y': y, 'src': 'site', 'code': 'report_unreadable', 'args': {}})
    return out


def as_read(docs: Iterable[dict]) -> list[tuple[str, dict]]:
    """(slot, filing) of every dated filing, a bank's balance in its left column
    read as the period's own."""
    docs = list(docs)
    try:
        from financial_columns.observations import closing_in_left_column
        left = closing_in_left_column(docs)
    except Exception:  # noqa: BLE001 — the checks must survive a filing the reader cannot date
        logger.exception("filing checks: bank balance columns not dated")
        left = set()
    return [(slot, _left_as_closing(doc) if doc.get('period_end') in left else doc) for doc in docs if (slot := slot_of(doc)) is not None]


def dq_entries(grid, docs: Iterable[dict]) -> list[dict[str, Any]]:
    """The filings' findings as the page's statement checks.

    Row «filing», attributed to the issuer (`src`): an arithmetic error is a
    warning, the figures being published as filed; a catch-all line that hides
    most of its total is a note («info»), not an error. `y` is the period's
    column on the page, or -1 for a report outside it (a year before the grid,
    an earlier interim); `args.period` names the report either way. Amounts
    are millions.
    """
    out = []
    for slot, doc in as_read(docs):
        y = grid['index'].get(slot, -1)
        for lvl, found in (('warn', check_filing(doc)), ('info', check_disclosure(doc))):
            for f in found:
                if _rounding(f):
                    continue
                args = {k: v for k, v in f.items() if k != 'code'}
                for key in _MONEY:
                    if isinstance(args.get(key), (int, float)):
                        args[key] = args[key] * THOUSAND_TO_MILLION
                if args.get('filed') is not None and args.get('computed') is not None:
                    args['diff'] = args['filed'] - args['computed']
                args['period'] = slot
                out.append({'lvl': lvl, 'row': 'filing', 'y': y, 'code': f['code'], 'src': 'issuer', 'args': args})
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
        docs = issuer_docs(ticker)
        return dq_entries(grid, docs) + neighbour_entries(grid, docs)
    except Exception:  # noqa: BLE001 — the page must survive a broken filing store
        logger.exception("filing checks unavailable for %s", ticker)
        return []
