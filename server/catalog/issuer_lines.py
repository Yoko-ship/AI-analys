"""An issuer's statement lines as the site stands by them: the one reading behind
its page, the peer pack, the unified record, the market and the comparison.

There were two. The page settled a misfiled total and knew which lines a check
had refused; the pack did neither, so a profit hidden on the page returned from
the stored row in a ratio (UZMK, UZIR 2025), and BIOK's 2025 was struck on
another opening balance.
"""
from __future__ import annotations

import logging
import re
from typing import Any

from server.catalog import issuer_forms
from server.catalog.table_rows import _number, _slot, _values, lines_of

logger = logging.getLogger(__name__)


def read(ticker: str, own: str, template: dict, full: dict) -> tuple[list, dict, dict, dict, list]:
    """(columns, lines, refuted amounts, refusal reasons, settled year-ends),
    lines under the codes of the page the template `own` is drawn on."""
    columns, lines = _merged_lines(template, full)
    return columns, *settled_assets(ticker, issuer_forms.drawn_kind(own), columns, issuer_forms.as_drawn(own, lines),
                                    issuer_forms.as_drawn(own, _refuted_lines(template, full, columns)),
                                    issuer_forms.as_drawn(own, _refuted_lines(template, full, columns, 'reason')))


def _merged_lines(template, full):
    """Every line of both views on one column list: a filled template cell wins
    (it carries year-to-date income), the full view adds the lines the template
    leaves out (F1:011/021, bank 4а…8а)."""
    every = set()
    t_values, t_slots = _values(template)
    f_values, f_slots = _values(full)
    every.update(t_values, f_values)
    slots = sorted(set(t_slots) | set(f_slots), key=lambda k: (k.removeprefix('asof:')[:4], k.startswith('asof:')))
    lines = {}
    for line in every:
        a, b = t_values.get(line, {}), f_values.get(line, {})
        lines[line] = [a.get(k) if a.get(k) is not None else b.get(k) for k in slots]
    return slots, lines


def _refuted_lines(template, full, slots, field='value'):
    """{line: [filed amount | None per slot]} of the cells the statement layer
    refuted (`blocked`): left out of every figure, quoted by the data check.
    With field='reason', the layer's reason code instead of the amount."""
    found: dict[str, dict[str, Any]] = {}
    for table in (full, template):  # the template's cell wins, as in _merged_lines
        keys = [c['key'] for c in table.get('columns') or []
                if c.get('basis') != 'ttm' and not str(c.get('key', '')).startswith('ttm:')]
        for row in lines_of(table):
            cells = row.get('cells') or {}
            for key in keys:
                cell = cells.get(key) or {}
                # A refuted cell's reason stands without an amount (MCBA's 4е,
                # 9 мес. 2026); its amount is quoted only when there is one.
                if cell.get('quality') != 'blocked' or (field == 'value' and _number(cell.get('value')) is None):
                    continue
                value = _number(cell.get('value')) if field == 'value' else cell.get(field)
                found.setdefault(row.get('id'), {})[_slot(key)] = value
    return {line: [by_slot.get(k) for k in slots] for line, by_slot in found.items()}


def _company_series(ticker: str) -> dict[str, dict]:
    """The company page's annual figures (catalogue.snapshots), each year-end as
    its shared rules settled it."""
    from catalogue import snapshots
    return snapshots.get_financials_series(ticker, 'NSBU')


def _asset_side(kind: str, line: str, total: str) -> bool:
    """A line of the balance's asset side, below its total: form 1's 010–390,
    a bank's lines 1–13."""
    form, _, code = line.partition(':')
    if form != total.partition(':')[0] or line == total:
        return False
    digits = re.match(r'\d+', code)
    return bool(digits) and int(digits.group()) < int(re.match(r'\d+', total.partition(':')[2]).group())


def settled_assets(ticker: str, kind: str, columns: list, lines: dict, refuted: dict, reasons: dict):
    """The year-ends whose asset total the company page settled from the next
    year's opening (catalogue.snapshots._corroborate_annual_assets, its
    ASSETS_FROM_NEXT_OPENING note), settled the same way here.

    BIOK's 2024 annual report repeats 2023's assets beside its own
    liabilities and equity; the statement layer refutes all three totals,
    and the page hid the year's balance while the company page shows
    137 386 m from the 2025 openings. Here the asset total becomes the
    settled one, the filed liabilities, equity and passive total stand again
    (they are what the opening adds up to), and the rest of the asset side,
    which gave way with its total, is left out. Lines are in thousands.

    Returns (lines, refuted, reasons, [{slot, filed, assets, periods}]).
    """
    from server.audit.periods import TOTALS

    kind = 'bank' if kind == 'bank' else 'industry'
    total, liabilities, equity = TOTALS[kind]
    notes, lines, refuted, reasons = [], dict(lines), dict(refuted), dict(reasons)
    try:
        series = _company_series(ticker)
    except Exception:  # noqa: BLE001 — the page stands without the company page's settlement
        logger.exception("settled assets unavailable for %s", ticker)
        return lines, refuted, reasons, notes
    for year, row in sorted(series.items()):
        confirmed = row.get('assets_confirmed_by')
        if not confirmed or year not in columns or row.get('total_assets') is None:
            continue
        i, assets = columns.index(year), row['total_assets']

        def filed(line):
            values = lines.get(line) or []
            held = refuted.get(line) or []
            v = values[i] if i < len(values) else None
            return v if v is not None else (held[i] if i < len(held) else None)
        if filed(liabilities) is None or filed(equity) is None or abs(filed(liabilities) + filed(equity) - assets) > 1:
            continue
        # The totals, and any other refuted line the settled total proves (a
        # passive total equal to it: form 1's line 780, a bank's line 31).
        proved = [line for line, held in refuted.items() if line not in (total, liabilities, equity)
                  and i < len(held) and held[i] is not None and abs(held[i] - assets) <= 1]
        for line in (total, liabilities, equity, *proved):
            value = assets if line == total else filed(line)
            row_values = list(lines.get(line) or [None] * len(columns))
            row_values[i] = value
            lines[line] = row_values
            for held in (refuted, reasons):
                if line in held:
                    held[line] = [None if j == i else v for j, v in enumerate(held[line])]
        if confirmed.get('filed') not in (None, 0):
            for line in [x for x in lines if _asset_side(kind, x, total)]:
                lines[line] = [None if j == i else v for j, v in enumerate(lines[line])]
        notes.append({'slot': year, 'filed': confirmed.get('filed'), 'assets': assets,
                      'periods': list(confirmed.get('periods') or [])})
    return lines, refuted, reasons, notes
