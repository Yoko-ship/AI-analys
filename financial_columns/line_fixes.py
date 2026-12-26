"""Single lines of a filing the owner corrected in the admin panel (ТЗ §6,
defect 5): the auditor proposes, a person applies, nothing changes by itself.

A correction names the filing's date, the line and the amount it replaces. It
is laid over the filing where filings are read, so every page has it, and holds
only while the filing still says that amount: a refiled report is read as it
is. The stored filing is never edited.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from catalogue import read_batch
from catalogue.filings import get_state, set_state
from catalogue.storage import get_catalog_conn

PREFIX = 'linefix:'


def _key(issuer_id, end: str) -> str:
    return f'{PREFIX}{issuer_id}:{end}'


def of(issuer_id, end: str) -> dict[str, dict[str, Any]]:
    """{'F1:400': {'filed', 'value', 'by', 'at', 'reason'}} in thousands of sum."""
    return json.loads(get_state(_key(issuer_id, end)) or '{}')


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
    held, now = of(issuer_id, end), datetime.now(timezone.utc).isoformat(timespec='seconds')
    for line, x in lines.items():
        held[line] = {'filed': float(x['filed']), 'value': float(x['value']), 'by': by, 'at': now, 'reason': reason}
    set_state(_key(issuer_id, end), json.dumps(held, ensure_ascii=False))
    return held


def drop(issuer_id, end: str, lines: list[str] | None = None) -> dict[str, dict]:
    held = {} if lines is None else {k: v for k, v in of(issuer_id, end).items() if k not in lines}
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
    return {**row, 'current': {**cell, 'value': _plain(fix['value']), 'filed_value': cell['value']}}


def applied(issuer_id, docs: list[dict]) -> list[dict]:
    """The filings with the owner's corrections in them."""
    held = read_batch.get(('line_fixes',), _every)
    if not held:
        return docs
    out = []
    for doc in docs:
        fixes = held.get(_key(issuer_id, str(doc.get('period_end'))))
        out.append({**doc, 'rows': [_fixed(r, fixes) for r in doc.get('rows') or []]} if fixes else doc)
    return out
