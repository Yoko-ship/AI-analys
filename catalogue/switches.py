"""The site's switches, set by the owner in the admin panel.

`valuation`: whether the calculated price («Оценка», «Только недооценённые»)
is shown. Hidden until the owner turns it back on (ТЗ «единый расчёт», 26.12.2026).
`metrics`: which calculation the pages show. «old» is the one before the unified
calculation and stays as the way back.
`warnings`: whether a figure the auditor doubts is shown to readers with ⚠. Off
until the owner has seen the list of the companies it would touch.
`catalog`: who may open the catalogue on the website. «open» is every reader
the site serves its data to; «admins» closes it again. The screener, monitor,
panels and valuation stay with administrators either way
(frontend/src/lib/siteSwitches.js).

The first three change figures, so they are an administrator's decision:
`catalogue.version.reviews` counts every key under PREFIX, and all that is kept
in memory is rebuilt as soon as one is moved. The last changes none and is
stored apart, or opening the catalogue would drop every prepared answer.
"""
from __future__ import annotations

from catalogue import filings

PREFIX = 'switch:'
ACCESS_PREFIX = 'access:'
# name → (what it is set to until somebody moves it, everything it can be)
SWITCHES = {'valuation': ('hidden', ('hidden', 'shown')), 'metrics': ('new', ('new', 'old')),
            'warnings': ('off', ('off', 'on')), 'catalog': ('open', ('open', 'admins'))}
ACCESS = frozenset({'catalog'})


def _key(name: str) -> str:
    return (ACCESS_PREFIX if name in ACCESS else PREFIX) + name


def get(name: str) -> str:
    default, allowed = SWITCHES[name]
    value = filings.get_state(_key(name))
    return value if value in allowed else default


def put(name: str, value: str) -> None:
    if name not in SWITCHES or value not in SWITCHES[name][1]:
        raise ValueError(f'unknown switch: {name}={value}')
    filings.set_state(_key(name), value)


def every() -> dict[str, str]:
    return {name: get(name) for name in SWITCHES}


def unified() -> bool:
    """Whether the pages show the unified calculation."""
    return get('metrics') == 'new'


def warnings() -> bool:
    """Whether readers are shown the auditor's doubts (⚠)."""
    return get('warnings') == 'on'


def valuation_shown() -> bool:
    return get('valuation') == 'shown'
