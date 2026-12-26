from __future__ import annotations

from fastapi import Request
from fastapi.responses import Response
from typing import Any
import hashlib
import json
import logging


logger = logging.getLogger(__name__)


def _json_safe(value):
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    if isinstance(value, tuple):
        return [_json_safe(item) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if hasattr(value, "item"):
        try:
            return value.item()
        except Exception:
            pass
    if hasattr(value, "isoformat"):
        try:
            return value.isoformat()
        except Exception:
            pass
    return str(value)


def fresh_for(seconds: int):
    """Declare, on a route that returns plain data, how long its answer stays fresh.

    Use as ``dependencies=[Depends(http.fresh_for(300))]``. It is the same
    declaration ``_etag_json`` makes with ``max_age``; for member data
    PrivateApiCacheMiddleware turns it into X-Max-Age, which the app's
    per-account memory reads (the browser's own cache stays off). An error
    answer (HTTPException) carries none of it, so a failure is never kept.
    """
    seconds = max(0, int(seconds))

    def declare_freshness(response: Response) -> None:
        if seconds:
            response.headers["Cache-Control"] = f"public, max-age={seconds}"

    declare_freshness.fresh_for_seconds = seconds
    return declare_freshness


# ---------------------------------------------------------------------------
# ТЗ v1.2 §7–§9, §4, §10.9 — one calc layer, one universe, cached by content.
# ---------------------------------------------------------------------------

def _etag_json(request: Request, payload: dict[str, Any], max_age: int) -> Response:
    """Serve a payload with a content ETag (ТЗ §10.9).

    The cache key is the data, not the clock: while the numbers have not changed
    the same response is valid however old it is. Before this, static bundles
    carried no cache header at all and the browser refetched an immutable file on
    every load.
    """
    return _etag_bytes(request, _json_bytes(payload), max_age)


def _json_bytes(payload: dict[str, Any]) -> bytes:
    return json.dumps(_json_safe(payload), ensure_ascii=False, allow_nan=False,
                      separators=(",", ":")).encode("utf-8")


def _etag_bytes(request: Request, body: bytes, max_age: int) -> Response:
    """`_etag_json` for an answer encoded beforehand."""
    # The bytes that are hashed are the bytes that are sent: a company's table is
    # megabytes, and encoding it a second time held up every other request.
    etag = '"%s"' % hashlib.sha256(body).hexdigest()[:32]
    headers = {"ETag": etag, "Cache-Control": f"public, max-age={max_age}"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)
