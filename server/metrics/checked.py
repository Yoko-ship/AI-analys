"""The checked statement lines laid over a stored report row.

`catalog_financials` keeps one figure per field and period as some reader once
took it: a bank's income before expenses as its profit (TNBN, UNVB 2025), single
sums as thousands (ALKB 2025), one currency's column of a balance split in two
(TNBN, September 2026). The catalogue reads the filing's own lines and checks
them. Every table that shows or divides a stored row asks here first, so a
figure and the ratios beside it cannot come from different readings.
"""
from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
import logging
import math
from typing import Any

from server.catalog import issuer_model as m, issuer_twelve
from server.metrics.refused import end_of
from unified import status

logger = logging.getLogger(__name__)
# Records given to a job in another process, which holds none and would read every filing to make them.
_handed: ContextVar[dict | None] = ContextVar('handed_records', default=None)
THOUSANDS = 1000  # the record counts in millions of sum, a stored row in thousands
BALANCE = ('total_assets', 'total_liabilities', 'total_equity')
# The other lines of the same column: wrong with it, never on their own.
BESIDE = {'bank': {'cash': 'CASH', 'loan_portfolio': 'NL', 'customer_funds': 'DEP'}, 'industry': {'cash': 'F1320'}}
FLOWS = {'bank': {'net_income': 'NP', 'revenue': 'II'}, 'industry': {'net_income': 'F2270', 'revenue': 'F2010'}}


def _same(a: float, b: float) -> bool:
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
               **({field: co.g(code, i) for field, code in FLOWS[kind].items()} if flows else {})}
        out[day] = {k: v * THOUSANDS for k, v in row.items() if v is not None}
    for code, field in (('A', 'total_assets'), ('L', 'total_liabilities'), ('E', 'total_equity')):
        for day, value in ((raw or {}).get('points') or {}).get(code, {}).items():
            out.setdefault(day, {}).setdefault(field, value * THOUSANDS)
    return {day: row for day, row in out.items() if row}


def years_of(co: m.Issuer) -> dict[str, dict[str, dict]]:
    """{full year: {indicator: judged}}: the catalogue's history under ТЗ §5."""
    codes = issuer_twelve.metrics.METRICS['bank' if co.kind == 'bank' else 'industry']
    return {str(year): {k: status.judge(k, row.get(k), negative_equity=k == 'roe' and status.equity_below(row.get('eq', row.get('E')), None)) for k in codes}
            for year, row in issuer_twelve.years_of(co).items() if any(v is not None for v in row.values())}


def differing(row: dict[str, Any], record: dict | None, day: str | None) -> dict[str, float | None]:
    """What the checked lines of `day` change in a stored row, thousands."""
    held = ((record or {}).get('checked') or {}).get(day) or {}
    kind = 'bank' if (record or {}).get('kind') == 'bank' else 'industry'
    out = {k: held[k] for k in (*BALANCE, *FLOWS[kind]) if held.get(k) is not None and (row.get(k) is None or not _same(float(row[k]), held[k]))}
    if any(k in out and row.get(k) is not None for k in BALANCE):
        out.update({k: held.get(k) for k in BESIDE[kind] if row.get(k) is not None and (held.get(k) is None or not _same(float(row[k]), held[k]))})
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
    if balance:
        out['balance'] = {**balance, **{name: changed[k] for name, k in (('assets_end', 'total_assets'), ('equity_end', 'total_equity')) if k in changed}}
    return out


@contextmanager
def handed(records: dict[str, dict | None]):
    token = _handed.set(records)
    try:
        yield
    finally:
        _handed.reset(token)


_read = _held = None  # set by `provide`


def provide(read, held) -> None:
    """`server.metrics.base` hands its readers over when it is loaded: it stands
    on the statement readers that ask here, so it cannot be imported from here."""
    global _read, _held
    _read, _held = read, held


def record_for(ticker: str) -> dict | None:
    """The issuer's record for a reader that holds none; None under the old
    calculation, and where the records cannot be made: the row then stands as stored."""
    if (given := _handed.get()) is not None:
        return given.get(ticker)
    if _read is None:
        logger.error('no records in this process: %s is read as stored', ticker)
        return None
    try:
        return _read().get(ticker)
    except Exception:  # noqa: BLE001 — a report is still made of what is stored
        logger.exception('checked lines unavailable for %s', ticker)
        return None


def lines_at_hand(ticker: str) -> dict | None:
    """The checked lines without waiting: names, for an answer that is kept, what it was made of."""
    return (((_held() if _held else None) or {}).get(ticker) or {}).get('checked')
