"""Official CBU dollar rates for the periods of a statement grid.

A balance sheet is translated at the rate on its date. A profit and loss
statement covers a span, so it is translated at the average of the month-end
rates inside it (twelve for a year, nine for «9 мес.», three for a quarter
keyed «q:<date>»). Observations come from the CBU archive
(server.currency.history), cached for good once a day has passed, so only
the first dollar view of a period touches cbu.uz.
"""
from __future__ import annotations

import calendar
from concurrent.futures import ThreadPoolExecutor
from datetime import date

_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix='catalog-usd')


class RatesUnavailable(RuntimeError):
    """A rate the conversion needs could not be read; nothing is converted."""


def today() -> date:
    from server.currency.history import _today
    return _today()


def usd_rate(day: str) -> float:
    from server.currency.history import rates
    snapshot = rates(day)
    row = next((r for r in snapshot['rates'] if r['ccy'] == 'USD'), None)
    if not row or not row['per_unit'] > 0:
        raise RatesUnavailable(f'USD missing on {day}')
    return float(row['per_unit'])


def _month_end(year: int, month: int) -> str:
    return date(year, month, calendar.monthrange(year, month)[1]).isoformat()


def _dates(key: str) -> tuple[str, list[str]]:
    """(balance date, month-ends of the span) of a grid key; days after today become today."""
    now = today()
    clamp = lambda d: min(date.fromisoformat(d), now).isoformat()  # noqa: E731
    first = 1
    if key.startswith('ttm:'):
        # Twelve months ending at the date, across the new year.
        end = date.fromisoformat(key[4:])
        months = [_month_end(end.year - (mo > end.month), mo) for mo in range(1, 13)]
        return clamp(end.isoformat()), sorted({clamp(d) for d in months})
    if key.startswith('q:'):
        # A quarter: the three months ending at its date.
        end = date.fromisoformat(key[2:])
        first = end.month - 2
    elif key.startswith('asof:'):
        end = date.fromisoformat(key[5:])
    else:
        end = date(int(key), 12, 31)
    months = [_month_end(end.year, mo) for mo in range(first, end.month + 1)]
    return clamp(end.isoformat()), sorted({clamp(d) for d in months})


def period_rates(keys) -> list[dict]:
    """[{'stock': sum per $ on the balance date, 'flow': average month-end rate}] per key."""
    plan = {key: _dates(key) for key in keys}
    days = sorted({d for stock, months in plan.values() for d in (stock, *months)})
    try:
        observed = dict(zip(days, _pool.map(usd_rate, days)))
    except RatesUnavailable:
        raise
    except Exception as exc:  # noqa: BLE001 — network, archive or parse failure
        raise RatesUnavailable(str(exc)) from exc
    return [{'stock': observed[plan[k][0]], 'flow': sum(observed[d] for d in plan[k][1]) / len(plan[k][1]),
             'date': plan[k][0]} for k in keys]
