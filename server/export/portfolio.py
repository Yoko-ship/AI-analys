"""The owner's own trades. The account is fixed by the server, never by the caller."""
from __future__ import annotations

import os
from datetime import date
from typing import Any

from fastapi import HTTPException


def _ledger():
    import web_auth
    return web_auth.web_auth_store.portfolio


def _number(value: Any) -> float | None:
    return None if value is None else float(value)


def trades() -> list[dict[str, Any]]:
    account = os.getenv("EXPORT_PORTFOLIO_USER_ID", "").strip()
    if not account.isdigit():
        raise HTTPException(status_code=503, detail="Portfolio export is not configured")
    return [{"ticker": row["ticker"], "kind": row["kind"],
             "trade_date": row["trade_date"].isoformat() if isinstance(row["trade_date"], date) else row["trade_date"],
             **{name: _number(row[name]) for name in ("quantity", "price", "fees", "amount")}}
            for row in _ledger().list_transactions(int(account))]
