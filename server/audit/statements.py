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
from server.catalog import filing_checks, issuer_forms, issuer_lines, issuer_model, peer_pack

logger = logging.getLogger(__name__)

FROM_YEAR = 2015


def _issuer(ticker):
    """The same merge of the same cells as the catalogue's statement view, so
    FIN-01 and the «Качество данных» table judge identical amounts."""
    read = dict(form='NSBU', scope='separate', include_sources=False, include_ratios=False, from_year=FROM_YEAR)
    full = peer_pack.load_columns(ticker, view='full', **read)
    own = full.get('template')
    if not own:
        return None
    kind = issuer_forms.drawn_kind(own)
    template = peer_pack.load_columns(ticker, view='template', **read)
    columns, lines, refuted, reasons, _ = issuer_lines.read(ticker, own, template, full)
    n = len(columns)
    # A refuted cell counts only where no usable figure stands, as in the model.
    held = {line: [r if x is None else None for x, r in zip(lines.get(line) or [None] * n, values)]
            for line, values in refuted.items()}
    every = filed(lines, held, n)
    cells = sum(v[i] is not None for v in every.values() for i, key in enumerate(columns) if not str(key).startswith('ttm:'))
    return {**periods(kind, columns, every, held), 'cells': cells, 'line_checks': line_checks(ticker, kind, columns, every, reasons)}


def line_checks(ticker, kind, columns, lines, reasons=None) -> dict[str, list]:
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
    as_filed = _with_filed(slots, lines, docs)
    # Year-ends, and next year's nine months for the year that is not over.
    series = [*annual, *((n, key.removeprefix('asof:')) for n, key in ((n, str(key)) for n, key in slots)
                         if annual and key == f'asof:{int(annual[-1][1]) + 1}-09-30')]
    by_series = {line: [values[n] for n, _ in series] for line, values in as_filed.items()}
    jumps = [{**x, 'name': names.get(x['line'])} for x in filed_lines.line_jumps(kind, [key for _, key in series], by_series)]
    reserves = []
    for n, key in slots if kind == 'bank' else ():
        period, label = period_of(key)
        if period and (found := filed_lines.reserve_share({line: values[n] for line, values in as_filed.items()})):
            reserves.append({'period': period, 'label': label, **found})
    return {'jumps': jumps, 'reserves': reserves, 'alike': filed_lines.years_alike(kind, [key for _, key in annual], {line: [v[n] for n, _ in annual] for line, v in as_filed.items()}),
            'refused': _refused(slots, as_filed, reasons or {}, names),
            'closes': filed_lines.year_closes(docs), 'nine_months': filed_lines.nine_months_above_year(kind, docs),
            'scale': filed_lines.scale_jumps([key for _, key in annual], {line: [v[n] for n, _ in annual] for line, v in lines.items()}),
            'zeros': zeros, 'empty_totals': empty, 'unread': filed_lines.unread_years(docs)}


def _with_filed(slots, lines, docs) -> dict[str, list]:
    """The lines with the amounts a filing prints where a check has emptied the
    cell (a bank's refused line keeps none): what is judged is the report."""
    out = {line: list(values) for line, values in lines.items()}
    at = {str(key): n for n, key in slots}
    for doc in docs:
        n = at.get(filing_checks.slot_of(doc) or '')
        for row in (doc.get('rows') or []) if n is not None else ():
            value = filed_lines.number((row.get('current') or {}).get('value')) if row.get('source_code') else None
            if value is not None:
                held = out.setdefault(f"{row['source_form']}:{row['source_code']}", [None] * (max(at.values()) + 1))
                if n < len(held) and held[n] is None:
                    held[n] = value
    width = max([len(v) for v in out.values()], default=0)
    return {line: values + [None] * (width - len(values)) for line, values in out.items()}


# A period the owner holds for review is their own doing, not the auditor's news;
# a sum of the site's own is refused with its parts, which are named.
_NO_NEWS = frozenset({'UNDER_REVIEW', 'PART_REFUSED'})


def _refused(slots, lines, reasons, names) -> list[dict[str, Any]]:
    """{period, label, lines: [{line, label, filed, reason}]}: every line the
    catalogue shows under a mark or leaves out, one entry per report."""
    out = []
    for n, key in slots:
        period, label = period_of(key)
        found = [{'line': line, 'label': names.get(line) or line, 'filed': (lines.get(line) or [None] * (n + 1))[n], 'reason': row[n]}
                 for line, row in sorted(reasons.items()) if not line.startswith('DERIVED') and n < len(row) and row[n] and row[n] not in _NO_NEWS]
        if period and found:
            out.append({'period': period, 'label': label, 'lines': found})
    return out


_kept: tuple[tuple[str, str], dict[str, dict[str, Any]]] | None = None


def collect() -> dict[str, dict[str, Any]]:
    """`read_all` without the names of those that could not be read."""
    return read_all()[0]


def read_all() -> tuple[dict[str, dict[str, Any]], set[str]]:
    """({ticker: periods(…)} for every issuer of the catalogue, the unreadable
    ones): one unreadable issuer is left out, not the run. Shared between runs, never edit it: an
    audit follows every quote load, and statements change only with a filing or
    a review, so they are read again only then. Blocking."""
    global _kept
    state = fingerprint(), reviews()
    if (kept := _kept) and kept[0] == state:
        return kept[1], set()
    tickers = [company.get('ticker') for company in peer_pack.universe()]
    out, failed = {}, set()
    for ticker, (found, error) in zip(tickers, parallel.each(_issuer, tickers)):
        if error:
            logger.error("audit statements: %s unavailable: %s", ticker, error)
            failed.add(str(ticker).upper())
        elif found and found['periods']:
            out[str(ticker).upper()] = found
    _kept = None if failed else (state, out)
    return out, failed


def checked(found: dict[str, dict[str, Any]]) -> dict[str, int]:
    """How much a run has read: issuers, their periods, filled cells."""
    return {'issuers': len(found), 'periods': len({p['period'] for stmt in found.values() for p in stmt['periods']}),
            'cells': sum(stmt.get('cells') or 0 for stmt in found.values())}


def clear() -> None:
    global _kept
    _kept = None
