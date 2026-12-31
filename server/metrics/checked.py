"""The checked statement lines laid over a stored report row.

`catalog_financials` keeps one figure per field and period as some reader once
took it: a bank's income before expenses as its profit (TNBN, UNVB 2025), single
sums as thousands (ALKB 2025), one currency's column of a balance split in two
(TNBN, September 2026). The catalogue reads the filing's own lines and checks
them. Every table that shows or divides a stored row asks here first, so a
figure and the ratios beside it cannot come from different readings.
"""
from __future__ import annotations

import logging
import math
from typing import Any

from server.catalog import issuer_model as m, issuer_twelve
from server.metrics.refused import end_of
from unified import status

logger = logging.getLogger(__name__)
# What a reader of stored rows asks a record for.
KEPT = ('checked', 'refused_lines', 'refused_ends', 'disputed', 'unsound')
THOUSANDS = 1000  # the record counts in millions of sum, a stored row in thousands
BALANCE = ('total_assets', 'total_liabilities', 'total_equity')
# The other lines of the same column: wrong with it, never on their own.
BESIDE = {'bank': {'cash': 'CASH', 'loan_portfolio': 'NL', 'customer_funds': 'DEP'}, 'industry': {'cash': 'F1320'}}
# A stored field and the line a check may refuse under it.
REFUSED = {'bank': {'NP': 'net_income', 'II': 'revenue', 'NI': 'noninterest_income'}, 'industry': {'F2270': 'net_income', 'F2010': 'revenue', 'F2030': 'gross_profit', 'F2100': 'operating_income',
                                                                                            'F2020': 'cost_of_sales', 'F2090': 'other_operating_income', 'F2240': 'profit_before_tax', 'F2250': 'income_tax', 'F2260': 'income_tax'}}
FLOWS = {'bank': {'net_income': 'NP', 'revenue': 'II'}, 'industry': {'net_income': 'F2270', 'revenue': 'F2010'}}
# The other half of a bank's total income (4е): laid only in a row that has the field.
OTHER_INCOME = {'noninterest_income': 'NI'}
# Corrected where a row holds them, never added: a form without a cost of sales has no gross profit.
SUBTOTALS = {'gross_profit': 'F2030', 'operating_income': 'F2100'}


def same(a: float, b: float) -> bool:
    return math.isclose(a, b, rel_tol=1e-6, abs_tol=1.5)


def lines_of(co: m.Issuer, raw: dict | None) -> dict[str, dict[str, float]]:
    """{balance day: {field: thousands}}: the full years and the latest report
    off the page's own columns, the other quarter ends by their balance alone.
    Only a balance that adds up is here."""
    out: dict[str, dict[str, float]] = {}
    kind = 'bank' if co.kind == 'bank' else 'industry'
    for i, key in enumerate(co.grid['keys']):
        day = f'{key}-12-31' if key.isdigit() else key.removeprefix('asof:')
        if kind == 'bank':
            held = m.bank_checked(co)[i]
            stands, balance, flows = held['bal'], (held['A'], held['L'], held['E']), m.bank_pl_ok(co, i)
            beside = {'cash': co.g('CASH', i), 'loan_portfolio': held['NL'], 'customer_funds': held['DEP']}
        else:
            stands, balance, flows = not m.bad_bal(co, i), tuple(co.g(c, i) for c in ('F1400', 'F1770', 'F1480')), True
            beside = {'cash': co.g('F1320', i)}
        row = {**(dict(zip(BALANCE, balance)) | beside if stands else {}),
               # Equity every filing gives alike stands though their totals differ (UTYK 2024).
               **({} if stands or not m.balance_differs(co, i, m.UNSETTLED) else {'total_equity': balance[2] if kind == 'bank' else co.g('F1480', i)}),
               **({field: co.g(code, i) for field, code in {**FLOWS[kind], **(SUBTOTALS if kind == 'industry' else OTHER_INCOME)}.items()} if flows else {})}
        out[day] = {k: v * THOUSANDS for k, v in row.items() if v is not None}
    for code, field in (('A', 'total_assets'), ('L', 'total_liabilities'), ('E', 'total_equity')):
        for day, value in ((raw or {}).get('points') or {}).get(code, {}).items():
            out.setdefault(day, {}).setdefault(field, value * THOUSANDS)
    return {day: row for day, row in out.items() if row}


