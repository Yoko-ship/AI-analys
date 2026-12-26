"""The site's switches, set by the owner in the admin panel.

`valuation`: whether the calculated price («Оценка», «Только недооценённые»)
is shown. Hidden until the owner turns it back on (ТЗ «единый расчёт», 26.12.2026).
`metrics`: which calculation the pages show. «old» is the one before the unified
calculation and stays as the way back.

A switch is an administrator's decision: `catalogue.version.reviews` counts it,
so everything kept in memory is rebuilt as soon as one is moved.
"""
from __future__ import annotations

from catalogue import filings

PREFIX = 'switch:'
# name → (what it is set to until somebody moves it, everything it can be)
SWITCHES = {'valuation': ('hidden', ('hidden', 'shown')), 'metrics': ('new', ('new', 'old'))}


def get(name: str) -> str:
    default, allowed = SWITCHES[name]
    value = filings.get_state(PREFIX + name)
    return value if value in allowed else default


def put(name: str, value: str) -> None:
    if name not in SWITCHES or value not in SWITCHES[name][1]:
        raise ValueError(f'unknown switch: {name}={value}')
    filings.set_state(PREFIX + name, value)


def every() -> dict[str, str]:
    return {name: get(name) for name in SWITCHES}


def unified() -> bool:
    """Whether the pages show the unified calculation."""
    return get('metrics') == 'new'


def valuation_shown() -> bool:
    return get('valuation') == 'shown'
