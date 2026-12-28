"""Single lines of a filing the owner corrected: in the admin panel (ТЗ §6,
defect 5: the auditor proposes, a person applies, nothing changes by itself),
or in the reviewed register that ships with the code
(config/reviewed_line_fixes.json). The panel's correction of a line wins.

A correction names the filing's date, the line and the amount it replaces. It
is laid over the filing where filings are read, so every page has it, and holds
only while the filing still says that amount: a refiled report is read as it
is. The stored filing is never edited.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

from catalogue import read_batch
from catalogue.filings import get_state, set_state
from catalogue.storage import get_catalog_conn

PREFIX = 'linefix:'
REGISTER = Path(__file__).resolve().parents[1] / 'config' / 'reviewed_line_fixes.json'
# The form a line belongs to, as the parsed workbook keeps it.
_WORKBOOK_PART = {'F1': 'balance', 'INSURANCE_BS': 'balance', 'F2': 'income', 'INSURANCE_PL': 'income'}


def load_register(path: Path) -> dict[str, dict[str, dict[str, Any]]]:
    """{'383:2026-09-30': {'F2:020': {'filed', 'value', 'code'}}}. An entry that
    is incomplete, ambiguous or repeated is an error, not a correction."""
    out: dict[str, dict[str, dict[str, Any]]] = {}
    for x in json.loads(path.read_text(encoding='utf-8'))['records']:
        texts = [x.get(k) for k in ('issuer_id', 'period_end', 'line', 'reason', 'source_url')]
        amounts = [x.get(k) for k in ('filed', 'value')]
        if not all(isinstance(v, str) and v for v in texts) or not re.fullmatch(r'[A-Z][A-Z0-9_]*:\S+', x['line']):
            raise ValueError(f'Incomplete reviewed line correction: {x}')
        if any(isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) for v in amounts):
            raise ValueError(f'A reviewed line correction needs two numbers: {x}')
        end = date.fromisoformat(x['period_end']).isoformat()
        lines = out.setdefault(f"{x['issuer_id']}:{end}", {})
        if x['line'] in lines:
            raise ValueError(f'A line is corrected twice: {x}')
        lines[x['line']] = {'filed': x['filed'], 'value': x['value'], 'code': x['reason']}
    return out


@lru_cache(maxsize=1)
def register() -> tuple[dict[str, dict[str, dict[str, Any]]], str]:
    """(the shipped corrections, their digest), read once a process."""
    held = load_register(REGISTER)
    return held, hashlib.sha256(json.dumps(held, sort_keys=True).encode()).hexdigest()


def _key(issuer_id, end: str) -> str:
    return f'{PREFIX}{issuer_id}:{end}'


def entered(issuer_id, end: str) -> dict[str, dict[str, Any]]:
    """{'F1:400': {'filed', 'value', 'by', 'at', 'reason'}} in thousands of sum,
    as corrected in the admin panel."""
    return json.loads(get_state(_key(issuer_id, end)) or '{}')


def of(issuer_id, end: str) -> dict[str, dict[str, Any]]:
    """Every correction of one filing: the register's under the panel's."""
    return {**register()[0].get(f'{issuer_id}:{end}', {}), **entered(issuer_id, end)}


def _every() -> dict[str, dict]:
    conn = get_catalog_conn()
    try:
        rows = conn.execute("SELECT key, value FROM catalog_state WHERE key LIKE 'linefix:%'").fetchall()
    except Exception:  # noqa: BLE001 — a store that has not migrated holds no corrections
        return {}
    finally:
        conn.close()
    return {r['key']: json.loads(r['value'] or '{}') for r in rows}


def put(issuer_id, end: str, lines: dict[str, dict[str, float]], by: str, reason: str) -> dict[str, dict]:
    """Correct lines {line: {'filed', 'value'}} of one filing."""
    held, now = entered(issuer_id, end), datetime.now(timezone.utc).isoformat(timespec='seconds')
    for line, x in lines.items():
        held[line] = {'filed': float(x['filed']), 'value': float(x['value']), 'by': by, 'at': now, 'reason': reason}
    set_state(_key(issuer_id, end), json.dumps(held, ensure_ascii=False))
    return held


def drop(issuer_id, end: str, lines: list[str] | None = None) -> dict[str, dict]:
    held = {} if lines is None else {k: v for k, v in entered(issuer_id, end).items() if k not in lines}
    set_state(_key(issuer_id, end), json.dumps(held, ensure_ascii=False) if held else '')
    return held


def _plain(value: float) -> str:
    return format(value, '.6f').rstrip('0').rstrip('.')


def _fixed(row: dict, fixes: dict[str, dict]) -> dict:
    fix, cell = fixes.get(f"{row.get('source_form')}:{row.get('source_code')}"), row.get('current') or {}
    try:
        if fix is None or abs(float(cell['value']) - fix['filed']) > 1:
            return row
    except (KeyError, TypeError, ValueError):
        return row
    return {**row, 'current': {**cell, 'value': _plain(fix['value']), 'filed_value': cell['value'],
                               **({'filed_reason': fix['code']} if fix.get('code') else {})}}


def applied(issuer_id, docs: list[dict]) -> list[dict]:
    """The filings with the owner's corrections in them."""
    shipped, held = register()[0], read_batch.get(('line_fixes',), _every)
    if not held and not any(key.partition(':')[0] == str(issuer_id) for key in shipped):
        return docs
    out = []
    for doc in docs:
        end = str(doc.get('period_end'))
        fixes = {**shipped.get(f'{issuer_id}:{end}', {}), **(held.get(_key(issuer_id, end)) or {})}
        out.append({**doc, 'rows': [_fixed(r, fixes) for r in doc.get('rows') or []]} if fixes else doc)
    return out


def on_workbook(workbook: dict, issuer_id: Any, end: str | None) -> dict:
    """The workbook of one filing with its corrections beside each form, for the
    readers that take the lines from it (financial_analysis.sector_inputs)."""
    for line, fix in (of(issuer_id, end) if issuer_id and end else {}).items():
        form, _, code = line.partition(':')
        table = workbook.get(_WORKBOOK_PART.get(form))
        if isinstance(table, dict) and code.isdigit():
            table.setdefault('line_fixes', {})[f'c{int(code):03d}'] = fix
    return workbook
