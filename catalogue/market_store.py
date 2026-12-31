"""Persist and query quotes, sessions, listings, and market history."""
from __future__ import annotations
from typing import Any
from typing import Sequence

from datetime import date
from datetime import datetime
from datetime import timedelta
from delisted import DELISTED_ISINS
from delisted import DELISTED_TICKERS
import catalogue.settings as catalogue_settings
import catalogue.storage as catalogue_storage
import dbx
import logging
import math
import os
import re


logger = logging.getLogger(__name__)


_TRADE_STAT_KEYS = ("total_value", "total_qty", "trade_count", "avg_price",
                    "largest_qty", "largest_value", "largest_pct_value", "largest_pct_qty")


def bulk_upsert_trade_stats(rows: list[dict], trade_date: str | None = None) -> int:
    """Overwrite the latest-day per-ISIN trade statistics cache.

    A security's stats only ever move FORWARD in time: the backfill path derives
    a security's "last trading day" from the board, and a board row that lags (or
    an openinfo archive that answers for the wrong day) would otherwise replace a
    fresh session with an older one, leaving turnover that belongs to no quote on
    the page. Rows dated before what is already stored are skipped, not written.
    """
    def _num(v: Any) -> float | None:
        try:
            return None if v is None else float(v)
        except (TypeError, ValueError):
            return None

    conn = catalogue_storage.get_catalog_conn()
    n = 0
    try:
        with conn:
            for r in rows or []:
                isin = str(r.get("isin") or "").strip().upper()
                if not isin:
                    continue
                cur = conn.execute(
                    """
                    INSERT INTO catalog_trade_stats
                        (isin, trade_date, total_value, total_qty, trade_count, avg_price,
                         largest_qty, largest_value, largest_pct_value, largest_pct_qty,
                         open_price, high_price, low_price, close_price,
                         block_count, block_qty, block_value, updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
                    ON CONFLICT(isin) DO UPDATE SET
                        trade_date=excluded.trade_date, total_value=excluded.total_value,
                        total_qty=excluded.total_qty, trade_count=excluded.trade_count,
                        avg_price=excluded.avg_price, largest_qty=excluded.largest_qty,
                        largest_value=excluded.largest_value,
                        largest_pct_value=excluded.largest_pct_value,
                        largest_pct_qty=excluded.largest_pct_qty,
                        open_price=excluded.open_price, high_price=excluded.high_price,
                        low_price=excluded.low_price, close_price=excluded.close_price,
                        block_count=excluded.block_count, block_qty=excluded.block_qty,
                        block_value=excluded.block_value,
                        updated_at=datetime('now')
                    WHERE excluded.trade_date >= catalog_trade_stats.trade_date
                    """,
                    (isin, str(r.get("trade_date") or trade_date or ""),
                     _num(r.get("total_value")), _num(r.get("total_qty")),
                     int(_num(r.get("trade_count")) or 0), _num(r.get("avg_price")),
                     _num(r.get("largest_qty")), _num(r.get("largest_value")),
                     _num(r.get("largest_pct_value")), _num(r.get("largest_pct_qty")),
                     _num(r.get("open_price")), _num(r.get("high_price")),
                     _num(r.get("low_price")), _num(r.get("close_price")),
                     (int(_num(r.get("block_count")) or 0) or None),
                     _num(r.get("block_qty")), _num(r.get("block_value"))),
                )
                n += cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
    finally:
        conn.close()
    return n


def is_off_session_only(r: dict) -> bool:
    """True for a day-statistics row whose every execution was off-session."""
    return r.get("trade_count") == 0 and not r.get("total_qty") and not r.get("total_value")


def trade_stats_as_history(rows: list[dict], trade_date: str | None = None) -> list[dict]:
    """The day statistics restated as quote-history rows.

    ``catalog_trade_stats`` keeps ONE row per security — the latest session — so
    everything that made a session readable (its open, its high and low, how many
    deals made it up, the largest of them) was thrown away the moment the next
    session arrived. That is why the board could summarise a day and not a month:
    the month's sessions were stored as bare closes.

    This is the same numbers, banked per session, so tomorrow's «за месяц» is
    made of thirty real sessions rather than one. Session figures only —
    negotiated (block) deals are already excluded upstream and must stay out.
    """
    out: list[dict] = []
    for r in rows or []:
        isin = str(r.get("isin") or "").strip().upper()
        day = str(r.get("trade_date") or trade_date or "").strip()
        if not isin or not day:
            continue
        # A day made only of off-session deals is not a session: the exchange's
        # daily history leaves it at zero, and banking it would plant a session
        # date (and, through COALESCE, never remove it) where none happened.
        if is_off_session_only(r):
            continue
        out.append({
            "isin": isin,
            "trade_date": day,
            # Rebuilt from executions: it fills a session the exchange's own
            # figures have not reached yet and never overrides them.
            "source": "executions",
            "close_price": r.get("close_price"),
            "quantity": r.get("total_qty"),
            "turnover": r.get("total_value"),
            "open_price": r.get("open_price"),
            "high_price": r.get("high_price"),
            "low_price": r.get("low_price"),
            "trade_count": r.get("trade_count"),
            "largest_value": r.get("largest_value"),
            "largest_qty": r.get("largest_qty"),
        })
    return out


def get_all_trade_stats() -> dict[str, dict[str, Any]]:
    """Return the cached latest-day trade statistics per ISIN: {isin: {...}}."""
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        """SELECT isin, trade_date, total_value, total_qty, trade_count, avg_price,
                  largest_qty, largest_value, largest_pct_value, largest_pct_qty,
                  open_price, high_price, low_price, close_price,
                  block_count, block_qty, block_value, updated_at
           FROM catalog_trade_stats"""
    ).fetchall()
    conn.close()
    out: dict[str, dict[str, Any]] = {}
    for r in rows:
        d = dict(r)
        # VWAP on read (ТЗ §3.4/§3.8): volume-weighted price = turnover / quantity.
        tv, tq = d.get("total_value"), d.get("total_qty")
        d["vwap"] = round(tv / tq, 2) if (tv and tq) else None
        out[r["isin"]] = d
    return out


_QUOTE_COLS = (
    "ticker", "name", "market", "share_type", "trade_date", "close_price", "prev_close",
    "prev_close_date", "change_value", "change_percent", "open_price", "high_price",
    "low_price", "quantity", "turnover", "shares_outstanding", "market_cap",
)


_SESSION_DEAL_COLS = ("deals_at", "deals_count", "deals_turnover", "largest_value", "largest_qty",
                      "deals_source", "deals_open", "deals_high", "deals_low")


def upsert_last_trades(rows: list[dict]) -> int:
    """Keep corroborated last prints separate from quotes and settled history.

    A print without the session's totals (openinfo's screener unreadable on
    that run, or openinfo's own confirmed print) keeps the totals an earlier
    print of the SAME day brought; another day's totals are never carried. The
    day's deals (``update_session_deals``) follow the same rule.
    """
    same_day = "substr(excluded.traded_at, 1, 10) = substr(catalog_last_trades.traded_at, 1, 10)"
    deals = ", ".join(f"{col}=CASE WHEN {same_day} THEN catalog_last_trades.{col} END" for col in _SESSION_DEAL_COLS)
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            conn.executemany(f"""
                INSERT INTO catalog_last_trades
                    (isin, ticker, market, traded_at, price, reference_price, quantity, turnover)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(isin) DO UPDATE SET ticker=excluded.ticker, market=excluded.market,
                    traded_at=excluded.traded_at, price=excluded.price, reference_price=excluded.reference_price,
                    quantity=CASE WHEN excluded.quantity IS NULL AND excluded.turnover IS NULL
                                   AND {same_day}
                              THEN catalog_last_trades.quantity ELSE excluded.quantity END,
                    turnover=CASE WHEN excluded.quantity IS NULL AND excluded.turnover IS NULL
                                   AND {same_day}
                              THEN catalog_last_trades.turnover ELSE excluded.turnover END,
                    {deals}
                WHERE excluded.traded_at >= catalog_last_trades.traded_at
            """, [(r["isin"], r["ticker"], r["market"], r["traded_at"], r["price"], r.get("reference_price"),
                   r.get("quantity"), r.get("turnover"))
                  for r in rows])
        return len(rows)
    finally:
        conn.close()


