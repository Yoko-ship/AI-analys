"""What the owner decides about the auditor's findings (ТЗ §6): the registry,
one line per issuer and rule; the proposed amounts, applied line by line or
rejected; the outside table banks are held to.

The auditor never corrects anything itself: every write here is a person's.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any

import dbx
from audit import bank_table, store, withhold
from audit.rules import RULES_BY_CODE
from catalogue import filings
from catalogue.storage import get_catalog_conn
from financial_columns import line_fixes
from server.audit.names import METRIC
from unified.periods import month_end

logger = logging.getLogger(__name__)

BANK_TABLE_KEY = 'audit:bank_table'
CHECKED_KEY = 'audit:checked'  # what the latest run read (server.audit.statements.checked)
# What a rule's finding asks of whom; every other rule asks for a person's eye.
_ACTION = {'FIN-14': 'mark_gap', 'FIN-24': 'reload', 'FIN-28': 'reload', 'CALC-04': 'decide', 'FIN-23': 'person', 'FIN-25': 'upload_table',
           'FIN-16': 'request', 'FIN-08': 'request', 'CALC-06': 'request'}
# Whose error it is where the rule itself settles that: a nought for a gap and
# an unread form are ours, a report not filed is the issuer's, a total left
# empty over filled lines is half and half. Otherwise the finding says, or nobody knows.
_CULPRIT = {'FIN-14': 'ours', 'FIN-24': 'ours', 'FIN-16': 'both', 'FIN-08': 'issuer', 'CALC-06': 'issuer'}
_REPORT_RULES = ('FIN', 'CALC', 'MUL')  # what is wrong in the reports, before the lists of bonds and sectors
_RANK = {'blocking': 0, 'warning': 1, 'info': 2}
# One error of the site over this many papers is one row that opens into them.
_SAME_ERROR = 3
_PAPER = {'BND': 'bond'}
# What one period's wrong units bring with them, the cause first: the owner settles the cause.
_CAUSES = ('FIN-21', 'FIN-06', 'FIN-28', 'FIN-01')
_FOLLOW = {'FIN-21': ('FIN-06', 'FIN-01', 'FIN-02', 'FIN-15', 'FIN-17', 'FIN-27', 'FIN-29'), 'FIN-06': ('FIN-01', 'FIN-02', 'FIN-15', 'FIN-17', 'FIN-27', 'FIN-29'),
           'FIN-28': ('FIN-27',), 'FIN-01': ('FIN-17', 'FIN-29')}
# A year's close against the next year's opening, in percent: below the first
# it is rounding, up to the second a trifle listed apart and not counted.
TRIFLE, MATTERS = 0.1, 1.0
_PLACES = ('last', 'shown', 'old')
# The line a finding is about, where it does not name one itself, and what is struck on it.
_LINE = {'balance': 'Всего активов', 'total_assets': 'Всего активов', 'revenue': 'Выручка', 'gross_profit': 'Валовая прибыль', 'net_income': 'Чистая прибыль',
         'pretax': 'Прибыль до налога', 'reserves': 'Резервы по кредитам', 'scale': 'Строки отчёта'}
_BALANCE, _INCOME = ('pb', 'roe', 'roa', 'equity_assets'), ('pe', 'roe', 'roa', 'net_margin')
_TOUCHES = {'balance': _BALANCE, 'close': _BALANCE, 'total_assets': _BALANCE, 'scale': ('pe', *_BALANCE), 'alike': ('pe', *_BALANCE), 'revenue': ('ps', 'net_margin'),
            'gross_profit': ('gm',), 'net_income': _INCOME, 'pretax': _INCOME, 'reserves': ('cor',), 'lines': (), 'one_off': ('cor', 'cir', 'nis')}
# Rules whose `expected` and `actual` are amounts in millions.
_AMOUNTS = frozenset({'FIN-01', 'FIN-02', 'FIN-03', 'FIN-04', 'FIN-05', 'FIN-06', 'FIN-07', 'FIN-14', 'FIN-15', 'FIN-16', 'FIN-18', 'FIN-20', 'FIN-21', 'FIN-22',
                      'FIN-23', 'FIN-26', 'FIN-27'})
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


def _latest() -> dict[str, tuple[str | None, str | None]]:
    """{ticker: (its last report's period, the full year its twelve months also take)}."""
    from server.metrics import base
    try:
        records = base.read()
    except Exception:  # noqa: BLE001 — the registry is read without the order, not lost
        logger.exception('the issuers\' last periods are unavailable')
        return {}
    out = {}
    for ticker, record in records.items():
        end, stands = str((record or {}).get('end') or ''), (record or {}).get('base') or {}
        if len(end) != 10:
            continue
        year, month = int(end[:4]), int(end[5:7])
        whole = year - 1 if stands.get('kind') == 'ttm' else stands.get('year')
        out[ticker] = (f'{year}A' if month == 12 else f'{year}Q{month // 3}', f'{whole}A' if whole else None)
    return out


def _subject(finding: dict[str, Any]) -> str:
    return str(finding.get('metric') or '').split(':')[0]


def _place(finding: dict[str, Any], latest: dict) -> str:
    """The last report, a figure shown today, or an old year."""
    period, (last, whole) = _period(finding), latest.get(finding['ticker'] or '', (None, None))
    if period and period in (last, _end(last)):
        return 'last'
    if _hides(finding) or not period or period == whole or finding['rule_code'].startswith('CALC'):
        return 'shown'
    return 'old'


def _gap(finding: dict[str, Any]) -> float:
    """How far apart a year's close and the next opening are, in percent, by the worst line."""
    lines = [x for x in (finding.get('input') or {}).get('lines') or [] if isinstance(x, dict)]
    return max((abs(x['filed'] - x['says']) / abs(x['says']) * 100 if x['says'] else 100. for x in lines if x.get('filed') is not None and x.get('says') is not None), default=100.)


def _caused(found: list[dict]) -> tuple[dict[int, list[dict]], set[int]]:
    """({cause's id: what follows from it}, ids that follow). Of one issuer and one period only."""
    at: dict[tuple, list[dict]] = {}
    for f in found:
        if f['ticker'] and (period := _period(f)):
            at.setdefault((f['ticker'], period), []).append(f)
    inside: dict[int, list[dict]] = {}
    follows: set[int] = set()
    for group in at.values():
        for rule in _CAUSES:
            lead = next((f for f in group if f['rule_code'] == rule and f['id'] not in follows), None)
            if lead is None:
                continue
            for f in group:
                if f['rule_code'] in _FOLLOW[rule] and f['id'] not in follows and f['id'] not in inside:
                    inside.setdefault(lead['id'], []).append(f)
                    follows.add(f['id'])
    return inside, follows


def _row(ticker: str | None, rule: str, found: list[dict], latest: dict, inside: dict[int, list[dict]], members: list[dict] | None = None) -> dict[str, Any]:
    known, group = RULES_BY_CODE.get(rule), rule.split('-')[0]
    return {'ticker': ticker, 'rule': rule, 'title': known.title if known else rule, 'tab': 'reports' if group in _REPORT_RULES else 'market',
            'severity': min((f['severity'] for f in found), key=lambda s: _RANK.get(s, 3)),
            'periods': sorted({p for f in found if (p := _period(f))}), 'count': len(found),
            'lines': sum(len(_left(f) or (f.get('input') or {}).get('lines') or [1]) for f in found),
            'culprit': culprit_of(rule, found),
            'factor': next((x for f in found if (x := (f.get('input') or {}).get('factor'))), None),
            'hidden': any(_hides(f) for f in found), 'place': min((_place(f, latest) for f in found), key=_PLACES.index),
            'inside': [{'id': x['id'], 'rule': x['rule_code'], 'severity': x['severity'], 'message': x['message']} for f in found for x in inside.get(f['id'], ())],
            'members': members or [], 'kind': _PAPER.get(group, 'issuer'),
            'action': _action(rule, found), 'message': found[0]['message'], 'first_seen': min(f['first_seen'] for f in found)}


def registry() -> dict[str, Any]:
    """The open findings as the owner goes through them (ТЗ §3): the reports
    apart from the directories and the market (`tab`), one row per issuer and
    rule, one cause with what follows from it `inside`, one error of the site
    over many papers as one row with its `members`; the last report first, then
    what touches a figure shown today, then old years. `small` are the year
    closes that differ by a trifle, listed apart and not counted."""
    latest, trifles, found = _latest(), [], []
    for f in store.find_findings(limit=20000):
        if f['rule_code'] == 'FIN-25':
            continue  # a bank the outside table does not name is said beside the table, not an error
        gap = _gap(f) if f['rule_code'] == 'FIN-23' else 100.
        if gap >= TRIFLE:
            (trifles if gap <= MATTERS else found).append(f)
    inside, follows = _caused(found)
    groups: dict[tuple[str, str], list[dict]] = {}
    for f in found:
        if f['id'] not in follows:
            groups.setdefault((f['rule_code'], f['ticker'] or ''), []).append(f)
    by_rule: dict[str, list[str]] = {}
    for rule, ticker in groups:
        if ticker and rule.split('-')[0] not in _REPORT_RULES:
            by_rule.setdefault(rule, []).append(ticker)
    rows, merged = [], {rule for rule, tickers in by_rule.items() if len(tickers) >= _SAME_ERROR}
    for rule in merged:
        each = [(t, groups.pop((rule, t))) for t in sorted(by_rule[rule])]
        rows.append(_row(None, rule, [f for _, fs in each for f in fs], latest, inside,
                         [{'ticker': t, 'count': len(fs), 'message': fs[0]['message']} for t, fs in each]))
    rows += [_row(ticker or None, rule, fs, latest, inside) for (rule, ticker), fs in groups.items()]
    rows.sort(key=lambda r: (r['tab'] != 'reports', _PLACES.index(r['place']), r['action'] != 'apply', _RANK.get(r['severity'], 3), r['ticker'] or '', r['rule']))
    small: dict[str, list[dict]] = {}
    for f in trifles:
        small.setdefault(f['ticker'] or '', []).append(f)
    return {'run': store.latest_run(), 'summary': summary(), 'items': rows, 'issuers': len({r['ticker'] for r in rows if r['ticker']} | {m['ticker'] for r in rows for m in r['members']}),
            'small': [_row(t, 'FIN-23', fs, latest, {}) for t, fs in sorted(small.items())], 'proposals': sum(r['action'] == 'apply' for r in rows)}


def _facts(f: dict[str, Any], latest: dict) -> dict[str, Any]:
    """The entry as the owner reads it (ТЗ §4): the line, what is held now, what
    it should be, the difference, and the indicators struck on it."""
    given, subject = f.get('input') or {}, _subject(f)
    held, expected = f.get('actual'), f.get('expected')
    if f['rule_code'] in ('FIN-01', 'FIN-02'):  # recorded assets first
        held, expected = expected, held
    if f['rule_code'] == 'FIN-26' and given.get('loans'):
        expected = given['loans'] / 2e3
    if f['rule_code'].split('-')[0] not in _REPORT_RULES or f['rule_code'] in ('FIN-08', 'FIN-09', 'FIN-12', 'FIN-13'):
        held = expected = None  # an age, a share, a count: the message says it
    lines = [x for x in given.get('proposal') or given.get('lines') or [] if isinstance(x, dict)]
    metric = given.get('metric') if f['rule_code'].startswith(('CALC', 'MUL')) else None
    name = given.get('name') or _LINE.get(subject) or METRIC.get(metric) or next((x.get('label') for x in lines if x.get('label')), None)
    difference = None
    if held is not None and expected is not None:
        difference = {'amount': held - expected, 'percent': (held - expected) / abs(expected) * 100 if expected else None}
    touched = _hides(f) or ([metric] if metric in METRIC else _TOUCHES.get(subject, ()) if _place(f, latest) != 'old' else ())
    return {'line': name, 'held': held, 'expected': expected, 'difference': difference, 'unit': 'mln' if f['rule_code'] in _AMOUNTS else None,
            # A neighbouring year's amount, not a proposed one.
            'about': f['rule_code'] in ('FIN-06', 'FIN-14', 'FIN-26', 'FIN-27'), 'touches': [METRIC[k] for k in touched if k in METRIC]}


def findings(ticker: str, rule: str) -> list[dict[str, Any]]:
    found = [f for f in store.find_findings(ticker=ticker, limit=2000) if f['rule_code'] == rule]
    issuer_id, latest = _issuer_id(ticker), _latest()
    for f in found:
        end = _end(_period(f))
        for key in ('proposal', 'kept'):  # assets, equity and the other totals first
            if rows := (f.get('input') or {}).get(key):
                rows.sort(key=lambda x: list(_CORE).index(x['line']) if x['line'] in _CORE else len(_CORE))
        if left := _left(f):
            f['input']['proposal'] = left
        # Both lists stand in one card, so a name is told apart across them.
        _named([row for key in ('proposal', 'kept') for row in (f.get('input') or {}).get(key) or []])
        f['hides'], f['facts'] = _hides(f), _facts(f, latest)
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
    held = line_fixes.entered(issuer_id, end)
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
    now = datetime.now(timezone.utc).isoformat(timespec='seconds')
    return store.update_finding(finding_id, status='accepted', note=f"{by} {now}: {(note or 'отклонено').strip()[:1000]}") or {}


def _decision(note: str | None) -> dict[str, str | None]:
    """{by, at, reason} of a rejection; an older one was kept without its time."""
    head, _, reason = str(note or '').partition(': ')
    by, _, at = head.partition(' ')
    return {'by': by or None, 'at': at or None, 'reason': reason or None}


def rejected() -> list[dict[str, Any]]:
    """What was rejected, the latest first, so that it can be taken back."""
    return [{**{k: f[k] for k in ('id', 'ticker', 'message')}, 'rule': f['rule_code'], 'hides': _hides(f), **(said := _decision(f['note'])),
             'note': ': '.join(x for x in (said['by'], said['reason']) if x)}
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
