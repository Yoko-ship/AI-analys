"""What a reader is told about a company's figures: one status and the short
reasons for it. The auditor's rules, counts and tables stay with the
administrator (server/audit/routes.py, `/api/admin/…`).

The status is put together here, on the server, from two sources that would
otherwise be told apart on the page: the open findings of the last audit, and
the checks of the very lines the page draws. A finding the owner rejected, and
a period's check it covers, does not count."""
from __future__ import annotations

import re
from typing import Any, Iterable

# What a rule found, as a reader is told it. A rule that is not here speaks of
# the site's own work (feeds, directories, rounding), not of the figures shown.
KIND = {
    'FIN-01': 'balance', 'FIN-17': 'balance', 'FIN-06': 'scale', 'FIN-27': 'scale', 'FIN-21': 'close',
    'FIN-03': 'lines', 'FIN-04': 'lines', 'FIN-07': 'lines', 'FIN-15': 'lines', 'FIN-18': 'lines', 'FIN-20': 'lines', 'FIN-29': 'lines',
    'FIN-24': 'unread', 'FIN-26': 'reserves', 'FIN-28': 'twice', 'CALC-04': 'one_off',
}
# The page's own checks (issuer_model.dq_checks), by the row they mark.
ROW_KIND = {'bal': 'balance', 'jump': 'scale', 'next': 'close', 'pl': 'lines'}
# Rules only the owner's registry reads until the switch «warnings» is on.
QUIET = frozenset({'FIN-26', 'FIN-27', 'FIN-28', 'FIN-29'})
REASONS = 5


def _period(finding: dict[str, Any]) -> str | None:
    for text in ((finding.get('input') or {}).get('period'), str(finding.get('metric') or '').rsplit(':', 1)[-1]):
        if found := re.fullmatch(r'(\d{4})(?:A|-12-31|Q4)?', str(text or '')):
            return f'{found[1]}A'
        if re.fullmatch(r'\d{4}Q[1-3]', str(text or '')):
            return str(text)
    return None


def _marks(findings: Iterable[dict[str, Any]]) -> set[tuple[str, str | None]]:
    return {(KIND[f['rule_code']], _period(f)) for f in findings if f['rule_code'] in KIND}


def _order(period: str | None) -> tuple[int, int]:
    """Later first when reversed; a finding of no period is of today."""
    return (9999, 0) if period is None else (int(period[:4]), 4 if period.endswith('A') else int(period[-1]))


def judge(view: dict[str, Any] | None, open_: Iterable[dict], accepted: Iterable[dict], *, warnings: bool) -> dict[str, Any]:
    """{status, year, reasons}. `ok`: nothing found. `warning`: something is
    wrong with the last report or the last full year, the two the figures
    stand on. `note`: only with an older year, the latest of them in `year`.
    None: a warning the owner has not let readers see yet; it is neither shown
    nor denied."""
    from server.audit.periods import period_of

    settled = _marks(accepted)
    marks = _marks(f for f in open_ if warnings or f['rule_code'] not in QUIET)
    current: set[str | None] = {None}
    if view and view.get('supported'):
        grid, checks = view['grid'], view.get('dq') or []
        names = [period_of(k)[0] for k in grid['keys']]
        absent = {c['y'] for c in checks if c['row'] == 'have'}
        filed = [i for i in range(len(names)) if i not in absent]
        years = [i for i in filed if i != grid.get('ytd')]
        current |= {names[i] for i in (filed[-1:] + years[-1:])}
        marks |= {(ROW_KIND[c['row']], names[c['y']]) for c in checks
                  if c['lvl'] == 'block' and c['row'] in ROW_KIND and 0 <= c['y'] < len(names)} - settled
    elif periods := [p for _, p in marks if p]:
        current.add(max(periods, key=_order))
    told = sorted(marks, key=lambda m: (_order(m[1]), m[0]), reverse=True)
    now = [m for m in told if m[1] in current]
    if now and not warnings:
        return {'status': None, 'year': None, 'reasons': []}
    chosen = now or told
    return {'status': 'warning' if now else 'note' if told else 'ok', 'year': int(told[0][1][:4]) if told and not now else None,
            'reasons': [{'kind': kind, 'period': period} for kind, period in chosen[:REASONS]]}


def _lead(ticker: str) -> str:
    """The ticker the audit files an issuer's findings under."""
    from server.metrics import base
    return (base.read().get(ticker) or {}).get('issuer') or ticker


def _findings(ticker: str) -> tuple[list[dict], list[dict]]:
    from audit import store
    return store.find_findings(ticker=ticker, limit=500), store.find_findings(ticker=ticker, status='accepted', limit=500)


def status(ticker: str) -> dict[str, Any]:
    """`judge` of one company, with the time of the last audit (UTC). Blocking."""
    from audit import store
    from catalogue import switches
    from server.catalog import issuer_service

    ticker = ticker.upper()
    open_, accepted = _findings(_lead(ticker))
    try:
        view = issuer_service.statement(ticker)
    except issuer_service.NotFiled:
        view = None
    return {'ticker': ticker, **judge(view, open_, accepted, warnings=switches.warnings()),
            'last_run_at': (store.latest_run() or {}).get('finished_at')}
