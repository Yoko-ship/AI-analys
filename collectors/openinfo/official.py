"""Filings, meeting notices and material facts from openinfo's keyed service.

Each reader answers in the shape of the keyless feed it stands beside, so callers
can use either. An answer is whole or it is an error: a refused key, a failed page
or a list that does not add up raises, and the caller reads the keyless feed.

What the keyed service does not say: the number the keyless feed gives a fact
across all types (``global_fact_id``). Here a fact is named by type and number.
"""
from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from typing import Any

import requests

from . import reports_api

PAGE_SIZE = 100
MAX_PAGES = 40

# kind -> (report form, period), as the keyless feed names them.
REPORT_KINDS = {
    "jsc-quarter": ("NSBU", "quarter"), "jsc-annual": ("NSBU", "annual"),
    "bank-quarter": ("NSBU", "quarter"), "bank-annual": ("NSBU", "annual"),
    "insurance-quarter": ("NSBU", "quarter"), "insurance-annual": ("NSBU", "annual"),
    "microfinance-quarter": ("NSBU", "quarter"),
    "msfo": ("MSFO", None), "audition": ("AUDITION", None),
}

# Child tables are named without the keyless service's prefix; these differ further.
_TABLES = {
    "votingresults": "facts_voting_results", "decisionswording": "facts_decisions_wording",
    "candidateinformation": "facts_candidate_info", "security": "facts_security",
    "compensationforexecutives": "facts_compensation_for_executives",
    "informationchange": "factsinformationchanges", "listsubsidiaries": "factslistsubsiadiaries",
    "listofbranch": "factslistofbranches",
}

# Choices this service sends as a bare code ("5") where the keyless one sends the
# words ("другие"). Without openinfo's list of codes they are left out, not shown.
_CODED = {37: ("stock_type", "stock_kind", "buyout_reason")}

_types: dict[Any, dict[str, Any]] | None = None


class Incomplete(RuntimeError):
    """The keyed service answered with something other than a complete list."""


# What a caller catches to read the keyless feed instead.
UNAVAILABLE = (reports_api.KeyMissing, Incomplete, requests.RequestException, ValueError)


def _read(path: str, params: dict | None = None) -> dict[str, Any]:
    response = reports_api.get(path, params)
    if response.status_code != 200:
        raise Incomplete(f"{path} answered {response.status_code}")
    body = response.json()
    if not isinstance(body, dict):
        raise Incomplete(f"{path} did not answer with an object")
    return body


def _rows(path: str, **filters: Any) -> list[dict[str, Any]]:
    found: dict[Any, dict[str, Any]] = {}
    for page in range(1, MAX_PAGES + 1):
        body = _read(path, {**filters, "page": page, "page_size": PAGE_SIZE})
        if not isinstance(body.get("results"), list):
            raise Incomplete(f"{path} returned no list")
        found.update((row["id"], row) for row in body["results"] if isinstance(row, dict) and row.get("id"))
        # ``count`` ends the list, not ``next``: an empty list names a next page for ever.
        if len(found) == body.get("count"):
            return list(found.values())
        if not body["results"] or not body.get("next"):
            # Paging over a changing list can repeat one row and skip another.
            raise Incomplete(f"{path} listed {len(found)} of {body.get('count')}")
    raise Incomplete(f"{path} is longer than {MAX_PAGES} pages")


def _since(moment: datetime) -> str:
    return moment.replace(tzinfo=None, microsecond=0).isoformat()


