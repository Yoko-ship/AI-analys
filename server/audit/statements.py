"""Every filed period's totals, for the auditor's statement rules.

The same lines the catalogue's «Качество данных» table reads (the statement
tables of `financial_columns`, the template view's cell first, as
`peer_pack` merges them), but from 2015: the site shows the annual balance from
that year, so the auditor holds every year it shows to the identity, not only
the catalogue's grid from 2020. These are raw filed totals — the auditor does
its own arithmetic on them: FIN-01 on the balance totals, FIN-05 on gross
profit and net income, FIN-08 and FIN-09 on which periods are filed.

The periods themselves are built in `server.audit.periods`; its `of_issuer`
reads them off the page's own issuer model, so the Quality tab can list the
auditor's warnings on exactly the lines its table judges.
"""
from __future__ import annotations

import logging
from typing import Any

from catalogue.version import fingerprint, reviews
from server import parallel
from server.audit.periods import FLOWS, THOUSAND_TO_MILLION, TOTALS, filed, of_issuer, period_of, periods  # noqa: F401
from audit import filed_lines
from server.catalog import filing_checks, issuer_forms, issuer_model, peer_pack

logger = logging.getLogger(__name__)

FROM_YEAR = 2015


def _issuer(ticker):
    """The same merge of the same cells as the catalogue's statement view, so
    FIN-01 and the «Качество данных» table judge identical amounts."""
    from server.catalog import issuer_service

    read = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False, from_year=FROM_YEAR)
    full = peer_pack.load_columns(ticker, view='full', **read)
    own = full.get('template')
    if not own:
        return None
    kind = issuer_forms.drawn_kind(own)
    template = peer_pack.load_columns(ticker, view='template', **read)
    columns, lines = issuer_service._merged_lines(template, full)
    refuted = issuer_service._refuted_lines(template, full, columns)
    lines, refuted = issuer_forms.as_drawn(own, lines), issuer_forms.as_drawn(own, refuted)
    # A year-end the company page settled from the next opening, settled alike.
    lines, refuted, _, _ = issuer_service.settled_assets(ticker, kind, columns, lines, refuted, {})
    n = len(columns)
    # A refuted cell counts only where no usable figure stands, as in the model.
    held = {line: [r if x is None else None for x, r in zip(lines.get(line) or [None] * n, values)]
            for line, values in refuted.items()}
    every = filed(lines, held, n)
    cells = sum(v[i] is not None for v in every.values() for i, key in enumerate(columns) if not str(key).startswith('ttm:'))
    return {**periods(kind, columns, every, held), 'cells': cells, 'line_checks': line_checks(ticker, kind, columns, every)}


def line_checks(ticker, kind, columns, lines) -> dict[str, list]:
    """What the issuer's filings say about each other (audit.filed_lines), for
    the rules that need more than one period's totals."""
    docs = filing_checks.issuer_docs(ticker)
    slots = [(n, key) for n, key in enumerate(columns) if not str(key).startswith('ttm:')]
    annual = [(n, str(key)) for n, key in slots if len(str(key)) == 4]
    assets = [(lines.get(TOTALS[kind][0]) or [None] * len(columns))[n] for n, _ in slots]
    names = {f"{r['source_form']}:{r['source_code']}": filed_lines.line_name(r['raw_label']) for doc in docs for r in doc.get('rows') or [] if r.get('source_code') and r.get('raw_label')}
    zeros = []
    for line, values in lines.items():
        if issuer_model.line_code(kind, line) not in filed_lines.ZERO_GAP_LINES[kind]:
            continue
        for run, before, after in filed_lines.zero_runs([values[n] for n, _ in slots], assets):
            for i in run:
                period, label = period_of(slots[i][1])
                zeros.append({'line': line, 'name': names.get(line), 'period': period, 'label': label,
                              **{side: values[slots[at][0]] / 1e3 for side, at in (('before', before), ('after', after)) if at is not None}})
    empty = []
    for doc in docs:
        period, label = period_of(filing_checks.slot_of(doc))
        for found in filing_checks.check_filing(doc) if period else ():
            if (found['code'] == 'filing_sum' and found['col'] == 'current' and not found['filed']
                    and f"{found['form']}:{found['line']}" in filed_lines.MAIN_TOTALS):
                empty.append({'line': f"{found['form']}:{found['line']}", 'name': names.get(f"{found['form']}:{found['line']}"), 'period': period, 'label': label,
                              'parts': found['parts'], 'computed': found['computed'] / 1e3})
    return {'closes': filed_lines.year_closes(docs), 'nine_months': filed_lines.nine_months_above_year(kind, docs),
            'scale': filed_lines.scale_jumps([key for _, key in annual], {line: [v[n] for n, _ in annual] for line, v in lines.items()}),
            'zeros': zeros, 'empty_totals': empty, 'unread': filed_lines.unread_years(docs)}


_kept: tuple[tuple[str, str], dict[str, dict[str, Any]]] | None = None


def collect() -> dict[str, dict[str, Any]]:
    """{ticker: periods(…)} for every issuer of the catalogue; one unreadable
    issuer is left out, not the run. Shared between runs, never edit it: an
    audit follows every quote load, and statements change only with a filing or
    a review, so they are read again only then. Blocking."""
    global _kept
    state = fingerprint(), reviews()
    if (kept := _kept) and kept[0] == state:
        return kept[1]
    tickers = [company.get('ticker') for company in peer_pack.universe()]
    out, failed = {}, False
    for ticker, (found, error) in zip(tickers, parallel.each(_issuer, tickers)):
        if error:
            logger.error("audit statements: %s unavailable: %s", ticker, error)
            failed = True
        elif found and found['periods']:
            out[str(ticker).upper()] = found
    _kept = None if failed else (state, out)
    return out


def checked(found: dict[str, dict[str, Any]]) -> dict[str, int]:
    """How much a run has read: issuers, their periods, filled cells."""
    return {'issuers': len(found), 'periods': len({p['period'] for stmt in found.values() for p in stmt['periods']}),
            'cells': sum(stmt.get('cells') or 0 for stmt in found.values())}


def clear() -> None:
    global _kept
    _kept = None
