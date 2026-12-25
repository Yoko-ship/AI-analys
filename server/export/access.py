"""The export's own key: it opens these GET routes and nothing else."""
from __future__ import annotations

import hmac
import os

from fastapi import Header, HTTPException, Response

from server.auth.access import PUBLISHED_PLACEHOLDER_SECRETS

# A guessable key on a public address is no key.
MIN_KEY_LENGTH = 32


def require_export_key(response: Response, x_export_key: str | None = Header(default=None)) -> None:
    key = os.getenv("EXPORT_API_KEY", "").strip()
    if len(key) < MIN_KEY_LENGTH or key.lower() in PUBLISHED_PLACEHOLDER_SECRETS:
        raise HTTPException(status_code=503, detail="Export is not configured")
    if not x_export_key or not hmac.compare_digest(x_export_key.strip().encode(), key.encode()):
        raise HTTPException(status_code=401, detail="Invalid export key")
    response.headers["Cache-Control"] = "private, no-store"