def update_session_deals(rows: list[dict]) -> int:
    """Set the deals counted so far beside the last print of the same day.

    Read apart from the prints, so by the time they arrive a newer print is
    usually stored: they never touch its price or its time. A security without a
    print that day gets no row. Two sources write here, uzse.uz's feed and
    openinfo's hourly read, and the one that knows the later trades wins.
    """
    conn = catalogue_storage.get_catalog_conn()
    n = 0
    try:
        with conn:
            for r in rows:
                cur = conn.execute("""
                    UPDATE catalog_last_trades
                    SET deals_at=?, deals_count=?, deals_turnover=?, largest_value=?, largest_qty=?,
                        deals_source=?, deals_open=?, deals_high=?, deals_low=?
                    WHERE isin=? AND substr(traded_at, 1, 10)=? AND (deals_at IS NULL OR deals_at <= ?)
                """, (r["as_of"], r["trade_count"], r["turnover"], r["largest_value"], r["largest_qty"],
                      r.get("source"), r.get("open_price"), r.get("high_price"), r.get("low_price"),
                      r["isin"], r["as_of"][:10], r["as_of"]))
                n += max(cur.rowcount or 0, 0)
        return n
    finally:
        conn.close()


def get_last_trades() -> dict[str, dict]:
    conn = catalogue_storage.get_catalog_conn()
    try:
        return {r["isin"]: dict(r) for r in conn.execute("SELECT * FROM catalog_last_trades").fetchall()}
    finally:
        conn.close()


def bulk_upsert_quotes(rows: list[dict]) -> int:
    """Store the exchange's session quotes, newest session wins.

    Forward-only, for the same reason ``bulk_upsert_trade_stats`` is: a quote is
    written only for a session the security actually traded in, and a re-read of
    an older page (or a run that starts before the day's first execution) must
    never replace a fresh session with a stale one.

    A LATER session replaces the row outright. The SAME session may only add to
    it: the exchange publishes a finished session's close, change, quantity and
    turnover in its daily history, but not that session's open/high/low, so the
    morning run that settles yesterday's numbers carries no OHLC — and writing
    those NULLs over the columns the 16:10 run captured would lose them to a
    read that knew strictly less.
    """
    def _num(v: Any) -> float | None:
        try:
            return None if v is None else float(v)
        except (TypeError, ValueError):
            return None

    numeric = {"close_price", "prev_close", "change_value", "change_percent", "open_price",
               "high_price", "low_price", "quantity", "turnover", "shares_outstanding",
               "market_cap"}
    assignments = ", ".join(
        f"{c}=CASE WHEN excluded.trade_date > catalog_quotes.trade_date "
        f"THEN excluded.{c} ELSE COALESCE(excluded.{c}, catalog_quotes.{c}) END"
        for c in _QUOTE_COLS)
    conn = catalogue_storage.get_catalog_conn()
    n = 0
    try:
        with conn:
            for r in rows or []:
                isin = str(r.get("isin") or "").strip().upper()
                day = str(r.get("trade_date") or "").strip()
                if not isin or not day:
                    continue
                values = [_num(r.get(c)) if c in numeric else (r.get(c) or None)
                          for c in _QUOTE_COLS]
                cur = conn.execute(
                    f"""
                    INSERT INTO catalog_quotes (isin, {', '.join(_QUOTE_COLS)}, updated_at)
                    VALUES ({','.join('?' * (len(_QUOTE_COLS) + 1))}, datetime('now'))
                    ON CONFLICT(isin) DO UPDATE SET {assignments}, updated_at=datetime('now')
                    WHERE excluded.trade_date >= catalog_quotes.trade_date
                    """,
                    [isin, *values],
                )
                n += cur.rowcount if cur.rowcount and cur.rowcount > 0 else 0
    finally:
        conn.close()
    return n


_QUOTE_HISTORY_COLS = ("close_price", "change_value", "quantity", "turnover")


_QUOTE_HISTORY_RANGE_COLS = ("open_price", "high_price", "low_price")


_QUOTE_HISTORY_DETAIL_COLS = ("trade_count", "largest_value", "largest_qty")


# Who may set a session's figures, highest first. The store has three writers and
# they do not see a session the same way:
#
#   OFFICIAL  — the exchange's own daily figures: the uzse.uz quote page's settled
#               history and openinfo's daily conclusions (the two agree on every
#               session since August 2026, 2 800+ of them, ties included);
#   EXECUTIONS — a session rebuilt from its individual executions (the day
#               statistics, live or backfilled from openinfo's trade archive).
#
# A rebuilt session is a fine stand-in until the official one lands, and never a
# replacement for it: the archive carries no execution ids or order, so when one
# order sweeps several price levels in the same millisecond the "last trade" is
# whichever row it happened to list last. Under last-write-wins the year-long
# day-statistics backfill overwrote the official close in 541 sessions of 60
# securities (AGMKP 13.10.2025: 8 800 against the exchange's 8 701,01) and the
# official turnover in a quarter of the sessions it touched — which is why the
# board and the company card, reading the same exchange, described different
# years. A writer may now replace a figure only at or above the rank of the one
# that set it; a lower one only fills what is still empty.
QUOTE_SOURCE_OFFICIAL = 2
QUOTE_SOURCE_EXECUTIONS = 1


def quote_history_source(row: dict) -> int:
    """The rank of the writer a quote-history row came from.

    Explicit ``source="executions"`` marks a rebuilt session; so does the
    executions aggregate's own shape (``total_value`` / ``total_qty``), so a
    collector built before the tag existed cannot pass its rebuilt sessions off
    as official ones.
    """
    if str(row.get("source") or "").lower() == "executions":
        return QUOTE_SOURCE_EXECUTIONS
    if row.get("total_value") is not None or row.get("total_qty") is not None:
        return QUOTE_SOURCE_EXECUTIONS
    return QUOTE_SOURCE_OFFICIAL


def _price_or_none(value: float | None) -> float | None:
    """A price that is not positive is a source's placeholder, never a price."""
    return value if value is not None and value > 0 else None


def close_outside_range(close: float | None, low: float | None, high: float | None) -> bool:
    """True when a row's close lies outside its own session's low–high.

    A close is a trade of that session, so it cannot. openinfo's conclusions for
    21.04.2026 carried a close of 0 for 25 securities and UZTL's previous close
    (2 400) beside a session that traded only at 2 880 — the only rows out of
    13 676 in a year of the archive that fail this. The tolerance absorbs the
    archive's single-precision lows (8 640,2001953125 beside a close of 8 640,2).
    """
    if close is None or low is None or high is None or low > high:
        return False
    tol = max(0.01, abs(high) * 1e-6)
    return close < low - tol or close > high + tol


def _merge_quote_rows(old: list[Any], new: list[Any]) -> list[Any]:
    """The ON CONFLICT rule below, for two rows of one session in one batch."""
    out = list(old)
    groups = ((range(2, 6), 12), (range(6, 9), 13))
    for cols, rank_at in groups:
        new_rank, old_rank = new[rank_at] or 0, old[rank_at] or 0
        for i in cols:
            if new_rank >= old_rank:
                out[i] = new[i] if new[i] is not None else old[i]
            else:
                out[i] = old[i] if old[i] is not None else new[i]
        out[rank_at] = new_rank if new_rank >= old_rank else old_rank
    for i in range(9, 12):
        out[i] = new[i] if new[i] is not None else old[i]
    return out