def _newest_first(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(rows, key=lambda row: str(row.get("pub_date") or ""), reverse=True)


def _issuers() -> dict[str, dict[str, Any]]:
    return {str(row["id"]): row for row in _rows("/v1/organizations")}


def reports(since: datetime) -> list[dict[str, Any]]:
    """Reports of every kind published since ``since`` (Tashkent time), newest first."""
    out = []
    for kind, (form, period) in REPORT_KINDS.items():
        for row in _rows(f"/v1/reports/{kind}", pub_date_gte=_since(since)):
            out.append({"id": row["id"], "object_id": row["id"], "organization": row.get("organization_id"),
                        "organization_name": None, "pub_date": row.get("pub_date"), "report_form": form,
                        "period_type": period, "title": row.get("title")})
    return _newest_first(out)


def meeting_notices(since: datetime) -> list[dict[str, Any]]:
    """Notices of shareholder meetings published since ``since``, newest first."""
    rows = _rows("/v1/announcements", an_type="meetings", pub_date_gte=_since(since))
    issuers = _issuers() if rows else {}
    out = []
    for row in rows:
        issuer = issuers.get(str(row.get("organization_id")))
        if not issuer:  # the directory lists active issuers only
            raise Incomplete(f"announcement {row['id']} has no named issuer")
        out.append({"id": row["id"], "organization_id": row["organization_id"],
                    "organization_name": issuer.get("short_name_text") or issuer.get("full_name_text"),
                    "ticker": issuer.get("exchange_ticket_name"), "title": row.get("title"),
                    "meeting_date": row.get("meeting_date"), "pub_date": row.get("pub_date")})
    return _newest_first(out)


def _fact_types() -> dict[Any, dict[str, Any]]:
    global _types
    if _types is None:
        _types = {row["id"]: row for row in _rows("/v1/fact-types")}
    return _types


def _stored_shape(row: dict[str, Any], kind: dict[str, Any], issuer: dict[str, Any] | None = None) -> dict[str, Any]:
    issuer = issuer or (row.get("organization") if isinstance(row.get("organization"), dict) else None) or {}
    out: dict[str, Any] = {}
    for key, value in row.items():
        if isinstance(value, list):
            out[_TABLES.get(key) or "facts" + re.sub(r"\d+$", "", key)] = value
        elif key in _CODED.get(kind.get("num"), ()) and re.fullmatch(r"\d+", str(value)):
            out[key] = None
        else:
            out[key] = value
    out.update(object_id=row["id"], organization=row.get("organization_id") or issuer.get("id"),
               organization_short_name=issuer.get("short_name_text"),
               organization_short_name_text=issuer.get("short_name_text"), organization_name=issuer.get("full_name_text"),
               organization_ticket_name=issuer.get("exchange_ticket_name"), type=row.get("type_id"),
               fact_number=kind.get("num"), fact_title=kind.get("title"), fact_short_title=kind.get("short_title"),
               pub_date=str(row.get("pub_date") or "")[:19])
    return out


def fact_records(since: datetime) -> list[dict[str, Any]]:
    """Material facts of every type published since ``since``, newest first.

    One list per type, so this is ~46 requests where the keyless feed needs one.
    ``id`` is None: see the module's note on the number this service does not give.
    """
    kinds, issuers = _fact_types(), _issuers()
    numbers = sorted({kind["num"] for kind in kinds.values()})
    with ThreadPoolExecutor(max_workers=4) as pool:
        lists = list(pool.map(lambda n: _rows(f"/v1/facts/{n}", pub_date_gte=_since(since)), numbers))
    out = []
    for number, rows in zip(numbers, lists):
        for row in rows:
            kind = kinds.get(row.get("type_id")) or {"num": number}
            shaped = _stored_shape(row, kind, issuers.get(str(row.get("organization_id"))))
            out.append({**shaped, "id": None, "pub_date": shaped["pub_date"].replace("T", " ")})
    return _newest_first(out)


def fact_detail(object_id: Any, *, number: Any = None, type_id: Any = None) -> dict[str, Any]:
    """One fact with its tables, by public number, or by the type id a keyless answer carries."""
    if number is None:
        number = (_fact_types().get(type_id) or {}).get("num")
    if not number or not str(object_id or "").isdigit():
        raise Incomplete("the filing has no public number")
    row = _read(f"/v1/facts/{number}/{object_id}")
    if str(row.get("id")) != str(object_id):
        raise Incomplete(f"asked for fact {number}/{object_id}, got {row.get('id')}")
    return _stored_shape(row, row.get("fact_type") or {"num": int(number)})
