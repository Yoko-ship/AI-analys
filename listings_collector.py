"""Collect the exchange-listing registry (openinfo info_rfb) + last trade.

Runs where openinfo.uz is reachable. For every catalogued issuer it reads the
org's RFB securities (ISIN, shares outstanding, reference price, listing date)
from ``/home/organizations/{org_id}/`` and the last trade from
``/iuzse/conclusions/``, producing one row per security (ordinary + preferred
are separate rows). ``collector_financials`` pushes these to prod so that
issuers listed on RFB Tashkent but absent from the live uzse-stock feed (no
recent trades) still appear on the market board, tagged inactive.
"""
from __future__ import annotations

import html as _html
import logging
import re
from datetime import date, timedelta
from typing import Any

import requests

import reports_catalog as rc
import catalogue.market_store as catalogue_market_store
import catalogue.snapshots as catalogue_snapshots
import catalogue.storage as catalogue_storage
import corporate_actions
from delisted import DELISTED_TICKERS
from entity_resolver import ISIN_OVERRIDES, ORG_OVERRIDES
from company_catalog import VERIFIED_SECURITY_ISSUERS
from collectors.openinfo.settings import OPENINFO_API_BASE
from collectors.openinfo.transport import _json_get, _make_session
from securities_catalog import get_securities_map
import uzse_access  # noqa: F401 — refuses uzse.uz unless UZSE_ENABLED=1 (see the module)

log = logging.getLogger("listings")

# openinfo stock_type codes → the market feed's share_type vocabulary.
_STOCK_TYPE = {"01": "ordinary", "02": "preferred"}
_CONCLUSIONS_LOOKBACK_DAYS = 3650

# UZSE (RFB Tashkent) site — fallback source of the issued-share count for
# issuers openinfo omits from info_rfb (empty isin_codes).
_UZSE_BASE = "https://uzse.uz"
_SCREENER_ISINS: dict[str, str] | None = None

# The exchange card does not publish the listing date. Keep exact dates for
# securities whose ISIN has to be pinned while openinfo catches up.
_LISTING_DATE_OVERRIDES: dict[str, str] = {
    "DRBK": "2026-08-28",
}


def _uzse_screener_isins(session: Any) -> dict[str, str]:
    """ticker → ISIN for every UZSE-listed stock (openinfo's screener proxy).

    Recovers the ISIN of issuers whose openinfo org detail carries no RFB
    securities, so their share count can still be read from UZSE. Memoized.
    """
    global _SCREENER_ISINS
    if _SCREENER_ISINS is not None:
        return _SCREENER_ISINS
    out: dict[str, str] = {}
    for page in range(1, 12):
        try:
            data = _json_get(session, "/iuzse/stock-screener/",
                             {"mkt_id": "STK", "page_size": 100, "page": page})
        except Exception:  # noqa: BLE001
            break
        results = (data.get("results") or []) if isinstance(data, dict) else (data or [])
        if not results:
            break
        for r in results:
            tk = str(r.get("ticker") or "").strip().upper()
            isin = str(r.get("isin_code") or "").strip().upper()
            if tk and isin:
                out.setdefault(tk, isin)
        if len(results) < 100:
            break
    _SCREENER_ISINS = out
    return out


_BOND_NOMINAL_CACHE: dict[str, float | None] = {}


def _uzse_bond_nominal(isin: str) -> float | None:
    """Bond par value from UZSE's BND page ("Номинал (UZS)").

    openinfo's info_rfb carries no reference price for exchange bonds, so a
    never-traded bond row had no cap at all. UZSE publishes the par value;
    outstanding face value (count × par) is the standard size metric for a
    bond and is what the board's cap column shows for these rows. Fetched with
    browser headers — uzse.uz answers 406 to JSON-accepting clients.
    """
    if isin in _BOND_NOMINAL_CACHE:
        return _BOND_NOMINAL_CACHE[isin]
    val: float | None = None
    try:
        resp = requests.get(
            f"{_UZSE_BASE}/isu_infos/BND",
            params={"isu_cd": isin, "locale": "ru"},
            headers={"User-Agent": "Mozilla/5.0", "Accept": "text/html"},
            timeout=30,
        )
        text = re.sub(r"<[^>]+>", "|", _html.unescape(resp.text))
        cells = [c.strip() for c in re.sub(r"\|+", "|", re.sub(r"[ \t]+", " ", text)).split("|") if c.strip()]
        for i, c in enumerate(cells):
            if "Номинал" in c and i + 1 < len(cells):
                val = _num(cells[i + 1].replace("\xa0", "").replace(" ", "").replace(",", ""))
                break
    except Exception:  # noqa: BLE001
        val = None
    _BOND_NOMINAL_CACHE[isin] = val
    return val


_BOND_SERIES_CACHE: dict[str, dict[str, Any]] = {}


