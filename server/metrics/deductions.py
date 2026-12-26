"""One-off amounts the owner took off a bank's reserves and other income
(ТЗ §6, CALC-04): entered by hand in the admin panel with their source. Nothing
is taken off without one."""
from __future__ import annotations

import json
from datetime import datetime, timezone

from catalogue import filings

PREFIX = 'oneoff:'


def _key(ticker: str, period: str) -> str:
    return f'{PREFIX}{ticker.upper()}:{period}'


def of(ticker: str, period: str | None) -> dict | None:
    """{'amount' (millions of sum), 'source', 'by', 'at', 'period'}"""
    raw = filings.get_state(_key(ticker, period)) if period else None
    return json.loads(raw) if raw else None


def put(ticker: str, period: str, amount: float, source: str, by: str) -> dict:
    if not amount or amount <= 0:
        raise ValueError('Сумма должна быть больше нуля')
    if not (source or '').strip():
        raise ValueError('Укажите источник')
    entry = {'amount': float(amount), 'source': source.strip(), 'by': by, 'period': period,
             'at': datetime.now(timezone.utc).isoformat(timespec='seconds')}
    filings.set_state(_key(ticker, period), json.dumps(entry, ensure_ascii=False))
    return entry


def drop(ticker: str, period: str) -> None:
    filings.set_state(_key(ticker, period), '')
