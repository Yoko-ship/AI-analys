"""uzse.uz's «Список сплитов»: stored as listed, then placed on the price history.

The exchange gives a date and a coefficient. Prices need the first session on the new share
count, which can come a day later (URTS: listed 25.11.2024, first traded 26.11.2024) or, after
a suspension, months later. ``reconcile`` finds it: a line is either an event
corporate_actions.py already carries, or one the stored prices show, or neither — and then
it changes no price.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta
from math import log, prod
from typing import Any, Iterable, Sequence

import catalogue.market_store as market_store
import catalogue.storage as storage
import corporate_actions
from corporate_actions import ExchangeSplit, ShareAction

logger = logging.getLogger(__name__)

# The exchange prints four decimals (205/121 as 1.6942).
SAME_RATIO = 0.01
# How far its date can lie from the first session on the new count while both trade: CBSK was
# registered on 30.04.2021 and switched on 17.05.2021.
NEAR = timedelta(days=45)
EARLY = timedelta(days=7)
# A session cannot move a price further than a fifth from its reference.
CORRIDOR = log(1.25)
HISTORY_DAYS = 3650


def store(securities: Iterable[dict[str, Any]]) -> int:
    """Keep each security's list as last read. An empty list erases nothing: the exchange
    does not undo a split, so it is a page that lost its rows."""
    conn = storage.get_catalog_conn()
    written = 0
    try:
        with conn:
            for security in securities:
                items = security.get("items") or []
                if not items:
                    continue
                isin, ticker = security["isin"].strip().upper(), security["ticker"].strip().upper()
                rows = {(str(i["date"]), float(i["ratio"])) for i in items}
                held = {(r["split_date"], float(r["ratio"])) for r in conn.execute(
                    "SELECT split_date, ratio FROM catalog_exchange_splits WHERE isin=?", (isin,)).fetchall()}
                conn.executemany("DELETE FROM catalog_exchange_splits WHERE isin=? AND split_date=? AND ratio=?",
                                 [(isin, *gone) for gone in sorted(held - rows)])
                conn.executemany("""
                    INSERT INTO catalog_exchange_splits (isin, ticker, split_date, ratio) VALUES (?, ?, ?, ?)
                    ON CONFLICT(isin, split_date, ratio) DO UPDATE SET
                        ticker=excluded.ticker, checked_at=datetime('now')
                """, [(isin, ticker, *row) for row in sorted(rows)])
                written += len(rows)
        return written
    finally:
        conn.close()


def read() -> list[dict[str, Any]]:
    conn = storage.get_catalog_conn()
    try:
        return [{**dict(r), "ratio": float(r["ratio"])} for r in conn.execute(
            "SELECT isin, ticker, split_date, ratio FROM catalog_exchange_splits "
            "ORDER BY isin, split_date, ratio").fetchall()]
    finally:
        conn.close()


def refresh() -> bool:
    """Read the stored lists into corporate_actions; True when a price is restated differently."""
    by_isin: dict[str, list[dict[str, Any]]] = {}
    for row in read():
        by_isin.setdefault(row["isin"], []).append(row)
    history = market_store.get_quote_history(list(by_isin), HISTORY_DAYS)
    placed: dict[str, tuple[ExchangeSplit, ...]] = {}
    for isin, rows in by_isin.items():
        lines = [ExchangeSplit(r["ticker"], isin, r["split_date"], r["ratio"]) for r in rows]
        placed[rows[0]["ticker"]] = tuple(reconcile(lines, history.get(isin) or []))
    for split in (s for lines in placed.values() for s in lines if not s.matched and not s.ex_date):
        logger.info("uzse split %s %s ×%g: no stored price shows it, none is restated",
                    split.ticker, split.date, split.ratio)
    return corporate_actions.use_exchange_splits(placed)


def refresh_quietly() -> bool:
    """``refresh`` that keeps the list in use when the store cannot be read."""
    try:
        return refresh()
    except Exception:  # noqa: BLE001 — the register and the last good list still stand
        logger.exception("exchange splits could not be refreshed; keeping those in use")
        return False


# Placing a line --------------------------------------------------------------

def _day(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value or "")[:10])
    except ValueError:
        return None


def _sessions(rows: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """Stored daily rows with a price, oldest first."""
    dated = [{**row, "day": _day(row.get("trade_date"))} for row in rows if (row.get("close_price") or 0) > 0]
    return sorted((r for r in dated if r["day"]), key=lambda r: r["day"])


def _traded_between(sessions: Sequence[dict[str, Any]], first: date, last: date) -> bool:
    """Whether a price was struck from ``first`` up to ``last``; unknown counts as yes."""
    if not sessions or sessions[0]["day"] >= first:
        return True
    return any(first <= s["day"] < last and ((s.get("quantity") or 0) > 0 or (s.get("turnover") or 0) > 0)
               for s in sessions)


def _registered(line: ExchangeSplit, actions: Sequence[ShareAction],
                sessions: Sequence[dict[str, Any]]) -> tuple[str, ...]:
    """The register's entries that are this line: one, or several it adds up
    (Alskom's 2 and 1.5 as a single 3)."""
    listed, best = _day(line.date), None
    for start in range(len(actions)):
        for end in range(start + 1, len(actions) + 1):
            group = actions[start:end]
            if abs(line.ratio / prod(a.ratio for a in group) - 1) > SAME_RATIO:
                continue
            first, last = _day(group[0].ex_date), _day(group[-1].ex_date)
            apart = max(first - listed, listed - last, timedelta(0))
            if apart > NEAR and _traded_between(sessions, *((listed, first) if listed < first else (last, listed))):
                continue
            if best is None or apart < best[0]:
                best = (apart, tuple(a.ex_date for a in group))
    return best[1] if best else ()


def _explains(step: float, ratio: float, *, reference: bool) -> bool:
    """Whether a price that fell ``step`` times is one on ``ratio`` times as many shares.

    The exchange's own reference reset by exactly that ratio is proof at any size. Otherwise
    the step has to be larger than a session allows and nearer to the ratio than to no change:
    the price also moves on the day (UZTL opened at 2.4 times less after a 3-for-1).
    """
    if reference and abs(step / ratio - 1) <= 0.02 and abs(step - 1) > 0.04:
        return True
    return abs(log(step)) > CORRIDOR and abs(log(step / ratio)) < abs(log(step))


def _first_session(ratio: float, listed: tuple[date, date], sessions: Sequence[dict[str, Any]]) -> str | None:
    """The first session on the new count around the ``listed`` dates."""
    fits = []
    for before, after in zip(sessions, sessions[1:]):
        if before["day"] > listed[1] + NEAR or after["day"] < listed[0] - EARLY:
            continue
        change, steps = after.get("change_value"), [(before["close_price"] / after["close_price"], False)]
        if change is not None and after["close_price"] - change > 0:
            steps.append((before["close_price"] / (after["close_price"] - change), True))
        fits.extend((abs(log(step / ratio)), abs(after["day"] - listed[0]), after["day"])
                    for step, reference in steps if _explains(step, ratio, reference=reference))
    return min(fits)[2].isoformat() if fits else None


def _restated(sessions: Sequence[dict[str, Any]], actions: Iterable[tuple[str, float]]) -> list[dict[str, Any]]:
    out = []
    for row in sessions:
        factor = prod(1 / ratio for ex_date, ratio in actions if row["day"] < date.fromisoformat(ex_date))
        change = row.get("change_value")
        out.append({**row, "close_price": row["close_price"] * factor,
                    "change_value": None if change is None else change * factor})
    return out


def reconcile(lines: Sequence[ExchangeSplit], rows: Iterable[dict[str, Any]]) -> list[ExchangeSplit]:
    """Place one security's lines (oldest first) against the register and its stored prices."""
    if not lines:
        return []
    sessions = _sessions(rows)
    free = list(corporate_actions.CORPORATE_ACTIONS.get(lines[0].ticker, ()))
    applied = [(a.ex_date, a.ratio) for a in free]
    placed: dict[ExchangeSplit, ExchangeSplit] = {}
    # Each entry answers for one line: a second split of the same size is another event.
    for line in lines:
        if matched := _registered(line, free, sessions):
            placed[line] = ExchangeSplit(line.ticker, line.isin, line.date, line.ratio, matched=matched)
            free = [a for a in free if a.ex_date not in matched]

    # Lines no trade separates share one step in the price, so they are judged by their product.
    groups: list[list[ExchangeSplit]] = []
    for line in (l for l in lines if l not in placed):
        if groups and not _traded_between(sessions, _day(groups[-1][-1].date), _day(line.date)):
            groups[-1].append(line)
        else:
            groups.append([line])
    for group in groups:
        # Against prices the known events already restate: a step they explain is not found again.
        ex_date = _first_session(prod(l.ratio for l in group), (_day(group[0].date), _day(group[-1].date)),
                                 _restated(sessions, applied))
        for line in group:
            placed[line] = ExchangeSplit(line.ticker, line.isin, line.date, line.ratio, ex_date=ex_date)
            if ex_date:
                applied.append((ex_date, line.ratio))
    return [placed[line] for line in lines]
