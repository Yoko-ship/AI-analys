"""Reading without an account, on the website and in the mobile app.

Neither asks visitors to sign in before they see market data (for the app,
uzstock-mobile DECISIONS.md D-19): each asks for a guest pass once and sends it
as ``X-App-Guest`` with its data reads.

A pass opens exactly what a free member can read, and only for reading. It is
not an account: every route that needs a person depends on ``_require_user``
itself and never looks at this header. Nothing about the reader is in it.

Anyone can request a pass, so it does not keep the data
secret; it makes anonymous reading countable, slow enough to be useless for
bulk copying, and possible to turn off. FLAG_APP_GUEST=0 refuses issued passes
as well as new ones, and both fall back to asking everyone to sign in.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path
import hashlib
import hmac
import os
import secrets
import time

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import JSONResponse

from db import APP_DATA_DIR
import server.auth.limits as limits
import server.http as http
import server.settings as settings
from server.auth.access import _require_user

router = APIRouter()

PASS_DAYS = 30
# The signing key is made on first use and kept with the other runtime data, so
# a restart or a release does not invalidate the passes on people's phones.
KEY_PATH = Path(APP_DATA_DIR) / "app_guest.key"

# Per minute. One phone opening a company page makes about twenty reads. Mobile
# operators put many subscribers behind one address, hence the wide gap between
# the allowance of a pass and the allowance of an address.
PASSES_PER_ADDRESS = int(os.getenv("APP_GUEST_PASSES_PER_ADDRESS", "30"))
READS_PER_PASS = int(os.getenv("APP_GUEST_READS_PER_PASS", "240"))
READS_PER_ADDRESS = int(os.getenv("APP_GUEST_READS_PER_ADDRESS", "1200"))
UPSTREAM_READS_PER_ADDRESS = int(os.getenv("APP_GUEST_UPSTREAM_READS_PER_ADDRESS", "30"))

# A simulation asks for its days one by one, up to twelve a second at 5×, each a
# small ready answer: counted apart from the reads of the pages.
STEP_ROUTES = frozenset({"/backtest/simulation/next"})
STEPS_PER_PASS = int(os.getenv("APP_GUEST_STEPS_PER_PASS", "900"))
STEPS_PER_ADDRESS = int(os.getenv("APP_GUEST_STEPS_PER_ADDRESS", "3600"))

# Reads that call another organisation's service on every request. The same goes
# for any read with refresh=true, which bypasses the stored copy.
UPSTREAM_ROUTES = frozenset({"/company/{ticker}/registry", "/news/corporate-events/detail"})


def _now() -> float:
    return time.time()


@lru_cache(maxsize=4)
def _load_key(path: Path) -> bytes:
    try:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        pass
    else:
        with os.fdopen(descriptor, "w", encoding="ascii") as handle:
            handle.write(secrets.token_hex(32))
    key = path.read_text(encoding="ascii").strip().encode("ascii")
    if len(key) < 64:
        # An empty or cut-off key would let anyone sign a pass.
        raise OSError(f"{path.name} is incomplete; delete it to create a new one")
    return key


def _sign(identity: str, expires: str) -> str:
    return hmac.new(_load_key(KEY_PATH), f"{identity}.{expires}".encode("utf-8"), hashlib.sha256).hexdigest()


def _enabled() -> bool:
    return bool(settings.FEATURE_FLAGS.get("app_guest"))


def _pass_identity(value: str) -> str | None:
    """The identity a valid, current pass was issued to, or None."""
    identity, _, rest = value.partition(".")
    expires, _, signature = rest.partition(".")
    if not identity or not (expires.isascii() and expires.isdecimal()) or not signature:
        return None
    try:
        expected = _sign(identity, expires)
    except OSError:
        http.logger.error("app guest key is unavailable", exc_info=True)
        return None
    if not hmac.compare_digest(signature.encode("utf-8"), expected.encode("ascii")):
        return None
    return identity if int(expires) > _now() else None


def _pace(request: Request, key: str, limit: int) -> None:
    if not limits._rate_limiter.allow(key, limit, 60.0):
        raise limits._rate_limited("window", limits._rate_limiter.retry_after(key, 60.0),
                                   limits.request_language(request))


def _route(request: Request) -> str:
    path = str(getattr(request.scope.get("route"), "path", ""))
    for prefix in ("/api/v2", "/api"):
        if path.startswith(prefix + "/"):
            return path[len(prefix):]
    return path


def _reaches_upstream(request: Request) -> bool:
    return _route(request) in UPSTREAM_ROUTES or "refresh" in request.query_params


def _require_reader(request: Request, authorization: str | None = Header(default=None),
                    x_app_guest: str | None = Header(default=None)):
    """A member session or, for a read, a guest pass from the mobile app."""
    if authorization or not x_app_guest or request.method not in {"GET", "HEAD"}:
        return _require_user(authorization)
    identity = _pass_identity(x_app_guest) if _enabled() else None
    if identity is None:
        raise HTTPException(status_code=401, detail="Invalid or expired guest pass",
                            headers={"X-App-Guest": "renew"})
    address = limits._client_ip(request)
    if _route(request) in STEP_ROUTES:
        _pace(request, f"app-guest-step:{identity}", STEPS_PER_PASS)
        _pace(request, f"app-guest-step-ip:{address}", STEPS_PER_ADDRESS)
        return None
    _pace(request, f"app-guest:{identity}", READS_PER_PASS)
    _pace(request, f"app-guest-ip:{address}", READS_PER_ADDRESS)
    if _reaches_upstream(request):
        _pace(request, f"app-guest-upstream:{address}", UPSTREAM_READS_PER_ADDRESS)
    return None


@router.post("/api/app/guest")
def api_app_guest(request: Request) -> JSONResponse:
    """Issue a guest pass to the mobile app."""
    if not _enabled():
        raise HTTPException(status_code=404, detail="Guest access is turned off")
    _pace(request, f"app-guest-issue:{limits._client_ip(request)}", PASSES_PER_ADDRESS)
    identity, expires = secrets.token_hex(8), int(_now()) + PASS_DAYS * 86400
    try:
        signature = _sign(identity, str(expires))
    except OSError as exc:
        http.logger.error("app guest key is unavailable", exc_info=True)
        raise HTTPException(status_code=503, detail="Guest access is temporarily unavailable") from exc
    return JSONResponse({"ok": True, "pass": f"{identity}.{expires}.{signature}", "expires_at": expires},
                        headers={"Cache-Control": "no-store"})
