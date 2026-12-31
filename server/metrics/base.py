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
from server.catalog import coefficients, issuer_model, issuer_twelve, peer_pack
from server.last_good import LastGood
from server.metrics import checked, deductions, refused, warned
from unified import periods, status

logger = logging.getLogger(__name__)


def today() -> date:
    return date.today()


def fin_of(financials: dict[str, Any], tickers) -> dict | None:
    """The issuer's statement row, whichever of its classes carries it."""
    return next((financials[t] for t in tickers if financials.get(t)), None)


def record_of(co: issuer_model.Issuer, raw, fin) -> dict | None:
    # The market's row with its checked lines: a year stored with another line as its profit and no income
    # neither refuses the months that contradict it nor sums to the right twelve (MCBA: −831 bn of 161 − 50 − 91).
    raw = issuer_twelve.with_held(raw, co)
    lines = checked.lines_of(co, raw)
    row = checked.market_row(fin, {'kind': co.kind, 'checked': lines})
    rec = issuer_twelve.record(co.kind, raw, row, issuer_twelve.years_of(co), today(), deductions.of(co.ticker, (raw or {}).get('end')),
                               issuer_twelve.filed_amounts(co))
    if rec:
        rec['coef'] = coefficients.struck(co, raw, rec, issuer_twelve.profit_months(co.kind, raw, periods.settle(row)))
    refused, disputed = checked.refused_of(raw, co.kind), checked.disputed_of(co)
    unsound = checked.disputed_of(co, {issuer_model.UNSOUND})
    for day, fields in (*disputed.items(), *unsound.items()):
        refused[day] = list(dict.fromkeys([*refused.get(day, ()), *fields]))
    return _warned(_reasoned({**rec, 'checked': lines, 'refused_lines': refused, 'disputed': disputed, 'unsound': unsound, 'years': checked.years_of(co, raw), 'day': checked.day_ratios(co, rec)})) if rec else None


def _warned(rec: dict) -> dict:
    """With the last sound year in place of what is refused, once the owner lets readers see it."""
    return warned.over(rec, today()) if switches.warnings() else rec


def _reasoned(rec: dict) -> dict:
    """Where a full year stands for the twelve months, a figure not struck for a
    total of that year's balance is not «no data» (UZAL: a default view said so
    beside the true reason under the year)."""
    base = rec.get('base') or {}
    why = checked.why_no_return(rec, base['end']) if base.get('kind') == 'last_year' else None
    if why:
        rec['metrics'] = {code: {**m, **status.judge(code, None, refuted=why)} if code in issuer_twelve.ON_BALANCE and m['status'] == status.NO_DATA else m
                          for code, m in rec['metrics'].items()}
    return rec


def _build() -> dict[str, dict]:
    if not switches.unified():
        return {}
    financials, out = snapshots.get_all_financials(), {}
    pack = peer_pack.build()
    for ticker, issuer in {**(pack.get('unlisted') or {}), **(pack.get('issuers') or {})}.items():
        try:
            co = issuer_model.issuer(ticker, issuer['kind'], issuer['columns'], issuer['lines'], issuer.get('refuted'), issuer.get('reasons'))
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
    """{ticker of any class: record}. Blocking.

    While the pack is behind the filings the last records stand: made anew they
    would join the new statement row to the old columns (UZTL: ROE 54.49)."""
    pack, filed, decided = peer_pack.build(), fingerprint(), reviews()
    if pack.get('version') != filed and (kept := _records.peek(decided)) is not None:
        return kept
    return _records.get((pack.get('version'), filed, today()), decided)


def current() -> dict[str, dict]:
    """`read` that waits for a filing being read in: for an answer that is
    itself kept, which must not outlive the records it was made of. Blocking."""
    pack = peer_pack.current()
    return _records.get((pack.get('version'), fingerprint(), today()), reviews(), current=True)


def stamp() -> Any:
    """Names the records `read` serves. Taken before them, a key of what is made of them."""
    return _records.kept_for


def peek() -> dict[str, dict] | None:
    """The records when they are at hand, None before the first are built."""
    return _records.peek(reviews())


def clear() -> None:
    _records.clear()


checked.provide(read, lambda: _records.held)
