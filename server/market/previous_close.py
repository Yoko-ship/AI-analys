"""The previous close: the price a session's move is measured from.

One rule, kept here because every reader of the board depends on it (the table,
the map, the market fabric, the home page): A CLOSE FROM THE TRADE'S OWN SESSION
IS NEVER ITS PREVIOUS CLOSE. A row can break it in two ways:

* the price is the previous one and only the date is wrong (``date_previous_closes``);
* the price itself is the session's own close. The registry and the mirror move on
  to a finished day before its official quote is stored, and they carry one price.
  Measured against itself, every share reads 0 % (``repair_own_closes``).

An unknown base is left empty, which the site shows as «—». It is never replaced
by the session's own close, because that states a move of exactly zero.
"""
from __future__ import annotations

from typing import Any

import corporate_actions
from server.market.dates import _iso_trade_date as iso_day

History = dict[str, list[dict[str, Any]]]


def same_price(a: Any, b: Any) -> bool:
    try:
        x, y = float(a), float(b)
    except (TypeError, ValueError):
        return False
    scale = max(abs(x), abs(y))
    return scale == 0 or abs(x - y) / scale <= 1e-9


def _isin(row: dict[str, Any]) -> str:
    return str(row.get("isin") or "").upper()


def undated_isins(rows: list[dict[str, Any]]) -> list[str]:
    """The rows whose close is not dated before their own trade: they need the history.

    A row with a close and no trade counts too. A print may give it one on the
    very day its close is stamped with.
    """
    return [_isin(row) for row in rows if row.get("isin") and (closed := iso_day(row.get("close_date")))
            and closed >= (iso_day(row.get("last_trade_date")) or "")]


def of_print(row: dict[str, Any], quote: dict[str, Any], reference: Any) -> tuple[Any, str | None]:
    """The close a print's move is measured from, and the session it closed.

    The print names its reference — the previous close uzse.uz measures against.
    That is the base only if a session we show closed there: the board row's own
    price, the close it carries, or the stored quote. The mirror is often a
    session ahead of the stored quote (UZTL showed 21.12's 20 350 while the quote
    still held 18.12's 20 696), so asking the quote alone left 44 of 47 live
    prints of 22.12 without a change. A reference no session matches stays
    unexplained: no base, rather than a base from some other day.
    """
    for price, day in ((row.get("last_price"), row.get("last_trade_date")),
                       (row.get("close_price"), row.get("close_date")),
                       (quote.get("close_price"), quote.get("trade_date"))):
        iso = iso_day(day)
        if iso and same_price(price, reference):
            return price, iso
    return None, None


def repair_own_closes(rows: list[dict[str, Any]], quotes: dict[str, dict[str, Any]],
                      prints: dict[str, dict[str, Any]], history: History) -> int:
    """Give a row that states its own close as the previous one its real base, in place.

    A price that did not move looks exactly the same, so what the row says proves
    nothing either way: the base is taken from evidence (``_stated_base``, then the
    newest stored session before the trade), and without any it is unknown.
    Returns rows changed.
    """
    changed = 0
    for row in rows:
        traded, closed = iso_day(row.get("last_trade_date")), iso_day(row.get("close_date"))
        if not traded or not closed or closed < traded or not same_price(row.get("close_price"), row.get("last_price")):
            continue
        isin = _isin(row)
        quote, stored = quotes.get(isin) or {}, history.get(isin) or []
        earlier = _sessions_before(traded, quote, stored)
        price = _stated_base(traded, quote, prints.get(isin) or {}, stored)
        if price is not None:
            # The stored price where a session matches: a base worked out by
            # subtraction carries the noise of it.
            price, day = next((s for s in earlier if same_price(s[0], price)), (price, None))
        else:
            price, day = earlier[0] if earlier else (None, None)
            if day and _shares_changed(row, day, traded):
                price = day = None
        row["close_price"], row["close_date"] = price, day
        changed += 1
    return changed


def _sessions_before(traded: str, quote: dict[str, Any], stored: list[dict[str, Any]]) -> list[tuple[Any, str]]:
    """(close, day) of every session known before the trade, newest first."""
    known = [(r.get("close_price"), iso_day(r.get("trade_date"))) for r in (quote, *stored)]
    return sorted(((price, day) for price, day in known if price is not None and day and day < traded),
                  key=lambda session: session[1], reverse=True)


def _stated_base(traded: str, quote: dict[str, Any], trade: dict[str, Any], stored: list[dict[str, Any]]) -> Any:
    """The previous close the exchange itself named for this session, best source first."""
    if iso_day(quote.get("trade_date")) == traded and quote.get("prev_close") is not None:
        return quote["prev_close"]
    if str(trade.get("traded_at") or "")[:10] == traded and trade.get("reference_price") is not None:
        return trade["reference_price"]
    # Only an official row states a change: a session rebuilt from executions has none.
    for day in stored:
        if iso_day(day.get("trade_date")) == traded and None not in (day.get("close_price"), day.get("change_value")):
            base = round(day["close_price"] - day["change_value"], 6)
            return base if base > 0 else None
    return None


def _shares_changed(row: dict[str, Any], since: str, until: str) -> bool:
    """A split between the two sessions: their prices are not of one share."""
    ticker = corporate_actions.resolve_ticker(row.get("ticker"), row.get("isin"))
    return any(since < (iso_day(action.ex_date) or "") <= until for action in corporate_actions.actions_for(ticker))


def date_previous_closes(rows: list[dict[str, Any]], history: History) -> int:
    """Date every previous close to the session that printed it, in place.

    The mirror stamps ``close_date`` with the session it QUOTES, but its
    ``close_price`` is the close BEFORE that session — the base of the day's move.
    Left as it came, BECMP read «28 000 · закр. 09.10» against 28 620, a close the
    exchange last printed on 25.09; the audit of 12.10.2026 found 15 such rows. A
    base cannot share its date with the trade it is the base of, so wherever it
    does, the date is taken from the stored session before the trade that closed at
    that price — and where no stored session did, it is left empty rather than
    wrong. Returns rows changed.
    """
    changed = 0
    for row in rows:
        trade_day = iso_day(row.get("last_trade_date"))
        close_day = iso_day(row.get("close_date"))
        if not trade_day or not close_day or close_day < trade_day:
            continue
        stamp = trade_day.replace("-", "")
        earlier = [r for r in history.get(_isin(row)) or [] if str(r.get("trade_date") or "") < stamp]
        source = next((r for r in reversed(earlier)
                       if same_price(row.get("close_price"), r.get("close_price"))), None)
        row["close_date"] = iso_day(source["trade_date"]) if source else None
        changed += 1
    return changed