def bulk_upsert_quote_history(rows: list[dict]) -> int:
    """Store settled daily closes, one statement per batch.

    Row-at-a-time is what took the catalog register to a 120-second timeout on
    Postgres (7670 statements for 7670 rows). This writes ~2300 rows — every
    security's last ~21 sessions — on every collector run, so it batches or it
    does not ship: one executemany, and the round trip is the cost, not the row.

    The batch is deduplicated on (isin, trade_date) first. PostgreSQL refuses an
    ON CONFLICT that would touch the same key twice in one statement, and the
    same session legitimately arrives twice in a run — a security read once for
    its live quote and again for a settled row lands both.

    Which writer may change a figure is decided by rank, per group of columns —
    the session figures (close, change, quantity, turnover) and its price range
    (open, high, low) — see ``QUOTE_SOURCE_OFFICIAL``. Within a rank a real value
    wins over an older one, deliberately: a row read mid-session is provisional
    and a later read of the same day is strictly more settled. A NULL never wins.
    A price that is not positive, or a close outside its own row's low–high, is
    written as NULL: the source is saying it could not see the price, whatever
    number it printed.
    """
    def _num(v: Any) -> float | None:
        try:
            return None if v is None else float(v)
        except (TypeError, ValueError):
            return None

    def _day(v: Any) -> str | None:
        """YYYYMMDD, the form the catalog stores.

        Two sources feed this table and they disagree: the exchange page's daily
        history is already YYYYMMDD, openinfo's conclusions archive is ISO. Both
        sort correctly on their own and neither sorts against the other, so the
        normalisation happens here rather than at each call site — a series half
        in one form would order by its leading digits and draw a scrambled line.
        """
        s = str(v or "").strip()
        if re.fullmatch(r"\d{8}", s):
            return s
        m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})", s)
        if m:
            return f"{m.group(1)}{m.group(2)}{m.group(3)}"
        m = re.fullmatch(r"(\d{2})\.(\d{2})\.(\d{4})", s)
        return f"{m.group(3)}{m.group(2)}{m.group(1)}" if m else None

    def _pick(r: dict, key: str, alt: str) -> float | None:
        return _num(r.get(key) if r.get(key) is not None else r.get(alt))

    seen: dict[tuple[str, str], list[Any]] = {}
    rejected = 0
    for r in rows or []:
        isin = str(r.get("isin") or "").strip().upper()
        day = _day(r.get("trade_date") or r.get("date"))
        if not isin or not day:
            continue
        close = _price_or_none(_pick(r, "close_price", "close"))
        open_ = _price_or_none(_pick(r, "open_price", "open"))
        high = _price_or_none(_pick(r, "high_price", "high"))
        low = _price_or_none(_pick(r, "low_price", "low"))
        if close_outside_range(close, low, high):
            close = None
            rejected += 1
        session = [close, _pick(r, "change_value", "change"),
                   _pick(r, "quantity", "total_qty"), _pick(r, "turnover", "total_value")]
        span = [open_, high, low]
        rank = quote_history_source(r)
        row = [isin, day, *session, *span,
               _num(r.get("trade_count")), _num(r.get("largest_value")), _num(r.get("largest_qty")),
               rank if any(v is not None for v in session) else 0,
               rank if any(v is not None for v in span) else 0]
        key = (isin, day)
        seen[key] = _merge_quote_rows(seen[key], row) if key in seen else row
    if rejected:
        logger.warning("quote history: %d close(s) outside their own session's range "
                       "written as unknown", rejected)
    if not seen:
        return 0

    def _ranked(cols: tuple[str, ...], rank: str) -> list[str]:
        wins = f"excluded.{rank} >= COALESCE(catalog_quote_history.{rank}, 0)"
        return [f"{c}=CASE WHEN {wins} THEN COALESCE(excluded.{c}, catalog_quote_history.{c}) "
                f"ELSE COALESCE(catalog_quote_history.{c}, excluded.{c}) END"
                for c in cols] + [
                f"{rank}=CASE WHEN {wins} THEN excluded.{rank} "
                f"ELSE catalog_quote_history.{rank} END"]

    # COALESCE on every column, not last-write-wins: three sources feed this
    # table and each sees a different part of a session — the exchange page has
    # the close and the turnover but no trade count, the day statistics have the
    # count and the largest deal, openinfo's archive has the OHLC. A source
    # writing NULL is saying «I cannot see this», never «this is not there», and
    # under plain last-write-wins the day statistics landing after the page push
    # would have blanked every close on the board.
    assignments = ", ".join(
        _ranked(_QUOTE_HISTORY_COLS, "close_rank")
        + _ranked(_QUOTE_HISTORY_RANGE_COLS, "range_rank")
        + [f"{c}=COALESCE(excluded.{c}, catalog_quote_history.{c})"
           for c in _QUOTE_HISTORY_DETAIL_COLS])
    all_cols = (_QUOTE_HISTORY_COLS + _QUOTE_HISTORY_RANGE_COLS + _QUOTE_HISTORY_DETAIL_COLS
                + ("close_rank", "range_rank"))
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            conn.executemany(
                f"""
                INSERT INTO catalog_quote_history
                    (isin, trade_date, {', '.join(all_cols)}, updated_at)
                VALUES ({','.join('?' * (len(all_cols) + 2))}, datetime('now'))
                ON CONFLICT(isin, trade_date) DO UPDATE SET
                    {assignments}, updated_at=datetime('now')
                """,
                list(seen.values()),
            )
    finally:
        conn.close()
    return len(seen)


def quote_at(isin, as_of):
    """Last recorded trade for this issue at the end of a historical valuation day."""
    conn = catalogue_storage.get_catalog_conn()
    try:
        row = conn.execute(
            "SELECT isin, trade_date, close_price FROM catalog_quote_history "
            "WHERE isin=? AND REPLACE(trade_date,'-','')<=? AND close_price>0 AND "
            "(quantity>0 OR turnover>0 OR trade_count>0) ORDER BY REPLACE(trade_date,'-','') DESC, trade_date LIMIT 1",
            (isin, as_of.replace('-', ''))).fetchone()
        if not row:
            return {}
        stamp = row['trade_date'].replace('-', '')
        return {**dict(row), 'trade_date': f'{stamp[:4]}-{stamp[4:6]}-{stamp[6:]}'}
    finally:
        conn.close()


def year_closes(isins: Sequence[str], last_year: int) -> dict[tuple[str, int], dict[str, Any]]:
    """{(isin, year): {'close', 'date'}} of the last traded session of each year up to `last_year`,
    under the rule of `quote_at`, for every security in one question."""
    codes = list(dict.fromkeys(str(i).strip().upper() for i in (isins or []) if str(i or "").strip()))
    if not codes:
        return {}
    traded = "close_price>0 AND (quantity>0 OR turnover>0 OR trade_count>0)"
    conn = catalogue_storage.get_catalog_conn()
    try:
        rows = conn.execute(
            f"""
            WITH last AS (
                SELECT isin, SUBSTR(trade_date, 1, 4) AS year, MAX(REPLACE(trade_date, '-', '')) AS day
                FROM catalog_quote_history
                WHERE isin IN ({','.join('?' * len(codes))}) AND trade_date <= ? AND {traded}
                GROUP BY isin, SUBSTR(trade_date, 1, 4)
            )
            SELECT last.isin, last.day, history.close_price
            FROM last JOIN catalog_quote_history AS history ON history.isin = last.isin
                AND history.trade_date IN (last.day, SUBSTR(last.day, 1, 4) || '-' || SUBSTR(last.day, 5, 2) || '-' || SUBSTR(last.day, 7, 2))
            WHERE {traded}
            ORDER BY last.isin, last.day, history.trade_date
            """, [*codes, f'{last_year}1231']).fetchall()
    finally:
        conn.close()
    out: dict[tuple[str, int], dict[str, Any]] = {}
    for row in rows:
        day = row["day"]
        out.setdefault((row["isin"], int(day[:4])), {"close": row["close_price"], "date": f"{day[:4]}-{day[4:6]}-{day[6:]}"})
    return out


