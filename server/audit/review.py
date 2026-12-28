"""What the owner decides about the auditor's findings (ТЗ §6): the registry,
one line per issuer and rule; the proposed amounts, applied line by line or
rejected; the outside table banks are held to.

The auditor never corrects anything itself: every write here is a person's.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

import dbx
from audit import bank_table, store, withhold
from audit.rules import RULES_BY_CODE
from catalogue import filings
from catalogue.storage import get_catalog_conn
from financial_columns import line_fixes
from unified.periods import month_end

BANK_TABLE_KEY = 'audit:bank_table'
CHECKED_KEY = 'audit:checked'  # what the latest run read (server.audit.statements.checked)
# What a rule's finding asks of whom; every other rule asks for a person's eye.
_ACTION = {'FIN-14': 'mark_gap', 'FIN-24': 'reload', 'CALC-04': 'decide', 'FIN-23': 'person', 'FIN-25': 'upload_table',
           'FIN-16': 'request', 'FIN-08': 'request', 'CALC-06': 'request'}
# Whose error it is where the rule itself settles that: a nought for a gap and
# an unread form are ours, a report not filed is the issuer's, a total left
# empty over filled lines is half and half. Otherwise the finding says, or nobody knows.
_CULPRIT = {'FIN-14': 'ours', 'FIN-24': 'ours', 'FIN-16': 'both', 'FIN-08': 'issuer', 'CALC-06': 'issuer'}
_REPORT_RULES = ('FIN', 'CALC', 'MUL')  # what is wrong in the reports, before the lists of bonds and sectors
_RANK = {'blocking': 0, 'warning': 1, 'info': 2}
# The core fields the company page keeps apart from the filing's own lines.
_CORE = {'F1:400': 'total_assets', 'F1:480': 'total_equity', 'F1:770': 'total_liabilities', 'F1:320': 'cash',
         'BANK_BS:14': 'total_assets', 'BANK_BS:30': 'total_equity', 'BANK_BS:25': 'total_liabilities',
         'F2:010': 'revenue', 'F2:270': 'net_income', 'BANK_PL:11': 'net_income'}


# A form names two sections' totals alike («Итого по разделу I»): what this one is.
_TOTAL_NAMES = {'F1:480': 'Собственный капитал, итог раздела'}


class ReviewError(ValueError):
    """Why a decision cannot be carried out, in words the owner reads."""


def _period(finding: dict[str, Any]) -> str | None:
    given = finding.get('input') or {}
    return given.get('period') or given.get('end')


def end_of(finding: dict[str, Any]) -> str | None:
    """The balance date a finding is about; None when it names no period."""
    return _end(_period(finding))


def _left(finding: dict[str, Any]) -> list[dict]:
    """The proposed lines nobody has applied yet."""
    given = finding.get('input') or {}
    if not given.get('proposal'):
        return []
    held = line_fixes.of(_issuer_id(finding['ticker']), f"{given['label']}-12-31") or {}
    return [p for p in given['proposal'] if p['line'] not in held]


def _hides(finding: dict[str, Any]) -> list[str]:
    """The published figures this finding keeps off the pages."""
    return withhold.fields_of(finding)[0] if finding['severity'] == 'blocking' else []


def _named(rows: list[dict]) -> None:
    for row in rows:
        row['label'] = _TOTAL_NAMES.get(row['line'], row.get('label') or row['line'])
    for row in rows:
        if sum(r['label'] == row['label'] for r in rows) > 1:
            row['alike'] = True
    for row in rows:
        if row.pop('alike', None):
            row['label'] = f"{row['label']} (стр. {row['line'].split(':')[1]})"


def _action(rule: str, findings: list[dict]) -> str:
    if any((f.get('input') or {}).get('proposal') for f in findings):
        return 'apply'
    return _ACTION.get(rule, 'person')


def summary() -> dict[str, Any]:
    """What the latest run read, and what moved since the one before it."""
    runs = [r for r in store.list_runs(10) if r['finished_at']]
    out = json.loads(filings.get_state(CHECKED_KEY) or '{}')
    if not runs:
        return out
    now, before = runs[0], runs[1] if len(runs) > 1 else None
    if before is None:
        return out
    conn = get_catalog_conn()
    try:
        def count(sql, *args):
            return conn.execute(sql, args).fetchone()['n']
        out.update(since=before['started_at'],
                   new=count("SELECT COUNT(*) AS n FROM audit_findings WHERE first_seen >= ? AND status IN ('new','confirmed')", now['started_at']),
                   fixed=count("SELECT COUNT(*) AS n FROM audit_findings WHERE last_seen >= ? AND status = 'fixed'", before['finished_at']),
                   reloaded=count('SELECT COUNT(*) AS n FROM financial_form_versions WHERE recorded_at >= ?', before['started_at']) if 'financial_form_versions' in dbx.tables(conn) else 0)
    finally:
        conn.close()
    return out


def culprit_of(rule: str, findings: list[dict]) -> str:
    return next((c for f in findings if (c := (f.get('input') or {}).get('culprit'))), None) or _CULPRIT.get(rule, 'unclear')


def registry() -> dict[str, Any]:
    """One row per issuer and rule with the periods it touches; a list with a
    row per period would be twelve times as long and nobody would read it."""
    groups: dict[tuple[str, str], list[dict]] = {}
    for f in store.find_findings(limit=20000):
        groups.setdefault((f['ticker'] or '', f['rule_code']), []).append(f)
    rows = []
    for (ticker, rule), found in groups.items():
        known = RULES_BY_CODE.get(rule)
        severity = min((f['severity'] for f in found), key=lambda s: _RANK.get(s, 3))
        rows.append({'ticker': ticker or None, 'rule': rule, 'title': known.title if known else rule, 'severity': severity,
                     'periods': sorted({p for f in found if (p := _period(f))}), 'count': len(found),
                     'lines': sum(len(_left(f) or (f.get('input') or {}).get('lines') or [1]) for f in found),
                     'culprit': culprit_of(rule, found),
                     'factor': next((x for f in found if (x := (f.get('input') or {}).get('factor'))), None),
                     'hidden': any(_hides(f) for f in found),
                     'action': _action(rule, found), 'message': found[0]['message'], 'first_seen': min(f['first_seen'] for f in found)})
    rows.sort(key=lambda r: (r['action'] != 'apply', r['rule'].split('-')[0] not in _REPORT_RULES, _RANK.get(r['severity'], 3), r['ticker'] or '', r['rule']))
    return {'run': store.latest_run(), 'summary': summary(), 'items': rows, 'issuers': len({r['ticker'] for r in rows if r['ticker']}),
            'proposals': sum(r['action'] == 'apply' for r in rows)}


def findings(ticker: str, rule: str) -> list[dict[str, Any]]:
    found = [f for f in store.find_findings(ticker=ticker, limit=2000) if f['rule_code'] == rule]
    issuer_id = _issuer_id(ticker)
    for f in found:
        end = _end(_period(f))
        for key in ('proposal', 'kept'):  # assets, equity and the other totals first
            if rows := (f.get('input') or {}).get(key):
                rows.sort(key=lambda x: list(_CORE).index(x['line']) if x['line'] in _CORE else len(_CORE))
        if left := _left(f):
            f['input']['proposal'] = left
        # Both lists stand in one card, so a name is told apart across them.
        _named([row for key in ('proposal', 'kept') for row in (f.get('input') or {}).get(key) or []])
        f['hides'] = _hides(f)
        f['source_url'] = _source_url(issuer_id, end) if end else None
    return found


def _end(period: str | None) -> str | None:
    """The balance date of a finding's period: '2021A', '2026Q3' or a date."""
    period = str(period or '')
    if len(period) == 5 and period.endswith('A') and period[:4].isdigit():
        return f'{period[:4]}-12-31'
    if len(period) == 6 and period[4] == 'Q' and period[5] in '1234':
        return month_end(int(period[:4]), int(period[5]) * 3).isoformat()
    return period if len(period) == 10 else None


