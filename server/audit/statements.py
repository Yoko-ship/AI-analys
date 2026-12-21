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

from server.audit.periods import FLOWS, THOUSAND_TO_MILLION, TOTALS, filed, of_issuer, period_of, periods  # noqa: F401
from server.catalog import issuer_forms, peer_pack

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
    return periods(kind, columns, filed(lines, held, n), held)


def collect() -> dict[str, dict[str, Any]]:
    """{ticker: periods(…)} for every issuer of the catalogue; one unreadable
    issuer is left out, not the run."""
    out = {}
    for company in peer_pack.universe():
        ticker = company.get('ticker')
        try:
            found = _issuer(ticker)
        except Exception:  # noqa: BLE001
            logger.exception("audit statements: %s unavailable", ticker)
            continue
        if found and found['periods']:
            out[str(ticker).upper()] = found
    return out