def disputed_of(co: m.Issuer, reasons=frozenset({m.FILINGS_DIFFER})) -> dict[str, list[str]]:
    """{balance day: [stored fields]} whose line the page leaves out because the
    company's filings give different amounts: another table must not pick one of
    them (UTYK 2024: liabilities of 107 bn and 121 bn; its equity is the same in
    all, and stays). With `UNSOUND`, those whose one
    amount a filing leaves empty or contradicts by its own sums."""
    kind = 'bank' if co.kind == 'bank' else 'industry'
    names = {**dict(zip(m.BALANCE_LINES[kind], ('total_assets', 'total_liabilities', 'total_equity'))), **REFUSED[kind]}
    out: dict[str, list[str]] = {}
    for line, at in m.differing_lines(co, reasons).items():
        for i in at if line in names else ():
            key = co.grid['keys'][i]
            out.setdefault(f'{key}-12-31' if key.isdigit() else key.removeprefix('asof:'), []).append(names[line])
    return out


def refused_of(raw: dict | None, kind: str) -> dict[str, list[str]]:
    """{balance day: [stored fields]} whose own line a check of that report
    refused: the page shows a dash, and no ratio may be struck on the stored one."""
    names = REFUSED['bank' if kind == 'bank' else 'industry']
    found = {(f'{key}-12-31' if len(key) == 4 else key): list(dict.fromkeys(names[line] for line in lines if line in names))
             for key, lines in ((raw or {}).get('held') or {}).items()}
    return {day: fields for day, fields in found.items() if fields}


def refuses_line(record: dict | None, field: str, *days: str) -> bool:
    return any(field in (((record or {}).get('refused_lines') or {}).get(day) or ()) for day in days)


def why_refused(record: dict | None, field: str, *days: str) -> str:
    """'filings' where the company's own filings differ on the line, 'unsound'
    where one of them does not bear it out, else 'line'."""
    return next((word for word, kind in (('filings', 'disputed'), ('unsound', 'unsound'))
                 if any(field in (((record or {}).get(kind) or {}).get(day) or ()) for day in days)), 'line')


def why_no_return(record: dict | None, end: str) -> str | None:
    """Why no page strikes a return of the year ending on `end`: the catalogue
    has no ratio of it, and leaves a total of its balance out. A year it merely
    lacks is not such a one (UZAL's ROE of 2025 stood beside its dash)."""
    lines = [] if ((record or {}).get('years') or {}).get(end[:4]) else [f for f in BALANCE if refuses_line(record, f, end)]
    words = {why_refused(record, f, end) for f in lines}
    return next((word for word in ('filings', 'unsound', 'line') if word in words), None)


def years_of(co: m.Issuer, raw: dict | None = None) -> dict[str, dict[str, dict]]:
    """{full year: {indicator: judged}}: the catalogue's history under ТЗ §5."""
    kind = 'bank' if co.kind == 'bank' else 'industry'
    codes, held = issuer_twelve.metrics.METRICS[kind], (raw or {}).get('held') or {}
    differ, unsound = ({key for i, key in enumerate(co.grid['keys']) if m.balance_differs(co, i, {reason})} for reason in (m.FILINGS_DIFFER, m.UNSOUND))

    def refuted(year, k, row):
        if row.get(k) is not None:
            return None
        if set(held.get(str(year)) or ()) & set(issuer_twelve.READS[kind][k]):
            return 'line'
        return None if k not in issuer_twelve.ON_BALANCE else 'filings' if str(year) in differ else 'unsound' if str(year) in unsound else None
    return {str(year): {k: status.judge(k, row.get(k), refuted=refuted(year, k, row), negative_equity=k == 'roe' and status.equity_below(row.get('eq', row.get('E')), None)) for k in codes}
            for year, row in issuer_twelve.years_of(co).items() if any(v is not None for v in row.values())}


# The ratios of one day's balance and the filed lines each is struck on. The page strikes them itself
# (issuer_model.history), so the record holds them only for a report that gives none.
OF_DAY = {'bank': {'er': ('E', 'A'), 'de': ('L', 'E'), 'ldr': ('NL', 'DEP'), 'dsh': ('DEP', 'L'), 'tdsh': ('TD', 'DEP'), 'liq': ('CASH', 'CBU', 'IB', 'A'), 'iea': ('A',), 'res': ('RES',)},
          'industry': {'er': ('F1480', 'F1400'), 'de': ('F1770', 'F1480'), 'cr': ('F1390', 'F1600')}}


def day_ratios(co: m.Issuer, rec: dict) -> dict[str, dict]:
    """{'refused': {ratio: 'balance' or 'line'}, 'years': {full year: {ratio: value}}}:
    the balance ratios the latest report leaves empty because a check refused
    its balance or their own line, and those of the full years to stand instead.
    Empty where nothing is refused."""
    hist, i = m.full_history(co), co.grid['ytd'] if co.grid['ytd'] >= 0 else co.grid['n'] - 1
    codes, held = OF_DAY['bank' if co.kind == 'bank' else 'industry'], m.held_lines(co)

    def of(code, j):
        return m.debt_to_equity(co, j) if code == 'de' else hist[j].get(code)

    def why(code, lines):
        if of(code, i) is not None or code in ('er', 'de') and rec.get('equity_below') is True:  # its own words stand: «Отрицательный капитал»
            return None
        return 'balance' if rec.get('balance_refused') else 'line' if any(i in held.get(line, ()) for line in lines) else None
    refused = {code: word for code, lines in codes.items() if (word := why(code, lines))} if hist else {}
    if not refused:
        return {}
    return {'refused': refused, 'years': {key: {code: v for code in refused if (v := of(code, j)) is not None} for j, key in enumerate(co.grid['keys']) if key.isdigit()}}


