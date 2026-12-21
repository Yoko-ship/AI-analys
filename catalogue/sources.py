"""OpenInfo catalogue transport and document retrieval adapter."""
from __future__ import annotations
from collectors.openinfo.settings import OPENINFO_API_BASE
from collectors.openinfo.settings import OPENINFO_WEB_BASE
from collectors.openinfo.settings import REQUEST_TIMEOUT
from collectors.openinfo.documents import _build_report_document, fetch_statement_period
from collectors.openinfo.transport import _json_get
from collectors.openinfo.transport import _make_session
from collectors.openinfo.spreadsheets import parse_excel_report_document
from collectors.openinfo.issuers import resolve_company
import catalogue.history as catalogue_history
from typing import Any

from collectors.openinfo.settings import OPENINFO_API_BASE
from collectors.openinfo.settings import OPENINFO_WEB_BASE
from collectors.openinfo.settings import REQUEST_TIMEOUT
from collectors.openinfo.documents import _build_report_document
from collectors.openinfo.transport import _json_get
from collectors.openinfo.transport import _make_session
from collectors.openinfo.spreadsheets import parse_excel_report_document
from collectors.openinfo.issuers import resolve_company
from urllib.parse import urlencode
import catalogue.filings as catalogue_filings
import catalogue.periods as catalogue_periods
import re
import hashlib
from datetime import date
import json


def _financial_revision(ticker, form, year, quarter, urls):
    """Actual statement changes invalidate a workbook; polling timestamps do not.

    Calculated on read so every catalogue writer, including external collectors,
    participates without maintaining a separate invalidation event pipeline.
    """
    from catalogue.storage import get_catalog_conn
    c = get_catalog_conn()
    try:
        row = c.execute('SELECT * FROM catalog_financials WHERE ticker=? AND form=? AND year=? AND quarter=?',
                        (ticker, form, year, quarter)).fetchone()
    finally:
        c.close()
    values = {k: v for k, v in dict(row or {}).items()
              if k not in {'ticker', 'updated_at', 'report_id'}}
    return hashlib.sha256(json.dumps([values, urls.get('published_at')], sort_keys=True, default=str).encode()).hexdigest()


_LEGAL_FORM_TOKENS = {
    "atb", "aj", "ak", "ato", "mchj", "qmj", "xk", "uk", "ooo", "aytb",
    "ао", "оао", "зао", "акб", "хк", "ук", "чп", "ип", "atb.", "aj.",
}


def _org_search_terms(company_name: str) -> list[str]:
    """Best-first candidate queries for openinfo's /reports/main/ search.

    openinfo's search engine fails on the full legal name (quotes + legal-form
    suffix), so we also try the de-quoted name and the bare brand token(s).
    """
    name = (company_name or "").strip()
    terms: list[str] = []
    if name:
        terms.append(name)
    cleaned = re.sub(r"""["«»“”'`]""", " ", name)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if cleaned and cleaned not in terms:
        terms.append(cleaned)
    tokens = [t for t in cleaned.split(" ") if t]
    brand = [t for t in tokens if t.lower().strip(".") not in _LEGAL_FORM_TOKENS]
    phrase = " ".join(brand).strip()
    if phrase and phrase not in terms:
        terms.append(phrase)
    if brand and brand[0] not in terms:
        terms.append(brand[0])
    return terms


