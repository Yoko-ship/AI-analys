"""The unified record of every issuer, built from filings alone.

One record per issuer: the twelve months it covers, its flows, averages and
indicators, each with its status (`server.catalog.issuer_twelve.record`). The
market adds a price to it, the catalogue draws it. Built once per filing state
beside the peer pack and shared; never edit what it returns. Empty while the
owner has the old calculation switched on.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any

import fundamentals
from catalogue import read_batch, snapshots, switches
from catalogue.version import fingerprint, reviews
from server.catalog import issuer_model, issuer_twelve, peer_pack
from server.last_good import LastGood
from server.metrics import deductions, refused

logger = logging.getLogger(__name__)


def today() -> date:
    return date.today()


def fin_of(financials: dict[str, Any], tickers) -> dict | None:
    """The issuer's statement row, whichever of its classes carries it."""
    return next((financials[t] for t in tickers if financials.get(t)), None)


def record_of(co: issuer_model.Issuer, raw, fin) -> dict | None:
    return issuer_twelve.record(co.kind, raw, fin, issuer_twelve.years_of(co), today(), deductions.of(co.ticker, (raw or {}).get('end')))


def _build() -> dict[str, dict]:
    if not switches.unified():
        return {}
    financials, out = snapshots.get_all_financials(), {}
    pack = peer_pack.build()
    for ticker, issuer in {**(pack.get('unlisted') or {}), **(pack.get('issuers') or {})}.items():
        try:
            co = issuer_model.issuer(ticker, issuer['kind'], issuer['columns'], issuer['lines'])
            raw = issuer.get('twelve')
            if raw:  # what the statement columns lack, the stored totals may still refute
                stored = {**(snapshots.get_financials_series(ticker, 'NSBU') or {}), **(snapshots.get_financials_series_quarterly(ticker, 'NSBU') or {})}
                raw = {**raw, 'refused': sorted({*(raw.get('refused') or ()), *refused.of_series(stored)})}
            rec = record_of(co, raw, fin_of(financials, issuer['tickers']))
        except Exception:  # noqa: BLE001 — one broken issuer must not empty the market
            logger.exception('unified record unavailable for %s', ticker)
            continue
        if rec:
            for t in {ticker, *issuer['tickers']}:
                out[t] = {**rec, 'issuer': ticker}
    return by_name(out, read_batch.securities())


def by_name(records: dict[str, dict], securities: dict[str, dict] | None) -> dict[str, dict]:
    """The same record under every other ticker of the issuer. A preferred share
    absent from the catalogue (PLSTP), or a share whose card is kept under a
    bond's ticker (IQMK), has only the legal name in common with it."""
    named = {fundamentals.issuer_key(meta): records[t] for t, meta in (securities or {}).items() if t in records}
    return {**{t: named[key] for t, meta in (securities or {}).items() if (key := fundamentals.issuer_key(meta)) in named}, **records}


_records = LastGood(_build)


def read() -> dict[str, dict]:
    """{ticker of any class: record}. Blocking."""
    pack = peer_pack.build()
    return _records.get((pack.get('version'), fingerprint(), today()), reviews())


def peek() -> dict[str, dict] | None:
    """The records when they are at hand, None before the first are built."""
    return _records.peek(reviews())


def clear() -> None:
    _records.clear()
