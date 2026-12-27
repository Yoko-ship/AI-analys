"""Which published figures a blocking finding takes off the screen (§12.2).

A finding names what it found wrong — a multiple (`pe`), or a filed balance
(`balance:2026Q3`). Publication withholds fields of the multiples rows; the
two only meet here. The former code matched the finding's metric against the
row's fields directly, so «balance» and «market_cap» withheld nothing while the
badge listed them as «скрыто» (problem report 20.12.2026 §4.2: HMKB's page
showed P/B, BVPS and equity/assets under «Скрыто до исправления: баланс и всё,
что из него считается, капитализация»).

The decision is taken once, when the finding is recorded, against the board
the run audited, and stored with it: the board and the badge then read the
same list and cannot disagree.
"""
from __future__ import annotations

from typing import Any, Iterable

# Published multiples, each a field of a /api/market/multiples row.
FIELDS = ("pe", "pb", "ps", "bvps", "roe", "roa", "net_margin", "equity_assets")
# What stands on the balance sheet of the row's balance period.
BALANCE_FIELDS = ("pb", "bvps", "roe", "roa", "equity_assets")


def _same_period(a: Any, b: Any) -> bool:
    """'2025A', '2025' and '2025Q4' all name the year-end balance (the board
    writes a balance period both ways)."""
    def norm(p):
        s = str(p or "").strip().upper()
        return s[:4] + "A" if s.endswith("Q4") or (len(s) == 4 and s.isdigit()) else s
    return bool(a) and norm(a) == norm(b)


def _stands_on(row: dict[str, Any], field: str, period: Any) -> bool:
    """Whether a published figure is struck on the balance of `period`. A return
    of the unified calculation names its own months: a ROE «за 2025 год» does not
    stand on the nine months of 2026 the row's P/B is of (OCBK)."""
    months = (row.get(field) or {}).get("period") if isinstance(row.get(field), dict) else None
    if field in ("roe", "roa") and isinstance(months, dict) and months.get("end"):
        year, month = str(months["end"])[:4], int(str(months["end"])[5:7])
        return _same_period(f"{year}Q{month // 3}", period)
    return _same_period(row.get("balance_period"), period)


def _rows_of(ticker: str, board: Iterable[dict[str, Any]]) -> list[dict[str, Any]]:
    """The board rows of the issuer a ticker belongs to: every class of it."""
    t = str(ticker or "").upper()
    return [r for r in board or []
            if str(r.get("ticker") or "").upper() == t
            or t in {str(c).upper() for c in r.get("issuer_classes") or []}]


def decide(metric: str | None, ticker: str | None, board: Iterable[dict[str, Any]]) -> dict[str, list[str]]:
    """{"fields": [...], "tickers": [...]} a blocking finding withholds.

    A multiple named directly is withheld on the issuer's rows. A balance that
    does not close withholds what is built on it only if the published row
    stands on that very balance; an older period's gap withholds nothing. A
    metric no published field is built from (market_cap, revenue, a source
    record) withholds nothing: the finding is a reason, not «скрыто».
    """
    rows = _rows_of(ticker or "", board)
    tickers = sorted({str(r.get("ticker")).upper() for r in rows} | ({str(ticker).upper()} if ticker else set()))
    metric = str(metric or "")
    if metric in FIELDS:
        return {"fields": [metric], "tickers": tickers}
    if metric.startswith("balance:"):
        period = metric.split(":", 1)[1]
        fields = sorted(f for f in BALANCE_FIELDS if any(_stands_on(r, f, period) for r in rows))
        if fields:
            return {"fields": fields, "tickers": tickers}
    return {"fields": [], "tickers": tickers}


def fields_of(finding_row: dict[str, Any]) -> tuple[list[str], list[str]]:
    """(fields, tickers) a stored finding withholds. A finding recorded before
    the decision was stored withholds its metric if that is a published field."""
    decided = (finding_row.get("input") or {}).get("withholds")
    ticker = str(finding_row.get("ticker") or "").upper()
    if isinstance(decided, dict):
        return list(decided.get("fields") or []), list(decided.get("tickers") or [ticker])
    metric = finding_row.get("metric")
    return ([metric] if metric in FIELDS else []), [ticker]