def _fetch_main_results(session: Any, company_name: str, org_id: Any) -> tuple[list[dict], str | None]:

    """Read all filing approvals for an issuer, including filings under former names."""
    filters = [{"organization_id": org_id}] if str(org_id).isdigit() else []
    filters.extend({"search": query} for query in _org_search_terms(company_name))
    for criteria in filters:
        try:
            payload = _json_get(session, "/reports/main/", {"page": 1, "page_size": 200, **criteria})
        except Exception:
            continue
        if isinstance(payload, dict) and payload.get("next") and isinstance(payload.get("count"), int):
            if payload["count"] > 20 * len(payload.get("results") or ()):
                if "organization_id" in criteria:
                    # Some deployments ignore the issuer filter and return the market-wide listing.
                    continue
                identity = _json_get(session, "/reports/unified-financial-reports/",
                                     {"organization": org_id, "page": 1, "page_size": 1})
                tax_numbers = {str(item.get("organization_inn", "")) for item in identity.get("results", [])
                               if str(item.get("organization_id")) == str(org_id)}
                if len(tax_numbers) != 1 or not re.fullmatch(r"[0-9]{9}", next(iter(tax_numbers), "")):
                    raise RuntimeError("OpenInfo listing exceeded the bounded discovery window without a confirmed issuer tax number")
                criteria = {"search": tax_numbers.pop()}
                payload = _json_get(session, "/reports/main/", {"page": 1, "page_size": 200, **criteria})
        results = list(payload.get("results") or []) if isinstance(payload, dict) else []
        seen = {str(r.get("id")) for r in results}
        for page in range(2, 21):
            batch = payload.get("results") or []
            if not batch or (not payload["next"] if "next" in payload else len(batch) < 200):
                break
            payload = _json_get(session, "/reports/main/", {"page": page, "page_size": 200, **criteria})
            fresh = [r for r in payload.get("results", []) if str(r.get("id")) not in seen]
            if payload.get("results") and not fresh:
                raise RuntimeError("OpenInfo repeated a report-listing page; discovery is incomplete")
            results.extend(fresh)
            seen.update(str(r.get("id")) for r in fresh)
        else:
            if payload.get("next") or ("next" not in payload and len(payload.get("results") or []) >= 200):
                raise RuntimeError("OpenInfo listing exceeded the bounded discovery window")
        filtered = [r for r in results if str(r.get("organization")) == str(org_id)]
        if filtered:
            org_type = next(((r.get("properties") or {}).get("org_type") for r in filtered
                             if (r.get("properties") or {}).get("org_type")), None)
            return filtered, org_type
    return [], None


def additional_annual_forms(session, org_id, approvals, indexed, errors):
    """Resolve approved annuals omitted from an issuer's accounting-form index."""
    from nsbu_periods import approved_annual_year

    known = {str(row.get("id")) for row in indexed if type(row.get("reporting_year")) is int}
    extra = []
    for approval in approvals:
        properties = approval.get("properties") or {}
        family = properties.get("org_type")
        record_id = str(approval.get("object_id") or "")
        parent = str(approval.get("id") or "")
        if (approval.get("report_type") != "NSBU" or properties.get("report_type") != "annual"
                or str(approval.get("organization")) != str(org_id) or approval.get("status") != "approved"
                or family not in {"bank", "jsc", "insurance", "microfinance", "llc"}
                or record_id in known or not record_id.isdigit() or not parent.isdigit()):
            continue
        route = "jsc" if family == "llc" else family
        try:
            detail = _json_get(session, f"/reports/{route}/annual/{record_id}/")
            year = approved_annual_year(org_id, detail)
            if (str((detail.get("organization") or {}).get("id")) != str(org_id)
                    or str(detail.get("id")) != record_id or str(detail.get("parent_id")) != parent
                    or detail.get("status") != "approved" or year is None
                    or not detail.get("balance_sheet_report") or not detail.get("financial_results_report")
                    or not approval.get("pub_date") or detail.get("pub_date") != approval["pub_date"]):
                raise ValueError("Annual statement does not match the approval or fiscal year-end")
            extra.append({"id": record_id, "object_id": record_id, "reporting_year": year,
                          "pub_date": approval["pub_date"], "combined_form": route, "pdf_id": parent,
                          "properties": properties})
        except Exception as exc:
            errors.append(f"NSBU annual {route}/{record_id}: {exc}")
    return extra


def _nsbu_export_urls(report_id: Any, period_type: str, org_type: str | None,
                      pdf_id: Any = None) -> tuple[str | None, str | None]:
    """Build (pdf_url, excel_url) for an NSBU accounting-report from its ids.

    NSBU records come from the ``/reports/accounting-report/`` endpoint, whose
    shape carries the financial line-items but no document URLs. The Excel export
    takes this record's own id (plus the period type and the issuer's
    ``org_type`` — without a correct org_type it returns HTTP 400, so excel_url
    is omitted when org_type is unknown).

    The PDF endpoint ``/ru/reports/to_pdf<id>/`` lives in a DIFFERENT id space:
    it takes the unified-feed record id, not this one. Passing the accounting id
    there serves whatever OTHER issuer's filing happens to sit at that feed id —
    measured 2026-08-09: UZML's annual 6021 rendered a cotton gin's quarterly.
    So the PDF link is built only from an explicitly supplied ``pdf_id`` (see
    ``_unified_pdf_id_map``); with none, no link is better than a wrong one.
    """
    if not report_id:
        return None, None
    pdf_url = f"{OPENINFO_WEB_BASE}/ru/reports/to_pdf{pdf_id}/" if pdf_id else None
    excel_url = None
    if org_type:
        excel_url = f"{OPENINFO_API_BASE}/reports/export-excel/?" + urlencode(
            {"report_type": period_type, "org_type": org_type, "report_id": report_id, "lang": "ru"}
        )
    return pdf_url, excel_url


