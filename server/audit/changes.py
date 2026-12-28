"""«Было и стало»: the figures kept before the auditor's new rules
(migration 22) beside what the site holds now. For the administrator alone."""
from __future__ import annotations

from typing import Any

import dbx
from catalogue.storage import get_catalog_conn
from server.audit.names import METRIC

WORDS = {'gone': 'пропало', 'appeared': 'появилось', 'changed': 'изменилось', 'reworded': 'другая причина', 'closed': 'закрыта', 'opened': 'новая'}


def _same(a: float | None, b: float | None) -> bool:
    return a == b or (a is not None and b is not None and abs(a - b) <= 1e-6 * max(abs(a), abs(b)))


def _figure(old: dict | None, new: dict | None) -> str | None:
    before, after = (old or {}).get('value'), (new or {}).get('value')
    if not _same(before, after):
        return 'gone' if after is None else 'appeared' if before is None else 'changed'
    # A dash that is a dash for another reason is a change a reader sees.
    return 'reworded' if after is None and old and new and old['status'] != new['status'] else None


def read() -> dict[str, Any]:
    """{taken_at, figures, findings}: only what differs. Blocking."""
    conn = get_catalog_conn()
    try:
        present = set(dbx.tables(conn))
        if 'audit_snapshot_metrics' not in present:
            return {'taken_at': None, 'figures': [], 'findings': []}

        def rows(sql):
            return [dict(r) for r in conn.execute(sql)]
        old = {(r['ticker'], r['metric']): r for r in rows('SELECT * FROM audit_snapshot_metrics')}
        new = {(r['ticker'], r['metric']): r for r in rows('SELECT ticker, metric, value, period, status, reason FROM unified_metrics')} if 'unified_metrics' in present else {}
        was = {(r['rule_code'], r['ticker'], r['metric']): r for r in rows('SELECT * FROM audit_snapshot_findings')}
        now = {(r['rule_code'], r['ticker'], r['metric']): r for r in rows(
            "SELECT rule_code, ticker, metric, message FROM audit_findings WHERE status IN ('new','confirmed')")} if 'audit_findings' in present else {}
    finally:
        conn.close()
    figures = []
    for key in sorted(old.keys() | new.keys()):
        before, after = old.get(key), new.get(key)
        if change := _figure(before, after):
            figures.append({'ticker': key[0], 'metric': key[1], 'before': (before or {}).get('value'), 'after': (after or {}).get('value'), 'change': change,
                            'period_before': (before or {}).get('period'), 'period_after': (after or {}).get('period'),
                            'reason': (after or {}).get('reason') or (before or {}).get('reason')})
    findings = [{'rule': k[0], 'ticker': k[1], 'metric': k[2], 'change': 'opened' if k in now else 'closed', 'message': (now.get(k) or was.get(k))['message']}
                for k in sorted(was.keys() ^ now.keys(), key=str)]
    taken = next((r['taken_at'] for r in (*old.values(), *was.values())), None)
    return {'taken_at': taken, 'figures': figures, 'findings': findings}


def _cell(value) -> str:
    return '' if value is None else f'{value:.6g}'.replace('.', ',') if isinstance(value, float) else str(value)


def csv(found: dict[str, Any]) -> str:
    """The same for Excel: a mark at the start so that it reads the Cyrillic."""
    import csv as writer_of
    import io

    out = io.StringIO()
    writer = writer_of.writer(out, delimiter=';', lineterminator='\r\n')
    writer.writerow(['Тикер', 'Показатель', 'Было', 'Стало', 'Что изменилось', 'Период был', 'Период стал', 'Причина'])
    for r in found['figures']:
        writer.writerow([r['ticker'], METRIC.get(r['metric'], r['metric']), _cell(r['before']), _cell(r['after']), WORDS[r['change']],
                         r['period_before'] or '', r['period_after'] or '', r['reason'] or ''])
    writer.writerow([])
    writer.writerow(['Эмитент', 'Проверка', 'Находка', 'Текст'])
    for f in found['findings']:
        writer.writerow([f['ticker'] or 'весь рынок', f['rule'], WORDS[f['change']], f['message']])
    return '\ufeff' + out.getvalue()
