"""The short analysis at the top of every share's page, ready before it is opened.

It was the slowest answer on a company page and most of the work the server
did for one (1.3-3.7 s on production, 2026-12-26).
"""
from __future__ import annotations

import asyncio
from typing import Any

from catalogue import read_batch
import catalogue.version as catalogue_version
import issuer_financials as financials
from reporting import store as report_store
from server import parallel
from server.metrics import base as unified_base, checked
from server.company import summary_card
from server.last_good import LastGood, Partial

LANGUAGES = ("ru", "uz", "en")
# Making them all is heavy, and the key moves with every figure. This is for what
# it does not see, such as a report template changed in the admin panel.
MAX_AGE_S = 6 * 60 * 60
# Their figures can need a file from openinfo. A failed download must be tried
# again by the next reader, so these are read when asked for.
_DOWNLOADED = {"insurance", "microfinance"}


def _floor() -> tuple[str, str]:
    """The decisions that withdraw a figure or a published report."""
    return catalogue_version.reviews(), report_store.publication_state()


def _state() -> tuple[str, tuple[str, str]]:
    return catalogue_version.fingerprint(), _floor()


def _tickers() -> list[str]:
    from server.company.chart_events import _tickers as shares
    return shares()


def _load(job: tuple[str, dict | None]) -> dict[str, dict[str, Any]]:
    """{language: the answer}; empty for one that must be read when asked for."""
    ticker, record = job
    with read_batch.scope(), checked.handed({ticker: record}):
        issuer = financials.resolve_issuer(ticker)
        if financials.classify_organization(issuer) in _DOWNLOADED:
            return {}
        snapshot = financials.financial_snapshot(issuer, "nsbu", None, "separate")
        return {lang: summary_card.build(issuer, snapshot, "nsbu", None, "separate", lang) for lang in LANGUAGES}


def _load_all() -> dict[str, dict[str, Any]] | Partial:
    tickers, records = _tickers(), unified_base.current()  # these answers are kept
    answers = dict(zip(tickers, parallel.each(_load, [(t, records.get(t)) for t in tickers])))
    ready = {ticker: found for ticker, (found, error) in answers.items() if not error}
    return ready if len(ready) == len(tickers) else Partial(ready)


_all = LastGood(_load_all, max_age=MAX_AGE_S)


async def prepare() -> None:
    await _all.aget(*await asyncio.to_thread(_state))


def ready(ticker: str, lang: str) -> dict[str, Any] | None:
    """The prepared answer, or None when it has to be read. Never edit it."""
    return ((_all.peek(_floor()) or {}).get(ticker.strip().upper()) or {}).get(lang)


def clear() -> None:
    _all.clear()