def _unified_pdf_id_map(session: Any, org_id: Any) -> dict[str, dict[str, Any]]:
    """Accounting object id → {pdf_id, pub_date}, for one issuer.

    The unified feed is the only place the two id spaces meet: each record
    carries its own id (the ``to_pdf`` namespace) and a ``report_link`` whose
    tail is the accounting-report object id the structured sync works with.
    It is also the only source of a PUBLICATION date for an accounting record,
    which _effective_annual_year needs: the accounting-report endpoint itself
    carries nothing but the (often mis-stamped) reporting_year.
    """
    out: dict[str, dict[str, Any]] = {}
    if not org_id:
        return out
    for page in range(1, 6):
        try:
            payload = _json_get(session, "/reports/unified-financial-reports/",
                                {"format": "json", "page": page, "page_size": 200,
                                 "organization": org_id})
        except Exception:
            break
        results = list(payload.get("results") or []) if isinstance(payload, dict) else []
        for rec in results:
            m = re.search(r"/reports/[a-z]+/[a-z]+/(\d+)/?$", str(rec.get("report_link") or ""))
            if m and rec.get("id"):
                out[m.group(1)] = {"pdf_id": rec["id"], "pub_date": rec.get("pub_date")}
        if len(results) < 200 or not (isinstance(payload, dict) and payload.get("next")):
            break
    return out


_ANNUAL_RECORD_EXCLUSIONS: set[tuple[str, str]] = {("11", "261")}


_ORG_TYPE_CANDIDATES = ("jsc", "bank", "insurance", "microfinance")


def _probe_org_type(session: Any, form2_records: list[dict], period_type: str) -> str | None:
    """Discover an issuer's org_type by probing the Excel export endpoint.

    openinfo's /reports/main/ search misses some issuers outright — names that
    tokenize to a single useless letter (e.g. "O'zqishloqelektrqurilish" → "O")
    return no org-matched records, so _fetch_main_results yields org_type=None and
    no NSBU Excel URL can be built (financials then stay empty). The export itself
    works once the right org_type label is supplied, so we try each candidate
    against a real report id and keep the first that returns a genuine .xlsx
    (HTTP 200 + spreadsheet content-type; a wrong org_type returns HTTP 400).
    """
    report_id = next(
        (doc.get("id") for rec in form2_records if (doc := _build_report_document(rec)).get("id")),
        None,
    )
    if not report_id:
        return None
    for org_type in _ORG_TYPE_CANDIDATES:
        url = _nsbu_export_urls(report_id, period_type, org_type)[1]
        try:
            resp = session.get(url, stream=True, timeout=REQUEST_TIMEOUT)
            ctype = (resp.headers.get("content-type") or "").lower()
            resp.close()
        except Exception:  # noqa: BLE001 — any transport error just means "try next"
            continue
        if resp.status_code == 200 and ("spreadsheet" in ctype or "officedocument" in ctype):
            return org_type
    return None