def _uzse_bond_series(session: Any, isin: str) -> dict[str, Any] | None:
    """Par value and issue size for a bond ISIN, from the exchange's own card.

    ``/isu_infos/{isin}/detail`` answers with the whole ISSUER, not one line:
    asking about ACMT2B5 returns all four ACMT series, each with ``parval`` and
    ``list_shrs``. One request therefore fills every bond of that issuer, which
    is why the result is cached under each ISIN in the response and not only
    under the one asked for — the walk below then costs one request per issuer
    instead of one per series.
    """
    if isin in _BOND_SERIES_CACHE:
        return _BOND_SERIES_CACHE[isin]
    try:
        data = session.get(f"{_UZSE_BASE}/isu_infos/{isin}/detail",
                           params={"locale": "ru"}, timeout=30).json()
    except Exception:  # noqa: BLE001
        _BOND_SERIES_CACHE[isin] = None
        return None
    for rec in (data if isinstance(data, list) else [data]):
        if not isinstance(rec, dict) or rec.get("error"):
            continue
        for sh in rec.get("shares") or []:
            code = str(sh.get("isu_cd") or "").strip().upper()
            if not code:
                continue
            parval, count = _num(sh.get("parval")), _num(sh.get("list_shrs"))
            _BOND_SERIES_CACHE[code] = {
                "isin": code,
                "ticker": str(sh.get("isu_srt_cd") or "").strip().upper() or None,
                # The issuer's own name, for the issuers that file bonds but no
                # financials and so are absent from the catalog's org map.
                "issuer": rec.get("company_name"),
                # A par of 0 is the card's way of saying "not stated" (the OACM
                # share line carries exactly that) — it is not a par of zero.
                "nominal": parval if parval else None,
                "issue_volume": count if count else None,
            }
    _BOND_SERIES_CACHE.setdefault(isin, None)
    return _BOND_SERIES_CACHE[isin]