def trade_day(isin, trade_date):
    """Shares and UZS traded in this issue on one day, or None when that day is not recorded."""
    conn = catalogue_storage.get_catalog_conn()
    try:
        row = conn.execute(
            "SELECT quantity, turnover FROM catalog_quote_history WHERE isin=? AND REPLACE(trade_date,'-','')=? "
            "ORDER BY trade_date LIMIT 1", (isin, str(trade_date)[:10].replace('-', ''))).fetchone()
        return {'quantity': row['quantity'], 'turnover': row['turnover']} if row else None
    finally:
        conn.close()


def get_quote_history(isins: Sequence[str], days: int = 30, as_of: date | None = None) -> dict[str, list[dict[str, Any]]]:
    """Recent settled closes for several securities, oldest first, keyed by ISIN.

    One query for the whole set — the point of storing this at all was to stop
    a list of securities costing one upstream request per row.
    """
    codes = list(dict.fromkeys(str(i).strip().upper() for i in (isins or []) if str(i or "").strip()))
    if not codes:
        return {}
    days = max(1, min(int(days or 30), 3650))
    last_day = (as_of or date.max).strftime("%Y%m%d")
    requested = ", ".join("(?)" for _ in codes)
    conn = catalogue_storage.get_catalog_conn()
    try:
        # Find the oldest session once per ISIN using the (isin, trade_date)
        # index, then fetch only rows in that range. Short histories use all rows.
        rows = conn.execute(
            f"""
            WITH requested(isin) AS (VALUES {requested}),
            bounds AS MATERIALIZED (
                SELECT requested.isin, COALESCE((
                    SELECT recent.trade_date
                    FROM catalog_quote_history AS recent
                    WHERE recent.isin = requested.isin
                      AND recent.trade_date <= ?
                    ORDER BY recent.trade_date DESC
                    LIMIT 1 OFFSET ?
                ), '') AS oldest
                FROM requested
            )
            SELECT history.isin, trade_date, close_price, change_value, quantity, turnover,
                   open_price, high_price, low_price, trade_count,
                   largest_value, largest_qty
            FROM bounds
            JOIN catalog_quote_history AS history ON history.isin = bounds.isin
                AND history.trade_date BETWEEN bounds.oldest AND ?
            ORDER BY history.isin, history.trade_date
            """,
            [*codes, last_day, days - 1, last_day],
        ).fetchall()
    finally:
        conn.close()
    out: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        out.setdefault(r["isin"], []).append(dict(r))
    return out


def latest_session_date() -> date | None:
    """The market's newest stored session — the day every period on the site ends on.

    The board's change columns end on it (not on each security's own last trade,
    see server/market/routes.py), so the card's window must too: anchored on the
    reader's calendar instead, a weekend or a holiday moved the card's «1Г» a
    session away from the board's.
    """
    conn = catalogue_storage.get_catalog_conn()
    try:
        # A restored history snapshot can lag the current session quotes. Both
        # are dated exchange records; a carried-forward quote is not a session.
        row = conn.execute("""SELECT MAX(d) AS d FROM (
            SELECT MAX(trade_date) AS d FROM catalog_quote_history
            UNION ALL
            SELECT MAX(REPLACE(trade_date, '-', '')) AS d FROM catalog_quotes
            WHERE (quantity > 0 OR turnover > 0) AND close_price > 0
              AND LENGTH(REPLACE(trade_date, '-', '')) = 8
        ) sessions""").fetchone()
    finally:
        conn.close()
    stamp = str((row["d"] if row else None) or "")
    if len(stamp) != 8 or not stamp.isdigit():
        return None
    return date(int(stamp[:4]), int(stamp[4:6]), int(stamp[6:]))


_INTRADAY_COLS = ("open_price", "high_price", "low_price", "close_price",
                  "quantity", "turnover")


# How far back past sessions are read from the exchange and openinfo.uz, and the most
# days one answer carries. What is stored stays: nothing here is deleted by age.
INTRADAY_KEEP_DAYS = int(os.getenv("INTRADAY_KEEP_DAYS", "60"))


def bulk_upsert_intraday_history(rows: list[dict]) -> int:
    """Store hourly bars from the exchange's executions log, one statement per batch.

    Same shape and same reasons as ``bulk_upsert_quote_history`` above: one
    executemany (round trips are the Postgres cost model), deduplicated on the
    full key first (PG refuses one statement touching a key twice), last write
    wins (a later read of the same session is strictly more settled — the log
    grows through the day and is immutable after it).
    """
    def _num(v: Any) -> float | None:
        try:
            return None if v is None else float(v)
        except (TypeError, ValueError):
            return None

    seen: dict[tuple[str, str, int], list[Any]] = {}
    for r in rows or []:
        isin = str(r.get("isin") or "").strip().upper()
        day = str(r.get("trade_date") or r.get("date") or "").strip().replace("-", "")
        try:
            hour = int(r.get("hour"))
        except (TypeError, ValueError):
            continue
        if not isin or not re.fullmatch(r"\d{8}", day) or not 0 <= hour <= 23:
            continue
        seen[(isin, day, hour)] = [isin, day, hour,
                                   _num(r.get("open_price") or r.get("open")),
                                   _num(r.get("high_price") or r.get("high")),
                                   _num(r.get("low_price") or r.get("low")),
                                   _num(r.get("close_price") or r.get("close")),
                                   _num(r.get("quantity")), _num(r.get("turnover"))]
    if not seen:
        return 0
    assignments = ", ".join(f"{c}=excluded.{c}" for c in _INTRADAY_COLS)
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            conn.executemany(
                f"""
                INSERT INTO catalog_intraday_history
                    (isin, trade_date, hour, {', '.join(_INTRADAY_COLS)}, updated_at)
                VALUES ({','.join('?' * (len(_INTRADAY_COLS) + 3))}, datetime('now'))
                ON CONFLICT(isin, trade_date, hour) DO UPDATE SET
                    {assignments}, updated_at=datetime('now')
                """,
                list(seen.values()),
            )
    finally:
        conn.close()
    return len(seen)


_MINUTE_SOURCES = ("uzse.uz", "openinfo.uz")


def bulk_upsert_minute_history(rows: list[dict]) -> int:
    """Store one-minute bars; a minute already stored only ever grows.

    Two sites report the same trades, either may be behind, and a minute read
    while it was in progress is short. So the read that knows more shares of a
    minute wins; of two equal ones uzse.uz's, whose trade numbers say which
    trade came first. Rows that state nothing are dropped.

    ``trades`` is how many trades the minute is made of. Minutes stored before
    they were counted have none; a second read of the same shares states it for
    them, whichever site it is from, and leaves their prices alone.
    """
    seen: dict[tuple[str, str, int], tuple] = {}
    for r in rows or []:
        isin = str(r.get("isin") or "").strip().upper()
        day = str(r.get("date") or "").replace("-", "")
        try:
            minute = int(r["minute"])
            figures = [float(r[k]) for k in ("open", "high", "low", "close", "quantity", "turnover")]
        except (KeyError, TypeError, ValueError):
            continue
        if (not isin or not re.fullmatch(r"\d{8}", day) or not 0 <= minute < 1440
                or r.get("source") not in _MINUTE_SOURCES
                or not all(math.isfinite(v) and v > 0 for v in figures)):
            continue
        key = (isin, day, minute)
        count = r.get("trades")
        if key not in seen or figures[4] >= seen[key][7]:
            seen[key] = (*key, *figures, r["source"], count if type(count) is int and count > 0 else None)
    if not seen:
        return 0
    columns = (*_INTRADAY_COLS, "source")
    held = "catalog_minute_history"
    better = f"(excluded.quantity > {held}.quantity OR excluded.source = 'uzse.uz')"
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            conn.executemany(
                f"""
                INSERT INTO catalog_minute_history
                    (isin, trade_date, minute, {', '.join(columns)}, trades, updated_at)
                VALUES ({','.join('?' * (len(columns) + 4))}, datetime('now'))
                ON CONFLICT(isin, trade_date, minute) DO UPDATE SET
                    {', '.join(f"{c}=CASE WHEN {better} THEN excluded.{c} ELSE {held}.{c} END" for c in columns)},
                    trades=CASE WHEN excluded.quantity > {held}.quantity THEN excluded.trades
                                ELSE COALESCE(excluded.trades, {held}.trades) END,
                    updated_at=datetime('now')
                WHERE excluded.quantity > {held}.quantity
                   OR (excluded.quantity = {held}.quantity AND (excluded.source = 'uzse.uz'
                       OR ({held}.trades IS NULL AND excluded.trades IS NOT NULL)))
                """,
                list(seen.values()),
            )
    finally:
        conn.close()
    return len(seen)


