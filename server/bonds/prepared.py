"""The bond list, prepared in the background (server.catalog.jobs).

A reader who came after a quiet hour waited 7.6 s for it (production,
2026-12-26). Once a minute it is made again; meanwhile the last one is shown.
"""
from __future__ import annotations

import asyncio
from typing import Any

import bonds
import catalogue.market_store as market_store
import provenance
import securities_catalog as securities_store
import server.bonds.quality as bonds_quality
import server.http as http
import server.market.board as market_board
import server.market.valuations as valuations
from server.last_good import LastGood

MAX_AGE_S = 60

_boards: tuple[dict[str, Any], dict[str, Any]] = ({}, {})
_loop: asyncio.AbstractEventLoop | None = None  # where the shared price histories are fetched


def stored() -> tuple[Any, ...]:
    """References, coupons, the base curve's points and the key rate. Blocking."""
    return (provenance.bond_references(), provenance.bond_coupons(),
            bonds.gov_curve_points(provenance.gov_auctions()), provenance.key_rate())


def _build() -> bytes:
    # No statements, ratios or listings: a bond's row reads none of them.
    inputs = valuations._combine(*_boards, securities_store.get_securities_map(), {}, {}, {},
                                 market_store.get_all_trade_stats())
    # The base curve and the key rate ride in from their own store: the
    # spread columns were shipped with no key rate ever passed, so every
    # row answered `no_bond_reference` about a number nobody had given it.
    references, coupons, gov_points, key_rate = stored()

    def fetched(work):
        return asyncio.run_coroutine_threadsafe(work, _loop).result(60)
    # The day statistics go in with the board: the quote feed lags for a thin
    # issue (IQMK5B8 carried its 3 April print while the protocol held today's)
    # and it carries no trade count for a bond at all.
    payload = bonds.build_bond_board(inputs["board"], inputs["securities"], references, coupons,
                                     fetched(bonds_quality._bond_history_quality(inputs)),
                                     key_rate=(key_rate or {}).get("rate"),
                                     stats=inputs["stats"], gov_points=gov_points,
                                     histories=fetched(bonds_quality._bond_price_histories(inputs, references)))
    return http._json_bytes({**payload, "ok": True, "trade_date": inputs["trade_date"],
                             "gov_curve": gov_points, "key_rate": key_rate})


_list = LastGood(_build, max_age=MAX_AGE_S)


async def aread() -> bytes:
    global _boards, _loop
    if _list.peek() is None:
        _boards = await _read_boards()
    _loop = asyncio.get_running_loop()
    return await _list.aget()


async def _read_boards():
    return tuple(await asyncio.gather(market_board._cached_market_board("stock"), market_board._cached_market_board("bond")))


async def prepare() -> None:
    global _boards
    _boards = await _read_boards()
    await aread()


def clear() -> None:
    _list.clear()