def _finding(finding_id: int) -> dict[str, Any]:
    found = next((f for f in store.find_findings(limit=20000) if f['id'] == finding_id), None)
    if found is None:
        raise ReviewError('Находка уже закрыта')
    return found


def _issuer_id(ticker: str) -> str:
    conn = get_catalog_conn()
    try:
        row = conn.execute('SELECT org_id FROM catalog_companies WHERE ticker=?', (ticker.upper(),)).fetchone()
    finally:
        conn.close()
    return str(row['org_id']) if row and row['org_id'] else f'ticker:{ticker.upper()}'


def _source_url(issuer_id: str, end: str) -> str | None:
    from financial_columns import source_store
    for doc in source_store.read(issuer_id, standard='NSBU', scope='separate', period_end=end):
        for form in doc.get('source_forms') or []:
            if form.get('source_url'):
                return form['source_url']
    return None


def apply(finding_id: int, by: str, lines: list[str] | None = None) -> dict[str, Any]:
    """Put the proposed amounts in place, all of them or the chosen lines."""
    import data_quality

    finding = _finding(finding_id)
    given = finding['input']
    proposal = {p['line']: p for p in given.get('proposal') or []}
    if not proposal:
        raise ReviewError('Для этой находки нет предлагаемых значений')
    chosen = list(proposal) if lines is None else [line for line in lines if line in proposal]
    if not chosen:
        raise ReviewError('Не выбрано ни одной строки')
    year, issuer_id = str(given['label']), _issuer_id(finding['ticker'])
    end, reason = f'{year}-12-31', f"{finding['message']}; подтверждают отчёты: {', '.join(given.get('reports') or [])}"
    held = line_fixes.put(issuer_id, end, {line: proposal[line] for line in chosen}, by, reason)
    url = _source_url(issuer_id, end)
    for line in chosen if url else ():
        if line in _CORE:
            data_quality.apply_correction({'ticker': finding['ticker'], 'form': 'NSBU', 'year': int(year), 'quarter': 0, 'field': _CORE[line],
                                           'value_thousands_uzs': proposal[line]['value'], 'source_url': url,
                                           'source_reference': f'{year}, {line}', 'reason': reason}, by)
    if set(proposal) <= set(held):
        store.update_finding(finding_id, status='fixed', note=f'Исправлено строк: {len(chosen)}')
    return {'applied': chosen, 'left': sorted(set(proposal) - set(held))}