def _window(days: int, end: date | None) -> tuple[date, date]:
    """The first and last of ``days`` calendar days, at most ``INTRADAY_KEEP_DAYS`` of them."""
    last = end or date.today()
    days = max(1, min(int(days), INTRADAY_KEEP_DAYS))
    return date.fromordinal(max(last.toordinal() - days + 1, 1)), last


def get_minute_history(isin: str, days: int, end: date | None = None) -> list[dict[str, Any]]:
    """One security's minute bars over ``days`` calendar days up to ``end`` (today), oldest first."""
    first, last = _window(days, end)
    conn = catalogue_storage.get_catalog_conn()
    try:
        rows = conn.execute(
            f"""SELECT trade_date, minute, {', '.join(_INTRADAY_COLS)}, trades, source
                FROM catalog_minute_history WHERE isin = ? AND trade_date BETWEEN ? AND ?
                ORDER BY trade_date, minute""",
            (str(isin or "").strip().upper(), first.strftime("%Y%m%d"), last.strftime("%Y%m%d"))).fetchall()
    finally:
        conn.close()
    return [dict(row) for row in rows]


def first_minute_date(isin: str) -> str | None:
    """The oldest day (YYYYMMDD) a security has minute bars for."""
    conn = catalogue_storage.get_catalog_conn()
    try:
        row = conn.execute("SELECT MIN(trade_date) AS day FROM catalog_minute_history WHERE isin = ?",
                           (str(isin or "").strip().upper(),)).fetchone()
    finally:
        conn.close()
    return row["day"] if row else None


def minute_history_loaded() -> tuple[str | None, bool]:
    """(the oldest day any security has minutes for, whether every session is in).

    Past sessions are read back a few at a time, so a security without minutes
    may only be waiting for them. The hourly bars were there first: a day they
    have and the minutes lack is one still to come, within the days that are read
    back at all. Without hourly bars there is nothing to tell that by, and the
    answer is no.
    """
    since = (_window(INTRADAY_KEEP_DAYS, None)[0].strftime("%Y%m%d"),)
    conn = catalogue_storage.get_catalog_conn()
    try:
        oldest = conn.execute("SELECT MIN(trade_date) AS day FROM catalog_minute_history").fetchone()["day"]
        minutes, hours = ({r["trade_date"] for r in conn.execute(
            f"SELECT DISTINCT trade_date FROM {table} WHERE trade_date >= ?", since)}
            for table in ("catalog_minute_history", "catalog_intraday_history"))
    finally:
        conn.close()
    return oldest, bool(hours) and hours <= minutes


def newest_bar_before(isin: str, day: date) -> date | None:
    """The last day before ``day`` a security has bars within the day for, of either kind."""
    code, before = str(isin or "").strip().upper(), day.strftime("%Y%m%d")
    conn = catalogue_storage.get_catalog_conn()
    try:
        row = conn.execute("""SELECT MAX(d) AS day FROM (
            SELECT MAX(trade_date) AS d FROM catalog_minute_history WHERE isin = ? AND trade_date < ?
            UNION ALL
            SELECT MAX(trade_date) AS d FROM catalog_intraday_history WHERE isin = ? AND trade_date < ?
        ) stored""", (code, before, code, before)).fetchone()
    finally:
        conn.close()
    return datetime.strptime(row["day"], "%Y%m%d").date() if row and row["day"] else None


def missing_minutes(limit: int, offset: int = 0) -> dict[str, Any]:
    """Past sessions with securities that traded and have no minute bars, newest first.

    Hourly bars are made of the same trades, so a security with hours and no
    minutes is certainly missing them. A day known only from its daily figures may
    have been negotiated deals alone, which never print a bar: ``unconfirmed``.
    Days before the first stored hour or minute were never collected and are not
    listed. ``days`` is how many sessions there are in all.
    """
    today = date.today().strftime("%Y%m%d")
    lacks = "NOT EXISTS (SELECT 1 FROM {0} m WHERE m.isin = t.isin AND m.trade_date = t.trade_date)"
    minutes, hours = (lacks.format(table) for table in ("catalog_minute_history", "catalog_intraday_history"))
    conn = catalogue_storage.get_catalog_conn()
    try:
        first = conn.execute("""SELECT MIN(d) AS day FROM (
            SELECT MIN(trade_date) AS d FROM catalog_minute_history
            UNION ALL
            SELECT MIN(trade_date) AS d FROM catalog_intraday_history
        ) stored""").fetchone()["day"]
        if not first:
            return {"days": 0, "items": []}
        found = {"isins": conn.execute(f"""SELECT DISTINCT t.trade_date AS day, t.isin AS isin
                FROM catalog_intraday_history t WHERE t.trade_date < ? AND {minutes}""", (today,)).fetchall(),
                 "unconfirmed": conn.execute(f"""SELECT DISTINCT t.trade_date AS day, t.isin AS isin
                FROM catalog_quote_history t WHERE t.trade_date >= ? AND t.trade_date < ?
                  AND t.quantity > 0 AND {minutes} AND {hours}""", (first, today)).fetchall()}
    finally:
        conn.close()
    by_day: dict[str, dict[str, Any]] = {}
    for kind, rows in found.items():
        for row in rows:
            by_day.setdefault(row["day"], {"date": row["day"], "isins": [], "unconfirmed": []})[kind].append(row["isin"])
    newest = sorted(by_day, reverse=True)
    return {"days": len(newest), "items": [
        {**by_day[day], "isins": sorted(by_day[day]["isins"]), "unconfirmed": sorted(by_day[day]["unconfirmed"])}
        for day in newest[offset:offset + limit]]}


# The minute sizes the chart offers; each divides the hour, so buckets sit on the clock.
CHART_MINUTES = (1, 3, 5, 10, 15, 30, 60)