def differing(row: dict[str, Any], record: dict | None, day: str | None) -> dict[str, float | None]:
    """What the checked lines of `day` change in a stored row, thousands."""
    held = ((record or {}).get('checked') or {}).get(day) or {}
    kind = 'bank' if (record or {}).get('kind') == 'bank' else 'industry'
    out = {k: held[k] for k in (*BALANCE, *FLOWS[kind]) if held.get(k) is not None and (row.get(k) is None or not same(float(row[k]), held[k]))}
    out.update({k: held[k] for k in OTHER_INCOME if k in row and held.get(k) is not None and (row[k] is None or not same(float(row[k]), held[k]))})
    out.update({k: held[k] for k in SUBTOTALS if held.get(k) is not None and row.get(k) is not None and not same(float(row[k]), held[k])})
    for field in ((record or {}).get('refused_lines') or {}).get(day) or ():
        if row.get(field) is not None:
            out[field] = None
    if any(k in out and row.get(k) is not None for k in BALANCE):
        out.update({k: held.get(k) for k in BESIDE[kind] if row.get(k) is not None and (held.get(k) is None or not same(float(row[k]), held[k]))})
    return out


def settle(row: dict[str, Any], record: dict | None, day: str | None) -> dict[str, Any]:
    """The stored row with its checked lines; the row itself where they agree."""
    changed = differing(row, record, day)
    return {**row, **changed} if changed else row


def series(rows: dict[str, dict], record: dict | None) -> dict[str, dict]:
    """The same for {«2025» or «2026Q3»: row}."""
    return {period: settle(row, record, end_of(period)) for period, row in rows.items()} if record else rows


def market_row(row: dict[str, Any] | None, record: dict | None) -> dict[str, Any] | None:
    """The market's row, whose balance is a part of its own, with its companions."""
    if not record or not row:
        return row
    from unified.periods import row_end
    out = dict(row)
    for part in ('annual', 'prior'):
        if row.get(part):
            out[part] = market_row(row[part], record)
    end = row_end(row)
    balance = row.get('balance') or {}
    flat = {**row, 'total_assets': row.get('total_assets', balance.get('assets_end')), 'total_equity': row.get('total_equity', balance.get('equity_end'))}
    changed = differing(flat, record, end.isoformat() if end else None)
    out.update({k: v for k, v in changed.items() if k in row})
    if row.get('field_periods'):  # a line laid from the row's own report is not of another period any more
        out['field_periods'] = {k: v for k, v in row['field_periods'].items() if changed.get(k) is None}
    if balance:
        out['balance'] = {**balance, **{name: changed[k] for name, k in (('assets_end', 'total_assets'), ('equity_end', 'total_equity')) if k in changed}}
    return out


_read = _held = None  # set by `provide`
_given = False  # a worker's own records: see `provide`


def provide(read, held, *, given: bool = False) -> None:
    """`server.metrics.base` hands its readers over when it is loaded: it stands
    on the statement readers that ask here, so it cannot be imported from here.

    `given`: a worker process has the records in hand. They stay when a task's
    module loads `base` after that, or the worker would read every filing."""
    global _read, _held, _given
    if given or not _given:
        _read, _held, _given = read, held, given


def handed(records: dict[str, dict]) -> dict[str, dict]:
    """What a worker process needs of the records: it holds none, and would read every filing to make them."""
    return {t: {k: r.get(k) for k in ('kind', *KEPT)} for t, r in records.items()}


def record_for(ticker: str) -> dict | None:
    """The issuer's record for a reader that holds none; None under the old
    calculation, and where the records cannot be made: the row then stands as stored."""
    if _read is None:
        logger.error('no records in this process: %s is read as stored', ticker)
        return None
    try:
        return _read().get(ticker)
    except Exception:  # noqa: BLE001 — a report is still made of what is stored
        logger.exception('checked lines unavailable for %s', ticker)
        return None


def lines_at_hand(ticker: str) -> dict | None:
    """The checked and the refused lines without waiting: names, for an answer that is kept, what it was made of."""
    record = ((_held() if _held else None) or {}).get(ticker)
    return {k: record.get(k) for k in KEPT} if record else None