def undo(ticker: str, year: str, by: str) -> dict[str, Any]:
    """Take the corrections of one year-end back; the filing is shown as filed."""
    import data_quality

    issuer_id, end = _issuer_id(ticker), f'{year}-12-31'
    held = line_fixes.of(issuer_id, end)
    if not held:
        raise ReviewError('Исправлений за этот год нет')
    line_fixes.drop(issuer_id, end)
    fields = {_CORE[line] for line in held if line in _CORE}
    for record in data_quality.list_corrections(ticker, 5000)['items']:
        if (record['status'] == 'approved' and record['form'] == 'NSBU' and int(record['year']) == int(year) and not int(record['quarter'])
                and record['field'] in fields and any(record['source_reference'] == f'{year}, {line}' for line in held)):
            data_quality.review_correction(record['id'], 'reverted', by, 'Отменено администратором')
    return {'undone': sorted(held)}


def reject(finding_id: int, by: str, note: str | None = None) -> dict[str, Any]:
    """The finding stands as it is: kept, said by whom, not raised again."""
    _finding(finding_id)
    return store.update_finding(finding_id, status='accepted', note=f"{by}: {(note or 'отклонено').strip()[:1000]}") or {}


def rejected() -> list[dict[str, Any]]:
    """What was rejected, the latest first, so that it can be taken back."""
    return [{**{k: f[k] for k in ('id', 'ticker', 'message', 'note')}, 'rule': f['rule_code'], 'hides': _hides(f)}
            for f in sorted(store.find_findings(status='accepted', limit=20000), key=lambda f: f['id'], reverse=True)]


def restore(finding_id: int, by: str) -> dict[str, Any]:
    """Back to the registry, and what it hid is hidden again."""
    if not any(f['id'] == finding_id for f in store.find_findings(status='accepted', limit=20000)):
        raise ReviewError('Этой находки нет среди отклонённых')
    return store.update_finding(finding_id, status='confirmed', note=f'{by}: возвращено в реестр') or {}


def corrections() -> list[dict[str, Any]]:
    """Every line correction in force."""
    conn = get_catalog_conn()
    try:
        names = {str(r['org_id']): r['ticker'] for r in conn.execute('SELECT ticker, org_id FROM catalog_companies ORDER BY ticker DESC')}
        rows = conn.execute("SELECT key, value FROM catalog_state WHERE key LIKE 'linefix:%' AND value <> ''").fetchall()
    finally:
        conn.close()
    out = []
    for row in rows:
        _, issuer_id, end = row['key'].split(':', 1)[0], *row['key'].split(':', 1)[1].rsplit(':', 1)
        lines = json.loads(row['value'])
        last = max(lines.values(), key=lambda x: x['at'])
        out.append({'ticker': names.get(issuer_id, issuer_id.removeprefix('ticker:')), 'year': end[:4], 'lines': len(lines), 'by': last['by'], 'at': last['at']})
    return sorted(out, key=lambda x: x['at'], reverse=True)


# ------------------------------------------------------------- outside table
def held_table() -> dict[str, Any] | None:
    return json.loads(filings.get_state(BANK_TABLE_KEY) or 'null')


def put_table(name: str, body: bytes, unit: str, source: str, by: str) -> dict[str, Any]:
    if not (source or '').strip():
        raise ReviewError('Укажите источник таблицы')
    rows = bank_table.parse(name, body, unit)
    held = {'rows': rows, 'file': name[:200], 'source': source.strip()[:500], 'by': by, 'at': datetime.now(timezone.utc).isoformat(timespec='seconds')}
    filings.set_state(BANK_TABLE_KEY, json.dumps(held, ensure_ascii=False))
    return held


def drop_table() -> None:
    filings.set_state(BANK_TABLE_KEY, 'null')


def compared_banks(filed: dict[str, dict] | None = None) -> dict[str, Any]:
    """The held table against the site's own figures (audit.bank_table.compare);
    `filed` is what `statements.collect` gave, when the caller has read it."""
    from server.audit import statements
    from server.catalog import peer_pack

    banks = {t: {p['period']: p for p in stmt['periods']} for t, stmt in (statements.collect() if filed is None else filed).items() if stmt['kind'] == 'bank'}
    names = {str(name).upper(): str(c['ticker']).upper() for c in peer_pack.universe() for name in (c['ticker'], *(c.get('tickers') or ()))
             if str(c['ticker']).upper() in banks}
    return bank_table.compare((held_table() or {}).get('rows') or [], banks, names)