def get_interval_history(isin: str, days: int, minutes: int, end: date | None = None) -> list[dict[str, Any]]:
    """Bars of ``minutes`` for one security, keyed by the minute each starts on.

    Rolled up from the stored minutes, so a day's volume is the same at every
    interval; a bucket nobody traded in has no bar. The hour also has its own
    store, which reaches back further. At 60 each day shows whichever of the
    two holds more of its shares, the minutes on a tie. Below that a day
    without any minutes shows its hours, each marked ``hourly``: left out, it
    would read as a day without trades. One day never mixes the two.
    ``trades`` is known for a bar only when it is for each of its minutes.
    """
    bars: dict[tuple[str, int], dict[str, Any]] = {}
    for row in get_minute_history(isin, days, end):
        key = (row["trade_date"], row["minute"] // minutes * minutes)
        bar = bars.get(key)
        if bar is None:
            bars[key] = {**row, "minute": key[1]}
            continue
        bar["high_price"] = max(bar["high_price"], row["high_price"])
        bar["low_price"] = min(bar["low_price"], row["low_price"])
        bar["close_price"] = row["close_price"]
        bar["quantity"] += row["quantity"]
        bar["turnover"] += row["turnover"]
        bar["trades"] = bar["trades"] + row["trades"] if bar["trades"] and row["trades"] else None
    by_day: dict[str, list[dict[str, Any]]] = {}
    for (day, _), bar in bars.items():
        by_day.setdefault(day, []).append(bar)
    hourly: dict[str, list[dict[str, Any]]] = {}
    for row in get_intraday_history(isin, days, end):
        hourly.setdefault(row["trade_date"], []).append({**row, "minute": row["hour"] * 60})
    for day, rows in hourly.items():
        if day not in by_day:
            by_day[day] = rows if minutes == 60 else [{**row, "hourly": True} for row in rows]
        elif minutes == 60 and sum(r["quantity"] or 0 for r in rows) > sum(r["quantity"] for r in by_day[day]):
            by_day[day] = rows
    return [bar for day in sorted(by_day) for bar in by_day[day]]


def get_intraday_history(isin: str, days: int = 7, end: date | None = None) -> list[dict[str, Any]]:
    """Hourly bars for one security over the last ``days`` CALENDAR days (to ``end``), oldest first.

    Calendar days, not sessions, unlike ``get_quote_history``: the hourly view
    answers "what happened this week", and stretching a quiet security's last
    active week under a «1Н» label would date the chart wrong. The chart falls
    back to daily closes for the days this table has nothing for.
    """
    code = str(isin or "").strip().upper()
    return get_intraday_histories([code], days, end or date.today()).get(code, [])


def get_intraday_histories(isins: Sequence[str], days: int, as_of: date) -> dict[str, list[dict[str, Any]]]:
    codes = list(dict.fromkeys(code for code in isins if code))
    if not codes:
        return {}
    days = max(1, min(int(days), INTRADAY_KEEP_DAYS))
    cutoff = max(as_of.toordinal() - days + 1, 1)
    conn = catalogue_storage.get_catalog_conn()
    try:
        rows = conn.execute(
            f"""SELECT isin, trade_date, hour, {', '.join(_INTRADAY_COLS)}
                FROM catalog_intraday_history
                WHERE isin IN ({', '.join('?' for _ in codes)}) AND trade_date BETWEEN ? AND ?
                ORDER BY isin, trade_date, hour""",
            [*codes, date.fromordinal(cutoff).strftime("%Y%m%d"), as_of.strftime("%Y%m%d")],
        ).fetchall()
    finally:
        conn.close()
    result = {}
    for row in rows:
        point = dict(row)
        result.setdefault(point.pop("isin"), []).append(point)
    return result


def get_all_quotes() -> dict[str, dict[str, Any]]:
    """Every stored exchange quote, keyed by ISIN."""
    conn = catalogue_storage.get_catalog_conn()
    try:
        rows = conn.execute(
            f"SELECT isin, {', '.join(_QUOTE_COLS)}, updated_at FROM catalog_quotes"
        ).fetchall()
    finally:
        conn.close()
    return {r["isin"]: dict(r) for r in rows}


_LISTING_COLS = (
    "ticker", "isin", "name", "share_type", "listing_date", "shares_outstanding",
    # «Номинальная стоимость» — the exchange states it as `parval` on the security
    # card for both shares and bonds. Nullable: a card that leaves it at zero has
    # not stated a par, and a zero par is not a fact about any security.
    "nominal",
    "reference_price", "last_price", "last_trade_date", "open_price", "high_price",
    "low_price", "volume", "market_cap",
)


def _plausible_shares(ticker: str, row: dict, stored: tuple | None) -> dict:
    """Decide the share count to store: exchange count, else the one we hold.

    openinfo's ``list_shares`` is not a reliable source. The same request comes
    back with different counts — twelve organizations flipped between two values
    on 2026-09-29 (AGMK 606M/187M, UZTL 277M/157M, KASU 6.1 трлн/32 млрд) — and
    UzAuto Motors came back as 1 344 000 017 200, a capital-sized figure that put
    the market at 76 500 трлн сум. So:

      * a count read from the exchange (``shares_source == "uzse"``, or its
        checked-in copy ``"registry"``) replaces the stored one, if plausible;
      * otherwise the stored count stands, if it is plausible;
      * openinfo's count only fills a gap — nothing stored, or nothing plausible.

    Plausible: shares × par within the charter capital, since a class's shares
    at par are part of it and never more (UZMT: 5 000× over). The ceiling is the
    larger of the card's charter and the ones the issuer filed on its balance
    sheet (``filed_charter_capital``): the card lags a capitalisation of profit
    into shares, so it would hold every bank's current count above it. Without a charter
    to judge by, any positive count is taken as plausible. The last resort is
    no count at all — an empty cap is honest, an absurd one is not.
    ``stored`` is the row's (shares_outstanding, nominal) before this upsert.
    """
    def num(v: Any) -> float | None:
        try:
            v = float(v)
        except (TypeError, ValueError):
            return None
        return v if v > 0 else None

    old_shares, old_nominal = stored if stored else (None, None)
    charter = max([c for c in [num(row.get("charter_capital")),
                               *(num(v) for v in row.get("filed_charter_capital") or [])] if c],
                  default=None)
    nominal = num(row.get("nominal")) or num(old_nominal)

    def fits(shares: float | None) -> bool:
        if not shares:
            return False
        return not (charter and nominal) or shares * nominal <= charter * 1.05

    new, old = num(row.get("shares_outstanding")), num(old_shares)
    if row.get("shares_source") in ("uzse", "registry") and fits(new):
        keep = new
    elif fits(old):
        keep = old
    elif fits(new):
        keep = new
    else:
        keep = None
    if keep == new:
        return row
    if new is not None and not fits(new) or old is not None and not fits(old):
        logging.getLogger(__name__).warning(
            "listings: %s share count new=%s stored=%s (par %s, charter %s) — using %s",
            ticker, new, old, nominal, charter, keep)
    price = num(row.get("last_price")) or num(row.get("reference_price"))
    return {**row, "shares_outstanding": keep,
            "market_cap": keep * price if keep and price else None}


# An issuer's classes at par add up to its charter capital exactly — ALKB, UZMK
# and AGMK all matched openinfo's ustav_capitalization to the soum against the
# exchange's own counts (2026-10-06). The slack is for rounding, not for a
# missing issue: a count 0.5% short is a count from before the last issue.
_CHARTER_TOLERANCE = 0.005
_SHARE_REGISTRY_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "config", "share_registry.json")
_share_registry_memo: dict[str, dict] | None = None


def _share_registry() -> dict[str, dict]:
    """ticker → {shares, par, ...} from config/share_registry.json, read once."""
    global _share_registry_memo
    if _share_registry_memo is None:
        import json

        try:
            with open(_SHARE_REGISTRY_PATH, encoding="utf-8") as fh:
                classes = json.load(fh).get("classes") or {}
            _share_registry_memo = {str(t).upper(): v for t, v in classes.items()}
        except (OSError, ValueError):
            logging.getLogger(__name__).exception("share registry unreadable")
            _share_registry_memo = {}
    return _share_registry_memo


_negotiated_memo: dict[str, dict] | None = None


def _negotiated_executions() -> dict[str, dict]:
    """ticker → the archived negotiated deal a price-less class is valued at.

    ``negotiated_executions`` in config/share_registry.json; see its _about.
    """
    global _negotiated_memo
    if _negotiated_memo is None:
        import json

        try:
            with open(_SHARE_REGISTRY_PATH, encoding="utf-8") as fh:
                deals = json.load(fh).get("negotiated_executions") or {}
            _negotiated_memo = {str(t).upper(): v for t, v in deals.items()}
        except (OSError, ValueError):
            logging.getLogger(__name__).exception("share registry unreadable")
            _negotiated_memo = {}
    return _negotiated_memo


def _parse_day(v: Any) -> date | None:
    """A trade date as the collector writes it: ISO, DD.MM.YYYY or YYYYMMDD."""
    from datetime import datetime

    s = str(v or "").strip()[:10]
    for fmt in ("%Y-%m-%d", "%d.%m.%Y", "%Y%m%d"):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def _traded_cap(row: dict, shares: Any) -> float | None:
    """A share class's cap, from a price it actually traded at — never its par.

    The reference price of a class that never trades is its par (AGMK at
    3 914, UZNG at 500): a cap built on it is the V9 fiction, so a class with
    no trade date gets none. An old trade is still a trade: its cap is shown
    on the board, and the multiples refuse it as a stale price on their own
    (``public_contract.market_class_input``).
    """
    try:
        shares = float(shares) if shares else None
        price = float(row.get("last_price") or 0) or None
    except (TypeError, ValueError):
        return None
    if _parse_day(row.get("last_trade_date")) is None:
        price = None
    return shares * price if shares and price and shares > 0 and price > 0 else None


