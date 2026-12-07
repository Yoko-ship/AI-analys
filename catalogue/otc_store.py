"""Off-listing («Вне листинга») sessions: storage and the admin board's reads.

One row per security per session in ``catalog_otc_sessions``. It is a table of its
own rather than a market code inside ``catalog_quotes``: the listed quotes and
their history are read unfiltered as the shares board, the market's latest
session and every period's anchor, so an OTC row there would surface as a listed
security.

Two writers, ranked: the exchange's OTC screener states a day's figures
(``screener``); a day rebuilt from the OTC trade feed (``trades``) reproduces them
exactly when the feed was read completely, and is how history before the
screener's single day is banked. A rebuild never replaces what the screener
stated, only fills what it leaves empty (the trade count).
"""
from __future__ import annotations

from typing import Any

import catalogue.storage as catalogue_storage

SOURCE_RANK = {"screener": 2, "trades": 1}

_COLS = ("market", "ticker", "name", "close_price", "high_price", "low_price", "quantity",
         "turnover", "change_value", "change_percent", "trade_count", "last_trade_id",
         "last_trade_time", "source")
_NUMERIC = {"close_price", "high_price", "low_price", "quantity", "turnover", "change_value",
            "change_percent", "trade_count"}
# Who the issuer is never depends on which writer saw the day.
_IDENTITY = {"ticker", "name"}
_RANK_SQL = "CASE {t}.source WHEN 'screener' THEN 2 ELSE 1 END"


def _num(value: Any) -> float | None:
    try:
        return None if value is None or value == "" else float(value)
    except (TypeError, ValueError):
        return None


def _day(value: Any) -> str:
    text = str(value or "").strip().replace("-", "")[:8]
    return text if len(text) == 8 and text.isdigit() else ""


def upsert_sessions(rows: list[dict]) -> int:
    """Bank OTC sessions; a higher-ranked source wins, a lower one only fills gaps."""
    params = []
    for r in rows or []:
        isin = str(r.get("isin") or "").strip().upper()
        day = _day(r.get("trade_date"))
        source = str(r.get("source") or "").strip().lower()
        if not isin or not day or source not in SOURCE_RANK:
            continue
        values = []
        for c in _COLS:
            v = r.get(c)
            if c in _NUMERIC:
                v = _num(v)
            elif c == "last_trade_id":
                v = int(v) if isinstance(v, (int, float)) or str(v or "").isdigit() else None
            elif c == "source":
                v = source
            else:
                v = (str(v).strip() or None) if v is not None else None
            values.append(v)
        params.append([isin, day, *values])
    if not params:
        return 0
    new, old = _RANK_SQL.format(t="excluded"), _RANK_SQL.format(t="catalog_otc_sessions")
    assignments = []
    for c in _COLS:
        if c in _IDENTITY:
            assignments.append(f"{c}=COALESCE(excluded.{c}, catalog_otc_sessions.{c})")
        elif c == "source":
            assignments.append(f"source=CASE WHEN {new} >= {old} THEN excluded.source "
                               f"ELSE catalog_otc_sessions.source END")
        else:
            assignments.append(f"{c}=CASE WHEN {new} >= {old} "
                               f"THEN COALESCE(excluded.{c}, catalog_otc_sessions.{c}) "
                               f"ELSE COALESCE(catalog_otc_sessions.{c}, excluded.{c}) END")
    conn = catalogue_storage.get_catalog_conn()
    try:
        with conn:
            conn.executemany(
                f"""INSERT INTO catalog_otc_sessions (isin, trade_date, {', '.join(_COLS)}, updated_at)
                    VALUES ({','.join('?' * (len(_COLS) + 2))}, datetime('now'))
                    ON CONFLICT(isin, trade_date) DO UPDATE SET {', '.join(assignments)},
                        updated_at=datetime('now')""",
                params,
            )
    finally:
        conn.close()
    return len(params)


def get_session(trade_date: str | None = None, *, recent: int = 60) -> dict[str, Any]:
    """One OTC session (default: the newest) with each row's previous close.

    The screener states the day's change itself. A rebuilt day does not, so it is
    measured from the security's previous STORED session — dated, so the reader
    can see how far back that is.
    """
    conn = catalogue_storage.get_catalog_conn()
    try:
        sessions = [r["trade_date"] for r in conn.execute(
            "SELECT DISTINCT trade_date FROM catalog_otc_sessions ORDER BY trade_date DESC LIMIT ?",
            [max(1, int(recent))]).fetchall()]
        day = _day(trade_date) if trade_date else (sessions[0] if sessions else "")
        rows = [dict(r) for r in conn.execute(
            f"""SELECT s.isin, s.trade_date, {', '.join('s.' + c for c in _COLS)}, s.updated_at,
                       p.trade_date AS prev_close_date, p.close_price AS prev_close
                FROM catalog_otc_sessions s
                LEFT JOIN catalog_otc_sessions p
                  ON p.isin = s.isin AND p.trade_date = (
                     SELECT MAX(q.trade_date) FROM catalog_otc_sessions q
                     WHERE q.isin = s.isin AND q.trade_date < s.trade_date)
                WHERE s.trade_date = ?
                ORDER BY s.turnover DESC, s.isin""", [day]).fetchall()] if day else []
    finally:
        conn.close()
    for row in rows:
        close, prev = row.get("close_price"), row.get("prev_close")
        if row.get("change_value") is None and close is not None and prev:
            row["change_value"] = close - prev
            row["change_percent"] = (close - prev) / prev * 100
        elif row.get("change_value") is not None and close is not None:
            # The exchange's own change names the close it was measured from.
            stated = close - row["change_value"]
            if not prev or abs(stated - prev) > 1e-6 * max(1.0, abs(stated)):
                row["prev_close"], row["prev_close_date"] = stated, None
    return {"market": "SMS", "trade_date": day or None, "sessions": sessions, "rows": rows}


def get_history(isin: str, days: int = 3650) -> list[dict[str, Any]]:
    """One security's stored OTC sessions, oldest first, at most ``days`` of them."""
    conn = catalogue_storage.get_catalog_conn()
    try:
        rows = conn.execute(
            """SELECT trade_date, close_price, high_price, low_price, quantity, turnover,
                      trade_count, source
               FROM catalog_otc_sessions WHERE isin = ?
               ORDER BY trade_date DESC LIMIT ?""",
            [str(isin or "").strip().upper(), max(1, int(days))]).fetchall()
    finally:
        conn.close()
    return [dict(r) for r in reversed(rows)]