def cached_report_excel_data(ticker: str, form: str, year: int, quarter: int) -> dict[str, Any]:
    """Read the selected filing's stored workbooks without downloading on a table read."""
    from collectors.openinfo import cache, settings
    urls = catalogue_filings.get_report_urls(ticker, form, year, quarter) or {}
    revision = _financial_revision(ticker, form, year, quarter, urls)
    documents = {}
    changed = False
    for url in {urls.get('excel_url'), urls.get('excel_url_form1')} - {None, ''}:
        parsed = cache._get_excel_cache(url) or cache.retained_filing_workbook(url)
        if (parsed and parsed.get('ok') and parsed.get('parser_version') == settings.EXCEL_PARSER_VERSION
                and not catalogue_periods.header_period_conflict(parsed, year, quarter, urls.get('published_at'), url,
                                                                period_source=urls.get('period_source'))):
            if parsed.get('financial_revision') == revision:
                documents[url] = {**parsed, 'source_url': url}
            else:
                changed = True
    if changed:
        from reporting import store
        store.enqueue(ticker, f'filing-workbook:{form}:{year}:{quarter}:{revision}:{date.today().isoformat()}')
    income = documents.get(urls.get('excel_url'))
    balance = documents.get(urls.get('excel_url_form1') or urls.get('excel_url'))
    error = None if income or balance else 'Selected filing workbook is not cached'
    if changed:
        error = 'Selected filing workbook is awaiting source verification'
    return {'ok': bool(income or balance), 'income': income, 'balance': balance, 'error': error}


def fetch_report_excel_data(ticker: str, form: str, year: int, quarter: int, *,

                            use_snapshot_cache: bool = True, revalidate_cached: bool = False) -> dict[str, Any]:

    urls = catalogue_filings.get_report_urls(ticker, form, year, quarter)

    if not urls:

        return {"ok": False, "income": None, "balance": None, "error": "Report not found in catalog"}



    session = _make_session()
    revision = _financial_revision(ticker, form, year, quarter, urls) if use_snapshot_cache else None
    refresh_options = {'revalidate_cached': True} if revalidate_cached else {}

    income: dict | None = None

    balance: dict | None = None

    errors: list[str] = []



    if urls.get("excel_url"):

        doc = {"excel_url": urls["excel_url"], "id": None, "object_id": None,
               "financial_revision": revision,

               "published_at": urls.get("published_at"), "period_type": urls.get("period_type"),

               "report_form": form, "title": urls.get("title")}

        try:

            parsed = (parse_excel_report_document(session, doc, **refresh_options) if use_snapshot_cache

                      else catalogue_history._parse_workbook_uncached(session, doc["excel_url"]))

            conflict = (catalogue_periods.header_period_conflict(parsed, year, quarter, urls.get("published_at"), doc["excel_url"],
                                                                period_source=urls.get("period_source"))

                        if parsed.get("ok") else None)

            if conflict:

                # Every figure writer reads workbooks through here; one whose

                # header names another period must not be stored as this one.

                errors.append(f"income/main: {conflict}")

            elif parsed.get("ok"):

                income = parsed

            else:

                errors.append(f"income/main: {parsed.get('error')}")

        except Exception as exc:

            errors.append(f"income/main: {exc}")



    if urls.get("excel_url_form1"):

        # OpenInfo commonly puts both NSBU forms in one workbook and publishes

        # the same URL for the income and balance links. Reuse the successful

        # parse: downloading it twice made a single transient second request

        # turn an otherwise valid filing into a partial workbook.

        if urls["excel_url_form1"] == urls.get("excel_url") and income is not None:

            balance = income

        else:

            doc1 = {"excel_url": urls["excel_url_form1"], "id": None, "object_id": None,
                    "financial_revision": revision,

                    "published_at": urls.get("published_at"), "period_type": urls.get("period_type"),

                    "report_form": form, "title": urls.get("title")}

            try:

                parsed1 = (parse_excel_report_document(session, doc1, **refresh_options) if use_snapshot_cache

                           else catalogue_history._parse_workbook_uncached(session, doc1["excel_url"]))

                conflict1 = (catalogue_periods.header_period_conflict(parsed1, year, quarter, urls.get("published_at"), doc1["excel_url"],
                                                                  period_source=urls.get("period_source"))

                             if parsed1.get("ok") else None)

                if conflict1:

                    errors.append(f"balance: {conflict1}")

                elif parsed1.get("ok"):

                    balance = parsed1

                else:

                    errors.append(f"balance: {parsed1.get('error')}")

            except Exception as exc:

                errors.append(f"balance: {exc}")



    ok = income is not None or balance is not None

    if not urls.get("excel_url") and not urls.get("excel_url_form1"):

        errors.append("No Excel document is linked to this filing")

    return {

        "ok": ok,

        "income": income,

        "balance": balance,

        "error": "; ".join(errors) if errors and not ok else None,

        "warnings": errors if ok and errors else [],

    }