def _charter_counts(group: list[dict], stored: dict[str, tuple]) -> list[dict]:
    """Hold one issuer's share counts to its charter capital.

    ``_plausible_shares`` judges a class alone and only from above, so a count
    from before the issuer's last share issue passes it for ever: openinfo still
    lists UZMK at 43 322 393 shares against a charter of 3,73 трлн at a 5 000 par
    (745 192 635 shares), and the board priced the company 15x too cheap. An
    issuer's classes at par add up to its charter, so:

      * the share registry, if its counts add up to a charter, or if no charter
        shows more capital than they account for (an issue the exchange has
        registered and the next balance has not reached yet);
      * else the classes at par already add up to the charter — keep them;
      * else a single class of share is the card's charter / par, exactly;
      * else (two classes, split unknown) no count — an empty cap, not a stale one.

    The charter is the card's ``ustav_capitalization`` or any the issuer filed
    on its recent balance sheets (``filed_charter_capital``). The card is not
    kept current: on 2026-10-12 it held HMKB, ALKB, MCBA and GRBK at charters
    from before their last capitalisation of profit — Hamkorbank at 107,8 млрд
    against the 646,6 млрд on its own Q2 2026 balance and in the exchange's
    register — so the exchange's counts were refused and the banks lost their
    capitalisation, P/E and P/B. The registry
    goes first for the same reason: openinfo's counts fit the stale card (GRBK
    1 297 млн shares against a 130 млрд card; 4 997 млн on the exchange and a
    500 млрд charter on its balance), and a fit to a stale charter is no proof.
    The register is also ahead of the balances: TRSB's 2 000 млн shares on
    10-07 against 1 000 млн on its Q2 2026 balance. A charter ABOVE the register
    is the one sign it went stale, so that alone sets it aside — and an issuer
    the register holds takes openinfo's counts only against the card, never
    against a balance older than the register.

    ``group`` is the issuer's equity rows (UZ7… ISINs) from one collector pass.
    """
    log = logging.getLogger(__name__)

    def num(v: Any) -> float | None:
        try:
            v = float(v)
        except (TypeError, ValueError):
            return None
        return v if v > 0 else None

    cards = {num(r.get("charter_capital")) for r in group} - {None}
    filed = {num(v) for r in group for v in r.get("filed_charter_capital") or []} - {None}
    if len(cards) > 1 or not (cards or filed):
        return group
    card = next(iter(cards), None)
    charters = sorted(({card} if card else set()) | filed)

    def fits(total: float) -> bool:
        return any(abs(total - c) <= _CHARTER_TOLERANCE * c for c in charters)

    pars = [num(r.get("nominal")) or num((stored.get(r["ticker"]) or (None, None))[1])
            for r in group]
    counts = [num(r.get("shares_outstanding")) for r in group]
    complete = None not in pars and None not in counts
    def with_count(row: dict, shares: float | None, source: str | None) -> dict:
        return {**row, "shares_outstanding": shares, "shares_source": source,
                "market_cap": _traded_cap(row, shares)}

    tickers = [r["ticker"] for r in group]
    registry = _share_registry()
    # Every class the registry holds for this issuer: by ticker, or by the issuer
    # code in the ISIN (UZ7 + five digits), so a class the card labels otherwise
    # or this pass skipped (GRBKP, UZNG's untraded ordinary) still counts.
    stems = {str(r.get("isin") or "").upper()[:8] for r in group}
    issuer_entries = {t: e for t, e in registry.items()
                      if t in tickers or str(e.get("isin") or "").upper()[:8] in stems}
    by_isin = {str(e.get("isin") or "").upper(): e for e in issuer_entries.values()}
    entries = [registry.get(t) or by_isin.get(str(r.get("isin") or "").upper())
               for t, r in zip(tickers, group)]
    # The card's own equity list, not just the rows that reached this batch: a
    # delisted preferred class still holds its share of the charter.
    classes_on_card = max(int(r.get("org_equity_classes") or 0) for r in group)
    if (complete and len(group) == classes_on_card and len(group) >= len(issuer_entries)
            and all(r.get("shares_source") == "uzse" for r in group)):
        # A fresh set of exchange counts corroborated by a filed capital total
        # takes precedence over an older exchange snapshot. The filing uses thousand UZS.
        issued = sum(count * par for count, par in zip(counts, pars))
        if any(abs(issued - capital) <= 1000 for capital in filed):
            return [with_count(row, count, "uzse") for row, count in zip(group, counts)]
    registered = sum(float(e["shares"]) * float(e["par"]) for e in issuer_entries.values())
    if None not in entries and len(issuer_entries) >= classes_on_card and (
            fits(registered) or registered >= max(charters) * (1 - _CHARTER_TOLERANCE)):
        log.info("listings: %s share counts from the registry (charter %s)", tickers, charters)
        return [with_count(r, float(e["shares"]), "registry") for r, e in zip(group, entries)]
    if issuer_entries:
        charters = [card] if card else []
    if complete and fits(sum(c * p for c, p in zip(counts, pars))):
        # The counts stand; the cap is rebuilt from a traded price all the same
        # (UZIN's ordinary line fits its charter but has only ever had its par).
        return [with_count(r, c, r.get("shares_source")) for r, c in zip(group, counts)]
    if len(group) == 1 and classes_on_card == 1 and pars[0] and card:
        shares = round(card / pars[0])
        log.info("listings: %s share count %s = charter %s / par %s (was %s)",
                 tickers[0], shares, card, pars[0], counts[0])
        return [with_count(group[0], float(shares), "charter")]
    if not complete:
        # A class with no count or no par gives the charter nothing to be
        # compared with: the cap was already incomplete, not shown to be wrong.
        return group
    log.warning("listings: %s share counts %s at par %s do not add up to charter %s "
                "and no registry entry fits — capitalisation withheld",
                tickers, counts, pars, charters)
    return [with_count(r, None, None) for r in group]