def collect_bond_reference_rows(listing_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The issue reference for every exchange bond (ТЗ Дополнение 1 §А.4).

    §А.3 recorded that no endpoint publishes a nominal and built the whole bond
    contour inert on that finding. Half of it does not hold: the exchange's own
    security card carries ``parval`` (100 000 across the ACMT series) and its BND
    page prints "Номинал (UZS)" outright. So the par and the issue size are read
    from the exchange, and the price starts reading as a percentage of par.

    The coupon rate, the maturity date and the payment schedule are genuinely
    absent — searched for on the issue page and in the card, they are not there.
    Those columns are left NULL on purpose: ``is_complete`` stays false, every
    yield metric keeps its ``no_bond_reference`` status, and a fabricated coupon
    never enters the table. Takes the listing rows already collected so the walk
    costs no second pass over openinfo.
    """
    session = _make_session()
    rows: list[dict[str, Any]] = []
    for row in listing_rows or []:
        isin = str(row.get("isin") or "").strip().upper()
        ticker = str(row.get("ticker") or "").strip().upper()
        # UZ6… is the exchange's bond range; UZ7… is equity.
        if not ticker or not isin.startswith("UZ6"):
            continue
        series = _uzse_bond_series(session, isin) or {}
        nominal = series.get("nominal")
        if nominal is None:
            # Fall back to the HTML card, which states the par in words when the
            # JSON line for this series is missing from the issuer's record.
            nominal = _uzse_bond_nominal(isin)
        if nominal is None:
            log.info("bond %s (%s): exchange states no par value", ticker, isin)
            continue
        rows.append({
            "ticker": ticker,
            "isin": isin,
            "nominal": nominal,
            "currency": "UZS",
            "issue_volume": series.get("issue_volume") or _num(row.get("shares_outstanding")),
            "issuer": series.get("issuer") or row.get("name"),
            "source_url": f"{_UZSE_BASE}/isu_infos/BND?isu_cd={isin}",
        })
    log.info("bond reference: %d issues with a par value from the exchange", len(rows))
    return rows


def _uzse_share_count(session: Any, isin: str) -> float | None:
    """Issued share count from UZSE's isu_infos detail endpoint.

    openinfo omits ``list_shares`` for some issuers (empty isin_codes); UZSE
    returns it as ``shares[].list_shrs`` from ``/isu_infos/{isin}/detail`` (a
    JSON list of yearly issuance records). Prefers the share record whose ISIN
    matches, else the first with a count.
    """
    try:
        data = session.get(f"{_UZSE_BASE}/isu_infos/{isin}/detail",
                           params={"locale": "ru"}, timeout=30).json()
    except Exception:  # noqa: BLE001
        return None
    records = data if isinstance(data, list) else [data]
    fallback: float | None = None
    for rec in records:
        for sh in (rec.get("shares") or []) if isinstance(rec, dict) else []:
            count = _num(sh.get("list_shrs"))
            if count and str(sh.get("isu_cd") or "").upper() == isin.upper():
                return count
            if count and fallback is None:
                fallback = count
    return fallback


_UZSE_EQUITY_CACHE: dict[str, dict | None] = {}


def _uzse_equity(session: Any, isin: str) -> dict | None:
    """Authoritative share count + last trade for an equity ISIN, from UZSE.

    openinfo's ``info_rfb.list_shares``/``price`` are frequently stale or carry an
    older denomination (pre-issuance count, par-value redenomination), which skewed
    the board's market cap — verified against uzse.uz, 38/109 tickers disagreed,
    almost all because the share count was off while the price already matched the
    exchange. UZSE (the exchange's own registry) publishes the current ``list_shrs``
    and last ``trade_price`` at ``/isu_infos/{isin}/detail``. Returns
    ``{shares, price, date, mktcap}`` for the line whose ISIN matches, or None.
    Cached per ISIN; fetched with the paced browser session.
    """
    if isin in _UZSE_EQUITY_CACHE:
        return _UZSE_EQUITY_CACHE[isin]
    result: dict | None = None
    try:
        data = session.get(f"{_UZSE_BASE}/isu_infos/{isin}/detail",
                           params={"locale": "ru"}, timeout=30).json()
        for rec in (data if isinstance(data, list) else [data]):
            if not isinstance(rec, dict) or rec.get("error"):
                continue
            for sh in rec.get("shares") or []:
                if str(sh.get("isu_cd") or "").upper() == isin.upper():
                    ticker = str(sh.get("isu_srt_cd") or "").strip().upper()
                    parval = corporate_actions.current_par(ticker, sh.get("parval"))
                    result = {
                        "shares": _num(sh.get("list_shrs")),
                        "price": _num(sh.get("trade_price")),
                        "date": sh.get("executions_date"),
                        "mktcap": _num(rec.get("market_capitalization")),
                        # The share's PAR — «номинальная стоимость» — as the
                        # exchange's own card states it (AGBA 1 168 sums, and the
                        # preferred line carries the same par). A zero is the
                        # card's way of saying "not stated", never a par of zero,
                        # so it lands as absent.
                        "nominal": parval if parval else None,
                    }
                    break
            if result:
                break
    except Exception:  # noqa: BLE001
        result = None
    _UZSE_EQUITY_CACHE[isin] = result
    return result


def _num(v: Any) -> float | None:
    try:
        return None if v in (None, "", "-") else float(v)
    except (TypeError, ValueError):
        return None


def _fmt_date(v: Any) -> str | None:
    """openinfo listing_date is 'YYYYMMDD' → 'YYYY-MM-DD'."""
    s = str(v or "").strip()
    if len(s) == 8 and s.isdigit():
        return f"{s[:4]}-{s[4:6]}-{s[6:]}"
    return s or None


def _known_equities() -> dict[str, dict[str, Any]]:
    """Every equity the application already knows, keyed by ticker.

    OpenInfo's issuer card is not a complete security universe: quiet but still
    listed shares often have ``status_rfb=false`` and an empty ``isin_codes``.
    The securities catalog retains their exchange ISIN and lets the collector
    ask OpenInfo/UZSE for the current share count and last execution directly.
    """
    try:
        securities = get_securities_map()
    except Exception:  # noqa: BLE001 — the OpenInfo walk can still continue
        log.exception("could not read the securities catalog for listing fallback")
        return {}
    return {
        str(ticker or "").strip().upper(): row
        for ticker, row in (securities or {}).items()
        if str((row or {}).get("type") or "stock").lower() == "stock"
        and str((row or {}).get("isin") or "").strip().upper().startswith("UZ7")
    }


def _verified_isin(ticker: str) -> str | None:
    """The exchange ISIN verified for this ticker against its OpenInfo issuer, if exactly one.

    ABKZ's card (org 78) lists no security at all, the catalog held none and
    the screener proxy omits it, so its row carried no ISIN and never saw its
    last trade (uzse.uz: 20.05.2025, 6 100). Unlike an ISIN_OVERRIDES pin, this
    does not declare the card untrustworthy; it only fills an empty answer.
    """
    wanted = str(ticker or "").strip().upper()
    isins = {isin.upper() for (tk, isin) in VERIFIED_SECURITY_ISSUERS if tk.upper() == wanted}
    return next(iter(isins)) if len(isins) == 1 else None


def _known_equity_row(session: Any, ticker: str, security: dict[str, Any],
                      *, name: str | None = None) -> dict[str, Any] | None:
    """Rebuild one listing row from its known ISIN and source records.

    Prices come from OpenInfo's conclusions archive; issued shares and the
    exchange control value come from UZSE's security detail. This is the same
    source pair used for regular ``info_rfb`` rows, but it also works when the
    issuer card omits the security altogether. With uzse.uz off on the server
    the count comes from the checked-in share registry instead, the exchange's
    own figure as last read (TGMQ, MXUS: their openinfo cards are empty).
    """
    ticker = str(ticker or "").strip().upper()
    isin = str(security.get("isin") or "").strip().upper()
    if not ticker or not isin:
        return None
    uz = _uzse_equity(session, isin) or {}
    shares = uz.get("shares") or _uzse_share_count(session, isin)
    entry = catalogue_market_store._share_registry().get(ticker) or {}
    if str(entry.get("isin") or "").upper() != isin:
        entry = {}
    source = "uzse" if shares else None
    if not shares and entry:
        shares, source = float(entry["shares"]), "registry"
    last = _last_conclusion(session, isin)
    last_close = _num(last.get("close")) if last else None
    uz_price = _num(uz.get("price"))
    if uz_price:
        if last_close and 0.9 <= (last_close / uz_price) <= 1.1:
            last_price = last_close
        else:
            last = None
            last_price = uz_price
    else:
        last_price = last_close
    if last:
        last_trade_date = last.get("date")
    elif uz.get("date"):
        parts = str(uz["date"]).split(".")
        last_trade_date = (f"{parts[2]}-{parts[1]}-{parts[0]}"
                           if len(parts) == 3 else uz["date"])
    else:
        last_trade_date = None
    return {
        "ticker": ticker,
        "isin": isin,
        "name": name or security.get("name") or ticker,
        "share_type": (security.get("share_type")
                       or ("preferred" if security.get("is_preferred") else "ordinary")),
        "listing_date": None,
        "shares_outstanding": shares,
        "nominal": uz.get("nominal") or (entry.get("par") if source == "registry" else None),
        "reference_price": None,
        "last_price": last_price,
        "last_trade_date": last_trade_date,
        "open_price": _num(last.get("open")) if last else None,
        "high_price": _num(last.get("high")) if last else None,
        "low_price": _num(last.get("low")) if last else None,
        "volume": _num(last.get("trading_value")) if last else None,
        "market_cap": (shares * last_price) if (shares and last_price) else None,
        # Both counts above come from the exchange's own registry, read live
        # or (``registry``) from the checked-in copy.
        "shares_source": source,
    }


def _org_ids() -> dict[str, str]:
    """ticker → org_id from the local catalog (already resolved by sync_all)."""
    conn = catalogue_storage.get_catalog_conn()
    rows = conn.execute(
        "SELECT ticker, org_id FROM catalog_companies "
        "WHERE org_id IS NOT NULL AND org_id != ''"
    ).fetchall()
    conn.close()
    result = {r["ticker"]: ORG_OVERRIDES.get(r["ticker"], str(r["org_id"])) for r in rows}
    # Some issuers (e.g. UTHK) never land in catalog_companies because discovery's
    # screener TIN join misses them, yet they carry an explicit ORG_OVERRIDES pin
    # and real facts under that org. Seed those override-only tickers so the org
    # map still joins the org's facts to the ticker in get_all_ratios.
    for tk, org in ORG_OVERRIDES.items():
        result.setdefault(tk, str(org))
    return result


def _last_conclusion(session: Any, isin: str) -> dict[str, Any] | None:
    """Latest OHLC trade point for an ISIN, or None if it has never traded."""
    end = date.today()
    start = end - timedelta(days=_CONCLUSIONS_LOOKBACK_DAYS)
    try:
        payload = _json_get(
            session, "/iuzse/conclusions/",
            {"isu_cd": isin, "start_date": start.isoformat(), "end_date": end.isoformat()},
        )
    except Exception:  # noqa: BLE001 — no history just means no last trade
        return None
    points = (payload.get("results") or []) if isinstance(payload, dict) else []
    if not points:
        return None
    points.sort(key=lambda p: str(p.get("date") or ""))
    return points[-1]


def _org_detail(session: Any, org_id: str) -> dict:
    """An organization card whose share counts two reads agree on.

    openinfo answers the same request differently: six reads of UzAuto Motors
    (org 102) on 2026-09-29 gave ``list_shares`` 1 344 000 017 200 five times and
    270 000 000 once, and an earlier read 270 784 703 — the one that matches its
    charter capital at a 5 000 par. The capital-sized figure reached the board and
    put the market at 76 500 трлн сум. So a count is taken only when two reads
    give the same number (a third read breaks a tie); a line with no agreement
    publishes no count, and the stored one is judged by the upsert instead.
    """
    def read() -> dict:
        resp = session.get(f"{OPENINFO_API_BASE}/home/organizations/{org_id}/", timeout=30)
        resp.raise_for_status()
        return resp.json()

    def counts(detail: dict) -> dict[str, Any]:
        rfb = (detail.get("info_rfb") or {}) if isinstance(detail, dict) else {}
        return {str(ic.get("isu_cd") or "").upper(): ic.get("list_shares")
                for ic in rfb.get("isin_codes") or []}

    first = read()
    reads = [counts(first), counts(read())]
    if reads[0] != reads[1]:
        reads.append(counts(read()))
    rfb = (first.get("info_rfb") or {}) if isinstance(first, dict) else {}
    for ic in rfb.get("isin_codes") or []:
        isin = str(ic.get("isu_cd") or "").upper()
        seen = [r.get(isin) for r in reads if r.get(isin) is not None]
        agreed = next((v for v in seen if seen.count(v) >= 2), None)
        if agreed != ic.get("list_shares"):
            log.warning("org %s %s: openinfo share counts disagree across reads %s — using %s",
                        org_id, isin, seen, agreed)
        ic["list_shares"] = agreed
    return first


_CHARTER_LINE = re.compile(r"^(?:\d+\.\s*)?устав(?:ный|ной) капитал")


def _filed_charters(session: Any, org_id: str) -> list[float]:
    """«Уставный капитал» from the issuer's last three quarterly balances, in soum.

    The card's ``ustav_capitalization`` is not kept current: on 2026-10-12 it
    gave Hamkorbank 107,8 млрд (its count before profit was capitalised into
    shares) while the bank's own Q2 2026 balance — and the exchange's register —
    stood at 646,6 млрд. The upsert holds the share counts to these figures as
    well as to the card's. Three quarters, both columns, because a filing can
    carry a typo (GRBK's Q2 2026 dropped a zero: 50 млрд for 500 млрд); an
    exact fit to any of them is still a fit to a charter the issuer filed.
    Lines are in thousands of soum; «Задолженность учредителей по вкладам в
    уставный капитал» is a receivable, not the charter, and does not match.
    """
    try:
        reports = _json_get(session, f"/reports/accounting-report/{org_id}/",
                            {"accounting_type": "form1", "report_type": "quarter"})
    except Exception:  # noqa: BLE001 — the card's charter still judges alone
        log.warning("org %s: balance sheets unreadable — charter from the card only", org_id)
        return []
    if isinstance(reports, dict):
        reports = reports.get("results") or []

    def when(report: dict) -> tuple[int, int]:
        quarter = re.search(r"Q(\d)", str(report.get("period") or ""))
        return int(report.get("reporting_year") or 0), int(quarter.group(1)) if quarter else 0

    charters: set[float] = set()
    for report in sorted((r for r in reports or [] if isinstance(r, dict)), key=when)[-3:]:
        for line in report.get("accounting_report") or []:
            if _CHARTER_LINE.match(str(line.get("title") or "").strip().lower()):
                charters.update(v * 1000 for v in (_num(line.get("value1")), _num(line.get("value2")))
                                if v and v > 0)
    return sorted(charters)


def _discover_org(session: Any, ticker: str, isin: str,
                  cache: dict[str, dict]) -> str | None:
    """The openinfo org whose card lists ``isin``, searched for by ticker.

    openinfo's search matches the exchange ticker on the card
    (``exchange_ticket_name``) but not an ISIN. A preferred line is usually
    filed under its ordinary's ticker, so ``XXXP`` is also tried as ``XXX``.
    A candidate counts only when its card carries the ISIN itself; the card
    read lands in ``cache`` so the walk does not read it again.
    """
    isin = isin.strip().upper()
    if not isin.startswith("UZ7"):
        return None
    queries = [ticker] + ([ticker[:-1]] if ticker.endswith("P") and len(ticker) > 1 else [])
    for query in queries:
        try:
            payload = _json_get(session, "/home/organizations/", {"search": query})
        except Exception:  # noqa: BLE001 — no lookup leaves the fallback row
            log.warning("listings: openinfo search for %s failed", query)
            return None
        results = (payload.get("results") or []) if isinstance(payload, dict) else []
        for org in results:
            listed = set(re.findall(r"[A-Z0-9]+", str(org.get("exchange_ticket_name") or "").upper()))
            org_id = str(org.get("id") or "")
            if not org_id or query not in listed or org_id in cache:
                continue
            try:
                detail = _org_detail(session, org_id)
            except Exception:  # noqa: BLE001
                log.warning("org %s (%s) detail fetch failed", org_id, ticker)
                continue
            cache[org_id] = detail
            rfb = (detail.get("info_rfb") or {}) if isinstance(detail, dict) else {}
            if any(str(ic.get("isu_cd") or "").strip().upper() == isin
                   for ic in rfb.get("isin_codes") or []):
                return org_id
    return None


def _pinned_isin_code(ticker: str, isin: str, rfb: dict[str, Any]) -> dict[str, Any]:
    """The security line for a ticker whose ISIN is pinned.

    A pin says the card cannot be trusted to NAME the issuer's securities
    (DRBK's org carries Asia Insurance's AISK), not that it is wrong about a
    security it lists under that very ISIN. Where it does list it, the card's
    class code and count stand: the pin used to stamp every pinned line «01»,
    so ORFIP — openinfo stock_type 02, 400 000 shares, which with ORFI's
    2 867 124 015 make up the bank's 3 584 405 018 750 charter at a 1 250 par
    exactly — was published as a second ORDINARY line with no count. The count
    is the openinfo fallback the exchange's own still replaces, as on any row.
    """
    card = next((ic for ic in rfb.get("isin_codes") or []
                 if str(ic.get("isu_cd") or "").strip().upper() == isin.upper()), None) or {}
    return {
        "ticker": ticker,
        "isu_cd": isin,
        "stock_type": str(card.get("stock_type") or "01"),
        "listing_date": _LISTING_DATE_OVERRIDES.get(ticker) or card.get("listing_date"),
        "list_shares": card.get("list_shares"),
        "card_listed": bool(card),
    }


def collect_listing_rows() -> list[dict[str, Any]]:
    """One row per RFB-registered security across all catalogued issuers."""
    session = _make_session()
    org_ids = _org_ids()
    known_equities = _known_equities()
    org_detail_cache: dict[str, dict] = {}
    filed_charter_cache: dict[str, list[float]] = {}
    seen_tickers: set[str] = set()
    rows: list[dict[str, Any]] = []

    def walk(orgs: dict[str, str]) -> None:
        for ticker, org_id in orgs.items():
            detail = org_detail_cache.get(org_id)
            if detail is None:
                # Many tickers share an org (common + preferred); info_rfb already
                # lists all of the org's securities, so fetch each org only once.
                try:
                    detail = _org_detail(session, org_id)
                except Exception:  # noqa: BLE001
                    log.warning("org %s (%s) detail fetch failed", org_id, ticker)
                    detail = {}
                org_detail_cache[org_id] = detail

            rfb = (detail.get("info_rfb") or {}) if isinstance(detail, dict) else {}
            name = detail.get("full_name_text") or detail.get("short_name_text") or ticker
            # An explicit ISIN pin means the openinfo security list is known to be
            # absent or wrong. DRBK is the sharp case: Davr Bank's org currently
            # carries AISK (Asia Insurance), so trusting that list would both hide
            # DRBK and publish AISK under the wrong issuer. Build the row from the
            # exchange's authoritative security card instead.
            pinned_isin = ISIN_OVERRIDES.get(ticker)
            isin_codes = ([_pinned_isin_code(ticker, pinned_isin, rfb)]
                          if pinned_isin else (rfb.get("isin_codes") or []))
            # A card that lists the pinned ISIN itself is this issuer's card, and
            # its charter judges the count like any other row's.
            card_trusted = not pinned_isin or bool(isin_codes[0].get("card_listed"))
            # Every share class on the card, delisted ones included — together they
            # make up the charter capital the upsert holds the counts to.
            equity_classes = len({str(ic.get("isu_cd") or "").strip().upper()
                                  for ic in (rfb.get("isin_codes") or [] if card_trusted else isin_codes)
                                  if str(ic.get("isu_cd") or "").strip().upper().startswith("UZ7")})
            if equity_classes and card_trusted and org_id not in filed_charter_cache:
                filed_charter_cache[org_id] = _filed_charters(session, org_id)
            for ic in isin_codes:
                tk = str(ic.get("ticker") or "").strip().upper()
                isin = str(ic.get("isu_cd") or "").strip().upper()
                if not tk or not isin or tk in seen_tickers:
                    continue
                # Some issuer cards put a bond first under the ordinary share's
                # ticker (Aloqabank: UZ60447611B9 is labelled ALKB). Do not let that
                # collision consume the ticker and hide the real UZ7… share later in
                # the same list.
                known_isin = str((known_equities.get(tk) or {}).get("isin") or "").upper()
                if known_isin and known_isin != isin and not isin.startswith("UZ7"):
                    continue
                if tk in DELISTED_TICKERS:
                    # Deleted from the site — skip before the per-security UZSE calls
                    # so the walk is cheaper too, not just the output smaller.
                    seen_tickers.add(tk)
                    continue
                seen_tickers.add(tk)

                shares = _num(ic.get("list_shares"))
                reference_price = _num(ic.get("price"))
                # UZSE (the exchange) is authoritative for the current share count and
                # last trade; openinfo's info_rfb figures are frequently stale or in an
                # older denomination, which skewed market cap. Prefer UZSE for equities.
                uz = _uzse_equity(session, isin) if isin.startswith("UZ7") else None
                shares_source = "openinfo"
                if uz and uz.get("shares"):
                    shares = uz["shares"]
                    shares_source = "uzse"
                if not reference_price and isin.startswith("UZ6"):
                    # Exchange bond (UZ6… ISIN) with no openinfo reference price:
                    # par from UZSE so the cap shows outstanding face value.
                    reference_price = _uzse_bond_nominal(isin)
                # «Номинальная стоимость» — a fact about the security that no page
                # showed. The exchange states it as `parval` on the same card for
                # both classes of instrument: read off the equity detail for a share,
                # off the bond card for an issue.
                nominal = (uz or {}).get("nominal")
                if nominal is None and isin.startswith("UZ6"):
                    nominal = _uzse_bond_nominal(isin)

                last = _last_conclusion(session, isin)
                last_close = _num(last.get("close")) if last else None
                uz_price = uz.get("price") if uz else None
                # The conclusions feed looks back years; for a redenominated / long-idle
                # equity its close can be a pre-redenomination stub that no longer matches
                # the current share count and would blow up the cap. Trust it only when it
                # agrees with UZSE's stated last trade, else take UZSE's price and drop the
                # mismatched OHLC.
                if uz_price:
                    if last_close and 0.9 <= (last_close / uz_price) <= 1.1:
                        last_price = last_close
                    else:
                        last = None
                        last_price = uz_price
                else:
                    last_price = last_close
                price_for_cap = last_price if last_price is not None else reference_price

                if last:
                    last_trade_date = last.get("date")
                elif uz and uz.get("date"):
                    p = str(uz["date"]).split(".")
                    last_trade_date = f"{p[2]}-{p[1]}-{p[0]}" if len(p) == 3 else uz["date"]
                else:
                    last_trade_date = None
                rows.append({
                    "ticker": tk,
                    "isin": isin,
                    "name": name,
                    "share_type": _STOCK_TYPE.get(str(ic.get("stock_type") or ""), "ordinary"),
                    "listing_date": _fmt_date(ic.get("listing_date")),
                    "shares_outstanding": shares,
                    "nominal": nominal,
                    "reference_price": reference_price,
                    "last_price": last_price,
                    "last_trade_date": last_trade_date,
                    "open_price": _num(last.get("open")) if last else None,
                    "high_price": _num(last.get("high")) if last else None,
                    "low_price": _num(last.get("low")) if last else None,
                    "volume": _num(last.get("trading_value")) if last else None,
                    "market_cap": (shares * price_for_cap) if (shares and price_for_cap) else None,
                    # Not stored: the upsert judges the count by them (market_store).
                    # A pinned ISIN the card does not list means this org's card is
                    # known to be wrong, so its charter capital may be another
                    # issuer's (DRBK's org carries AISK).
                    "shares_source": shares_source,
                    "charter_capital": _num(rfb.get("ustav_capitalization")) if card_trusted else None,
                    "filed_charter_capital": filed_charter_cache.get(org_id) if card_trusted else None,
                    # Not stored either: which classes are one issuer, for that check.
                    "org_id": org_id if card_trusted else None,
                    "org_equity_classes": equity_classes,
                })

            # Issuer listed on openinfo but with no tradable RFB security (empty
            # isin_codes — e.g. an inactive exchange registration like NGQT): still
            # surface it on the board (financials only, no price) so curated catalog
            # companies stay visible instead of vanishing. Keyed by our catalog ticker.
            if not isin_codes and ticker not in seen_tickers \
                    and ticker not in DELISTED_TICKERS:
                seen_tickers.add(ticker)
                # openinfo lists no RFB security for this issuer, but UZSE may still
                # publish its ISIN and share count — recover them so the market-cap
                # join has shares to multiply by the live price (e.g. BIOK, DORI).
                # The pinned ISINs come first: the screener proxy answers 73 rows
                # and misses issuers (OCBK) whose uzse quote page is alive and well.
                security = known_equities.get(ticker) or {}
                uz_isin = (ISIN_OVERRIDES.get(ticker)
                           or str(security.get("isin") or "").strip().upper()
                           or _verified_isin(ticker)
                           or _uzse_screener_isins(session).get(ticker))
                fallback = _known_equity_row(
                    session, ticker, {**security, "isin": uz_isin}, name=name,
                ) if uz_isin else None
                rows.append(fallback or {
                    "ticker": ticker, "isin": None, "name": name,
                    "share_type": (security.get("share_type") or "ordinary"),
                    "listing_date": None, "shares_outstanding": None,
                    "reference_price": None, "nominal": None, "last_price": None,
                    "last_trade_date": None, "open_price": None, "high_price": None,
                    "low_price": None, "volume": None, "market_cap": None,
                })

    walk(org_ids)

    # A listed share the walk never reached has no count but the exchange's,
    # which the server cannot read (EQQU: price on the board, no count, while
    # its openinfo card held 162 897 shares matching the charter). Look its
    # issuer up by ticker and walk the card — only a card that lists this very
    # ISIN, so a name match can never lend one issuer another's shares.
    found: dict[str, str] = {}
    for ticker, security in known_equities.items():
        if ticker in seen_tickers or ticker in DELISTED_TICKERS or ticker in ISIN_OVERRIDES:
            continue
        org_id = _discover_org(session, ticker, str(security.get("isin") or ""),
                               org_detail_cache)
        if org_id:
            log.info("listings: %s found on openinfo org %s by its ticker — "
                     "pin it in ORG_OVERRIDES to skip the search", ticker, org_id)
            found[ticker] = org_id
    walk(found)

    # The org walk starts from catalog_companies. Securities can reach the board
    # before that catalog resolves their OpenInfo org (ORFI/ORFIP are the current
    # examples), so finish against the exchange-backed securities catalog rather
    # than silently omitting their source capitalization.
    for ticker, security in known_equities.items():
        if ticker in seen_tickers or ticker in DELISTED_TICKERS:
            continue
        fallback = _known_equity_row(session, ticker, security)
        if fallback:
            rows.append(fallback)
            seen_tickers.add(ticker)

    log.info("collected %d listing rows from %d orgs", len(rows), len(org_detail_cache))
    return rows


_FIN_VALUE_KEYS = ("revenue", "gross_profit", "cash", "total_liabilities",
                   "net_income", "operating_income",
                   # ТЗ мультипликаторов: the sibling inherits the whole row —
                   # the bank's second income half, the form it was read from,
                   # the filed balance and the comparative the TTM subtracts.
                   "noninterest_income", "total_income", "org_type", "balance", "prior")


_ORG_TICKERS_MEMO: dict[str, set[str]] | None = None


def _org_to_tickers(session: Any) -> dict[str, set[str]]:
    """org_id → every security ticker of that issuer (catalog + info_rfb).

    Memoized per process: the collector calls this from both the financials-alias
    and org-map steps, and the ~one org-detail request per issuer is the whole
    cost of the walk.
    """
    global _ORG_TICKERS_MEMO
    if _ORG_TICKERS_MEMO is not None:
        return _ORG_TICKERS_MEMO
    org_ids = _org_ids()
    mapping: dict[str, set[str]] = {}
    detail_cache: dict[str, dict] = {}
    for ticker, org_id in org_ids.items():
        detail = detail_cache.get(org_id)
        if detail is None:
            try:
                resp = session.get(f"{OPENINFO_API_BASE}/home/organizations/{org_id}/", timeout=30)
                resp.raise_for_status()
                detail = resp.json()
            except Exception:  # noqa: BLE001
                detail = {}
            detail_cache[org_id] = detail
        rfb = (detail.get("info_rfb") or {}) if isinstance(detail, dict) else {}
        bucket = mapping.setdefault(org_id, set())
        # Delisted lines are excluded from the map itself, so neither the org_map
        # facts nor the financials aliases below can re-publish them by ticker.
        if ticker.upper() not in DELISTED_TICKERS:
            bucket.add(ticker.upper())
        # A pinned ISIN declares openinfo's security list untrustworthy for this
        # issuer. Do not let a foreign ticker from that list inherit the pinned
        # issuer's financials or org mapping (DRBK org 26 currently returns AISK).
        if ticker.upper() in ISIN_OVERRIDES:
            continue
        for ic in rfb.get("isin_codes") or []:
            tk = str(ic.get("ticker") or "").strip().upper()
            if tk and tk not in DELISTED_TICKERS:
                bucket.add(tk)
    _ORG_TICKERS_MEMO = mapping
    return mapping


def collect_org_map_rows() -> list[dict[str, Any]]:
    """The collector's authoritative ticker→org map as fact rows (dataset
    ``org_map``, entity_id = ticker).

    The fact store is keyed by the collector's org IDs, but the deployment used
    to join it against its *own* catalog_companies — a map that drifts (BIOK
    resolved to a different biochemical plant there) and lacks secondary lines
    (a bank's SQB2/HMBK1-style issues), leaving their ratios blank. Pushing the
    map alongside the facts lets ``get_all_ratios`` join on the same IDs the
    facts were landed under, siblings included.
    """
    session = _make_session()
    rows: list[dict[str, Any]] = []
    for org_id, tickers in _org_to_tickers(session).items():
        for tk in sorted(tickers):
            rows.append({
                "entity_id": tk, "dataset": "org_map", "field": "org_id",
                "period": "", "value": str(org_id), "source": "collector",
            })
    return rows


def collect_financials_aliases() -> list[dict[str, Any]]:
    """Financials rows copied onto every security ticker of the same issuer.

    A company's financials are issuer-level, but the market board keys them by
    ticker — so an issuer's preferred line, bonds, or ordinary/preferred variant
    (AGMK vs AGMKP, KSCMP vs KSCM, a bank's bonds) showed blank financials even
    though the issuer's numbers exist. For each org, copy the financials of a
    ticker that has them onto its siblings that don't.
    """
    session = _make_session()
    fin = {t.upper(): f for t, f in catalogue_snapshots.get_all_financials().items()}
    rows: list[dict[str, Any]] = []
    for org_id, tickers in _org_to_tickers(session).items():
        source = next(
            (fin[t] for t in tickers
             if t in fin and any(fin[t].get(k) is not None for k in _FIN_VALUE_KEYS)),
            None,
        )
        if not source:
            continue
        for tk in tickers:
            if tk in fin:
                continue  # already carries its own financials
            # Every period the issuer carries, not just its latest: the last
            # complete fiscal year is what ratios divide by, and a sibling that
            # inherited only the current cumulative quarter would compute its P/E
            # on three months of earnings next to a peer's twelve.
            for period in (source, source.get("annual")):
                if not period:
                    continue
                rows.append({
                    "ticker": tk, "form": "NSBU",
                    "year": period.get("year"), "quarter": period.get("quarter") or 0,
                    # Same legal entity, same figures — including which period each
                    # figure describes. Dropping it here would republish the sibling's
                    # cross-period values under this row's own period label.
                    "field_periods": dict(period.get("field_periods") or {}),
                    **{k: period.get(k) for k in _FIN_VALUE_KEYS},
                })
    log.info("financials aliases: %d sibling tickers", len(rows))
    return rows


if __name__ == "__main__":
    import json
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    print(json.dumps(collect_listing_rows(), ensure_ascii=False, indent=2))
