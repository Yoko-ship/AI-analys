"""Client of openinfo's keyed service, reports-api-v2.openinfo.uz.

The key lives only in the server's private settings (``OPENINFO_API_KEY``). It is
attached per request, never to the shared session: that session also serves the
keyless openinfo hosts and uzse.uz. Redirects are not followed, because requests
strips ``Authorization`` on a change of host but not a custom header.

``official`` turns its answers into the collectors' shapes. ``check_key`` says whether openinfo accepts
the key and which addresses the service describes; see docs/openinfo-api-key.md.
"""
from __future__ import annotations

import os
import re
from typing import Any
from urllib.parse import urljoin, urlsplit

import requests

import openinfo_http
from .settings import REPORTS_API_BASE

ENV_NAME = "OPENINFO_API_KEY"
HEADER = "X-API-Key"
TIMEOUT = 15


class KeyMissing(RuntimeError):
    """No usable key is configured; nothing was sent."""


def _key() -> str:
    return (os.getenv(ENV_NAME) or "").strip()


def _usable(key: str) -> bool:
    # requests quotes an illegal header value in its error, which would print the key.
    return bool(re.fullmatch(r"[\x21-\x7e]+", key))


def _address(path: str) -> str:
    url = urljoin(REPORTS_API_BASE + "/", path)
    if urlsplit(url).scheme != "https" or urlsplit(url).netloc != openinfo_http.KEYED_HOST:
        raise ValueError("Only the https address of the keyed openinfo service may be requested")
    return url


def _send(path: str, params: dict | None, headers: dict) -> requests.Response:
    # verify=True even under OPENINFO_VERIFY_SSL=0: the key must not reach an impostor.
    return openinfo_http.get(_address(path), params=params, timeout=TIMEOUT, headers=headers,
                             allow_redirects=False, verify=True)


def get(path: str, params: dict | None = None) -> requests.Response:
    """GET ``path`` on the keyed service with the key. Raises before sending if it cannot."""
    _address(path)
    key = _key()
    if not _usable(key):
        raise KeyMissing(f"{ENV_NAME} is not configured" if not key else f"{ENV_NAME} has characters a header cannot carry")
    return _send(path, params, {HEADER: key})


def _json(response: requests.Response) -> dict[str, Any]:
    try:
        value = response.json() if response.status_code == 200 else None
    except ValueError:
        value = None
    return value if isinstance(value, dict) else {}


def _description() -> dict[str, Any]:
    """The service's OpenAPI document: the usual address, else the one /docs names."""
    found = _json(get("/openapi.json"))
    if found.get("paths"):
        return found
    page = get("/docs")
    link = re.search(r"""\burl["']?\s*:\s*["']([^"']+)["']""", page.text) if page.status_code == 200 else None
    try:
        return _json(get(link.group(1))) if link else {}
    except ValueError:  # the page names another host
        return {}


def _plain_reads(description: dict[str, Any]) -> list[str]:
    """Addresses a GET can read with no input, those that declare a key first."""
    paths, everywhere = description.get("paths"), description.get("security")
    rows = []
    for path, methods in (paths.items() if isinstance(paths, dict) else ()):
        read = methods.get("get") if isinstance(methods, dict) else None
        if not isinstance(read, dict) or "{" in path:
            continue
        inputs = [*(methods.get("parameters") or []), *(read.get("parameters") or [])]
        # A $ref hides whether the parameter is required, so it counts as required.
        if any(not isinstance(row, dict) or row.get("required") or "$ref" in row for row in inputs):
            continue
        rows.append((not (read.get("security") or everywhere), path))
    servers = description.get("servers") or []
    base = description.get("basePath") or (servers[0].get("url") if servers and isinstance(servers[0], dict) else "") or ""
    return [base.rstrip("/") + path for _, path in sorted(rows)]


def check_key() -> dict[str, Any]:
    """Is a key configured, does openinfo accept it, and what does the service offer?

    ``accepted`` is "yes" only when one address refuses without the key and answers
    with it. Anything less is "unknown". The key itself is never in the result.
    """
    result: dict[str, Any] = {"configured": bool(_key()), "accepted": "unknown", "status_code": None,
                              "checked_path": None, "paths": [], "note": ""}
    if not result["configured"]:
        return {**result, "note": f"{ENV_NAME} is not configured"}
    if not _usable(_key()):
        return {**result, "accepted": "no", "note": f"{ENV_NAME} has characters a header cannot carry"}
    description = _description()
    paths = description.get("paths")
    result["paths"] = sorted(paths)[:200] if isinstance(paths, dict) else []
    reads = _plain_reads(description)
    if not reads:
        return {**result, "note": "The service lists no address that can be read without input" if result["paths"]
                else "The service did not return its list of addresses"}
    path = result["checked_path"] = reads[0]
    try:
        _address(path)
    except ValueError:
        return {**result, "note": "The service describes addresses on another host"}
    status = result["status_code"] = get(path).status_code
    if status in (401, 403):
        return {**result, "accepted": "no", "note": "Openinfo refused the key"}
    if status >= 300:
        return {**result, "note": f"The checked address answered {status}"}
    if _send(path, None, {}).status_code not in (401, 403):
        return {**result, "note": "The checked address answers without a key too, so it proves nothing"}
    return {**result, "accepted": "yes", "note": "Openinfo accepted the key"}