def bulk_upsert_listings(rows: list[dict]) -> int:
    """Overwrite the exchange-listing registry from an externally-computed batch.

    Pushed by the collector (where openinfo is reachable) so prod can show
    listed-but-inactive issuers on the market board even though they are missing
    from the live uzse-stock feed. Keyed by security ticker (ordinary + preferred
    lines are distinct rows, e.g. KSCM / KSCMP).
    """
    def _num(v: Any) -> float | None:
        try:
            return None if v is None or v == "" else float(v)
        except (TypeError, ValueError):
            return None

    conn = catalogue_storage.get_catalog_conn()
    n = 0
    try:
        judged: list[dict] = []
        stored_by_ticker: dict[str, tuple] = {}
        for r in rows or []:
            ticker = str(r.get("ticker") or "").strip().upper()
            if not ticker or ticker in DELISTED_TICKERS:
                # Deleted from the site: an older collector build still emits
                # these, and the upsert would silently resurrect them.
                continue
            stored = conn.execute(
                "SELECT shares_outstanding, nominal FROM catalog_listings WHERE ticker=?",
                (ticker,)).fetchone()
            stored = (stored[0], stored[1]) if stored else None
            stored_by_ticker[ticker] = stored
            judged.append({**_plausible_shares(ticker, r, stored), "ticker": ticker})
        # Then each issuer's equity classes together, against its charter.
        issuers: dict[str, list[int]] = {}
        for i, r in enumerate(judged):
            if r.get("org_id") and str(r.get("isin") or "").upper().startswith("UZ7"):
                issuers.setdefault(str(r["org_id"]), []).append(i)
        for idx in issuers.values():
            for i, r in zip(idx, _charter_counts([judged[i] for i in idx], stored_by_ticker)):
                judged[i] = r
        # Every share's cap, grouped or not — no cap at par: rows with a pinned
        # ISIN or no card carry no org, and a card whose counts it cannot judge
        # comes back as it went in.
        judged = [{**r, "market_cap": _traded_cap(r, r.get("shares_outstanding"))}
                  if str(r.get("isin") or "").upper().startswith("UZ7") else r
                  for r in judged]
        with conn:
            for r in judged:
                ticker = r["ticker"]
                conn.execute(
                    """
                    INSERT INTO catalog_listings
                        (ticker, isin, name, share_type, listing_date, shares_outstanding,
                         nominal,
                         reference_price, last_price, last_trade_date, open_price, high_price,
                         low_price, volume, market_cap, updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
                    ON CONFLICT(ticker) DO UPDATE SET
                        isin=excluded.isin, name=excluded.name, share_type=excluded.share_type,
                        listing_date=excluded.listing_date,
                        shares_outstanding=excluded.shares_outstanding,
                        -- A collector build from before the column existed sends
                        -- nothing for the par, and that nothing must not erase it.
                        nominal=COALESCE(excluded.nominal, catalog_listings.nominal),
                        reference_price=excluded.reference_price, last_price=excluded.last_price,
                        last_trade_date=excluded.last_trade_date, open_price=excluded.open_price,
                        high_price=excluded.high_price, low_price=excluded.low_price,
                        volume=excluded.volume, market_cap=excluded.market_cap,
                        updated_at=datetime('now')
                    """,
                    (ticker, str(r.get("isin") or "") or None, str(r.get("name") or "") or None,
                     str(r.get("share_type") or "") or None, str(r.get("listing_date") or "") or None,
                     _num(r.get("shares_outstanding")), _num(r.get("nominal")),
                     _num(r.get("reference_price")),
                     _num(r.get("last_price")), str(r.get("last_trade_date") or "") or None,
                     _num(r.get("open_price")), _num(r.get("high_price")), _num(r.get("low_price")),
                     _num(r.get("volume")), _num(r.get("market_cap"))),
                )
                n += 1
    finally:
        conn.close()
    return n


def get_all_listings() -> dict[str, dict[str, Any]]:
    """Return the cached exchange-listing registry per ticker: {ticker: {...}}."""
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        f"SELECT {', '.join(_LISTING_COLS)}, updated_at FROM catalog_listings"
    ).fetchall()
    conn.close()
    return {r["ticker"]: dict(r) for r in rows
            if r["ticker"] not in DELISTED_TICKERS}


_PURGE_TABLES = (
    ("catalog_listings", "ticker"),
    ("catalog_quotes", "ticker"),
    ("catalog_companies", "ticker"),
    ("catalog_reports", "ticker"),
    ("catalog_new_reports", "ticker"),
    ("catalog_ratios", "ticker"),
    ("catalog_financials", "ticker"),
    ("facts", "entity_id"),        # org_map rows are keyed by ticker, not org id
    ("news_entities", "ticker"),   # issuer tags on news stories (story itself stays)
)


def purge_delisted(tickers: set[str] | frozenset[str] | None = None) -> dict[str, int]:
    """Delete every trace of the delisted securities from the catalog DB.

    ``bulk_upsert_listings`` is upsert-only — it never drops rows the collector
    stopped emitting — so filtering the collector alone would leave these tickers
    in a persisted volume forever. This is the deletion half: idempotent, safe to
    run on every boot, and cheap when there is nothing left to remove. Returns
    ``{table: rows_deleted}`` for the tables that actually gave up rows.
    """
    targets = {t.upper() for t in (tickers if tickers is not None else DELISTED_TICKERS)}
    if not targets:
        return {}
    placeholders = ",".join("?" * len(targets))
    params = sorted(targets)
    deleted: dict[str, int] = {}
    conn = catalogue_storage.get_catalog_conn()
    try:
        # Through dbx, not by reading SQLite's own catalog table: that table does
        # not exist on Postgres, so since the cutover this raised before deleting
        # anything and the purge only ever *looked* done — the read filters were
        # hiding the very rows it had failed to remove.
        existing = set(dbx.tables(conn))
        with conn:
            # Trade stats are keyed by ISIN, so resolve them through the registry
            # rows before those rows are deleted and the link is lost.
            if {"catalog_listings", "catalog_trade_stats"} <= existing:
                isins = [r[0] for r in conn.execute(
                    f"SELECT isin FROM catalog_listings "
                    f"WHERE UPPER(ticker) IN ({placeholders}) AND isin IS NOT NULL AND isin != ''",
                    params)]
                if isins:
                    cur = conn.execute(
                        f"DELETE FROM catalog_trade_stats WHERE isin IN ({','.join('?' * len(isins))})",
                        isins)
                    if cur.rowcount > 0:
                        deleted["catalog_trade_stats"] = cur.rowcount
            for table, column in _PURGE_TABLES:
                if table not in existing:
                    continue
                cur = conn.execute(
                    f"DELETE FROM {table} WHERE UPPER({column}) IN ({placeholders})", params)
                if cur.rowcount > 0:
                    deleted[table] = cur.rowcount
            # What a purge by ticker cannot reach. Both these tables are keyed by
            # ISIN, and the row holding both keys — the registry line — is the one
            # just deleted, so a quote for a security the mirror never named has
            # nothing left to resolve through. Left behind it survives every boot
            # and walks back onto the board without a ticker. Only for the standard
            # whole-set purge: a caller naming its own tickers gets exactly those.
            if tickers is None and DELISTED_ISINS:
                isins = sorted(DELISTED_ISINS)
                marks = ",".join("?" * len(isins))
                # The daily-close store is keyed by ISIN alone, so it outlives the
                # registry row too — a removed security's price series has no
                # reader left, but keeping it would mean the site still stores the
                # history of a company it no longer shows.
                for table in ("catalog_quotes", "catalog_trade_stats", "catalog_quote_history"):
                    if table not in existing:
                        continue
                    cur = conn.execute(
                        f"DELETE FROM {table} WHERE UPPER(isin) IN ({marks})", isins)
                    if cur.rowcount > 0:
                        deleted[table] = deleted.get(table, 0) + cur.rowcount
    finally:
        conn.close()
    if deleted:
        catalogue_settings.logger.info("purged delisted securities: %s", deleted)
    return deleted


# Days banked as sessions before board NC was kept out of the session
# (2026-10-10): each was four NC executions at the nominal, the same member on
# both sides, and the exchange's own daily history leaves it at zero. Fixed at
# the source since; these rows predate the fix, and the COALESCE upsert can never
# blank them, so they are removed here. A row the exchange page re-banks for the
# same day (its zero-quantity carried close) is correct and harmless.
OFF_SESSION_DAYS: frozenset[tuple[str, str]] = frozenset({
    ("UZ7055870008", "20260824"),  # ORFI — 883,8 млрд at 1 250
    ("UZ7055560005", "20260828"),  # INFB — 146,1 млрд at 1 000
})


def purge_off_session_days(days: frozenset[tuple[str, str]] | None = None) -> dict[str, int]:
    """Delete sessions that were only off-session deals. Idempotent, run on boot."""
    targets = sorted(days if days is not None else OFF_SESSION_DAYS)
    if not targets:
        return {}
    deleted: dict[str, int] = {}
    conn = catalogue_storage.get_catalog_conn()
    try:
        existing = set(dbx.tables(conn))
        with conn:
            for table in ("catalog_quote_history", "catalog_intraday_history", "catalog_minute_history",
                          "catalog_trade_stats"):
                if table not in existing:
                    continue
                for isin, day in targets:
                    cur = conn.execute(
                        f"DELETE FROM {table} WHERE UPPER(isin) = ? AND trade_date = ?", (isin, day))
                    if cur.rowcount > 0:
                        deleted[table] = deleted.get(table, 0) + cur.rowcount
    finally:
        conn.close()
    if deleted:
        catalogue_settings.logger.info("purged off-session days: %s", deleted)
    return deleted
