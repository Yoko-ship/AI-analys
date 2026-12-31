from __future__ import annotations



from datetime import date
from typing import Any
import asyncio
import fundamentals
import instruments
import public_contract
import reports_catalog as catalog_store
import catalogue.market_store as catalogue_market_store
import catalogue.ratios as catalogue_ratios
import catalogue.snapshots as catalogue_snapshots
import catalogue.fields as catalogue_fields
import catalogue.market_store as catalogue_market_store
import catalogue.ratios as catalogue_ratios
import catalogue.snapshots as catalogue_snapshots
import securities_catalog as securities_store
import server.http as http
import server.market.board as market_board
from server.metrics import base as unified_base, checked, market as unified_market, warned
from unified import periods as unified_periods


# The 12-month earnings base used to be selected here (_earnings_for: the last
# complete fiscal year, else the raw cumulative quarter). ТЗ мультипликаторов
# (2026-08-10) replaced that with the TTM assembly — годовая величина + YTD
# текущего года − YTD прошлого года — which lives in
# fundamentals.twelve_month_flows and runs inside issuer_multiples, so the
# selection is no longer a caller's choice.


def _stored_inputs():
    """What the inputs read from storage, in the order `_combine` takes it."""
    return (securities_store.get_securities_map, catalogue_snapshots.get_all_financials,
            catalogue_ratios.get_all_ratios_cached, catalogue_market_store.get_all_listings,
            catalogue_market_store.get_all_trade_stats, unified_base.read)


async def _market_inputs() -> dict[str, Any]:
    """Board, catalog, statements and ratios — fetched once, shared by every
    screen below so they cannot disagree about what exists."""
    loop = asyncio.get_running_loop()
    # The market landing page requests several dependent endpoints in
    # parallel (instruments, summary and multiples).  Sending each one to
    # _build_board made a single first visit issue six identical remote
    # /stocks calls, which could exhaust the proxy timeout when the feed or
    # SQLite was briefly slow.  The board cache is lock-coalesced, so all
    # readers now share the same stock and bond snapshots for its short TTL.
    shares, bonds = await asyncio.gather(
        market_board._cached_market_board("stock"), market_board._cached_market_board("bond"),
    )
    return _combine(shares, bonds, *await asyncio.gather(
        *(loop.run_in_executor(None, read) for read in _stored_inputs())))


def read_inputs(shares: dict[str, Any], bonds: dict[str, Any]) -> dict[str, Any]:
    """`_market_inputs` for boards already at hand, for the answer that is kept:
    it waits for the records of a new filing. Blocking."""
    *stored, _ = _stored_inputs()
    return _combine(shares, bonds, *(read() for read in (*stored, unified_base.current)))


def _combine(shares, bonds, securities, financials, ratios, listings, stats, records=None) -> dict[str, Any]:
    if records:  # the unified calculation is on: every row by its period rule
        # The checked lines first: the rule judges the earlier months by the year stored beside them.
        financials = {t: unified_periods.settle(checked.market_row(row, records.get(t))) for t, row in (financials or {}).items()}
    board = list(shares.get("stocks") or []) + list(bonds.get("stocks") or [])
    # Statement sums are stored in thousands of UZS; scale at the boundary so
    # every division below is like-for-like against a full-UZS market cap.
    # The nested blocks that ride on a row — the filing's own comparative
    # (``prior``, the TTM subtrahend) and the filed balance (``balance``, the
    # P/B and ROE denominators) — carry the same thousands and must cross the
    # boundary together, or the TTM would subtract thousands from full UZS.
    def _scale(row: dict[str, Any], fields) -> dict[str, Any]:
        out = {**row, **{k: row[k] * catalogue_fields.NSBU_THOUSANDS_UZS
                         for k in fields if isinstance(row.get(k), (int, float))}}
        prior = row.get("prior")
        if isinstance(prior, dict):
            out["prior"] = {**prior, **{k: prior[k] * catalogue_fields.NSBU_THOUSANDS_UZS
                                        for k in fields
                                        if isinstance(prior.get(k), (int, float))}}
        balance = row.get("balance")
        if isinstance(balance, dict):
            out["balance"] = {k: (v * catalogue_fields.NSBU_THOUSANDS_UZS
                                  if isinstance(v, (int, float)) else v)
                              for k, v in balance.items()}
        return out

    financials = {
        t: ({**_scale(r, catalogue_fields.FIN_MONEY_FIELDS), "annual": _scale(r["annual"], catalogue_fields.FIN_MONEY_FIELDS)}
            if r.get("annual") else _scale(r, catalogue_fields.FIN_MONEY_FIELDS))
        for t, r in (financials or {}).items()
    }
    ratios = {t: _scale(r, catalogue_fields.RATIO_MONEY_FIELDS) for t, r in (ratios or {}).items()}
    # The session the board describes: the latest day any row reports. The feed
    # writes DD.MM.YYYY and the day statistics YYYYMMDD, so compare normalised
    # values — ordering the raw strings put "31.01" above "05.02".
    trade_date = None
    for row in board:
        day = instruments._norm_day(row.get("last_trade_date"))
        if day and (trade_date is None or day > trade_date):
            trade_date = day
    return {"board": board, "securities": securities, "financials": financials,
            "ratios": ratios, "listings": listings, "stats": stats, "records": records or {},
            "trade_date": trade_date.isoformat() if trade_date else None}


async def _heatmap_inputs() -> dict[str, Any]:
    """The small, bounded data set a heatmap actually needs.

    The map previously reused ``_market_inputs`` and therefore loaded every
    financial statement, ratio and listing merely to draw price tiles. Besides
    delaying the first paint, those extra SQLite reads could block the single
    web worker during a collector write. Keep the map independent: board,
    security metadata and today's trade statistics are its whole contract.
    """
    loop = asyncio.get_running_loop()
    # Keep the heatmap in the same coalesced board snapshot as the rest of the
    # landing page.  Its small SQLite input set remains deliberately separate.
    shares, bonds = await asyncio.gather(
        market_board._cached_market_board("stock"), market_board._cached_market_board("bond"),
    )
    securities, stats = await asyncio.gather(
        loop.run_in_executor(None, securities_store.get_securities_map),
        loop.run_in_executor(None, catalogue_market_store.get_all_trade_stats),
    )
    board = list(shares.get("stocks") or []) + list(bonds.get("stocks") or [])
    trade_date = None
    for row in board:
        day = instruments._norm_day(row.get("last_trade_date"))
        if day and (trade_date is None or day > trade_date):
            trade_date = day
    return {"board": board, "securities": securities, "stats": stats,
            "trade_date": trade_date.isoformat() if trade_date else None}


def _board_says_preferred(row: dict[str, Any]) -> bool:
    """The board's class field: openinfo's ``stock_type`` 02 on the issuer card.

    The catalog's flag leans on the security's name, and a rename can drop the
    «привилегированные» it looks for — UZNGP, renamed plain «O'zbekneftgaz»,
    read as ordinary, missed UZNG and printed P/E 0,04× (2026-10-08). The card's
    class code survives a rename. It only ever adds a preferred class: the
    board defaults a missing class to ordinary, so BNGP stays ordinary.
    """
    return str(row.get("share_type") or "").strip().lower() == "preferred"


def _traded_since_listing(row: dict[str, Any], listing: dict[str, Any]) -> bool:
    """The board prices the class at a trade the listing's cap predates.

    The listing's cap is shares × the price of the collector's last run; the
    board values the same shares at the live price, and the company card
    prints the board's figure. Valuing the issuer at the older price put two
    caps of one class on the card (GRBK 2026-12: 18 322,3 млрд beside
    «капитализация эмитента» 17 989,7 млрд) and struck P/E and P/B on the
    figure the reader could not see. Without a dated listing price there is
    nothing to compare, and the listing's cap stands.
    """
    price = row.get("last_price")
    row_day = catalogue_market_store._parse_day(row.get("last_trade_date"))
    listing_day = catalogue_market_store._parse_day(listing.get("last_trade_date"))
    if not price or row_day is None or listing_day is None:
        return False
    return row_day > listing_day or (row_day == listing_day and price != listing.get("last_price"))


def _multiples_payload(inputs: dict[str, Any]) -> dict[str, Any]:
    """Issuer-level multiples for every listed share class (ТЗ §8)."""
    securities, financials, ratios = (inputs["securities"], inputs["financials"],
                                      inputs["ratios"])
    listings, records = inputs.get("listings") or {}, inputs.get("records") or {}
    board_by_ticker = {str(r.get("ticker") or "").upper(): r for r in inputs["board"]}

    # Share classes are grouped by issuer using the catalog, enriched with the
    # board's capitalisation and share count for each class.
    #
    # Registry nominal prices are never quotes. Confirmed inactive preferred
    # classes are explicitly excluded from cap, but retained for issued shares.
    # V9 (ТЗ мультипликаторов): a class that has never traded carries a price
    # taken from the registry's nominal/reference, and a capitalisation built
    # on a nominal is fiction — UZIN at 1 000, UZNG at 500, TGBK at 5 000 all
    # produced fictitious caps and the P/E, P/B chain downstream of them. Such
    # a class contributes NO capitalisation: the issuer's cap either comes from
    # classes that actually traded or is honestly incomplete.
    def _market_input(ticker: str, row: dict[str, Any], shares: Any) -> dict[str, Any]:
        listing = listings.get(ticker) or {}
        if listing.get("market_cap") and not _traded_since_listing(row, listing):
            shares = listing.get("shares_outstanding") or shares
            row = {
                **listing,
                **row,
                "ticker": ticker,
                "shares_outstanding": (listing.get("shares_outstanding")
                                       or row.get("shares_outstanding")),
                "shares_source": "openinfo_listing",
                "market_cap": listing["market_cap"],
                "market_cap_source": "openinfo_listing",
                "market_cap_source_url": "https://openinfo.uz/",
                "market_cap_as_of": listing.get("updated_at"),
            }
        deal = catalogue_market_store._negotiated_executions().get(ticker)
        if deal and not catalogue_market_store._parse_day(row.get("last_trade_date")):
            # No session price at all, but openinfo's archive holds a real
            # (negotiated) execution: value the class at it, flagged as such.
            row = {**row, "ticker": ticker, "last_price": deal["price"],
                   "last_trade_date": deal["date"], "price_board": deal.get("board"),
                   "price_basis": public_contract.NEGOTIATED_EXECUTION,
                   "price_source": deal.get("source")}
        if not row:
            return public_contract.market_class_input({}, shares_outstanding=shares)
        return public_contract.market_class_input(row, shares_outstanding=shares)

    catalog_rows = []
    for ticker, meta in (securities or {}).items():
        row = board_by_ticker.get(str(ticker).upper()) or {}
        shares = row.get("shares_outstanding") or meta.get("shares_outstanding")
        preferred = bool(meta.get("is_preferred") or row.get("is_preferred")
                         or _board_says_preferred(row))
        market_input = _market_input(str(ticker).upper(), {
            **row, "ticker": str(ticker).upper(),
            "is_preferred": preferred,
            "share_type": meta.get("share_type") or row.get("share_type"),
        }, shares)
        catalog_rows.append({
            "ticker": str(ticker).upper(), **meta,
            "is_preferred": preferred,
            "market_cap": market_input["market_cap"],
            "last_price": market_input["price"],
            "last_trade_date": market_input["price_as_of"],
            "shares_outstanding": market_input["shares_outstanding"],
            "market_input": market_input,
        })
    # Board rows with no catalog card yet (ТЗ мультипликаторов, лист 15: EQQU
    # traded actively while its filings sat unread because the multiples
    # universe was the catalog alone). The board row itself carries everything
    # the grouping needs — name, class, cap — so the issuer appears on the
    # multiples screen the day it appears on the board, and the missing card
    # remains a catalog-sync task rather than a blank row.
    known = {str(t).upper() for t in (securities or {})}
    for ticker, row in board_by_ticker.items():
        if not ticker or ticker in known:
            continue
        market_input = _market_input(ticker, row, row.get("shares_outstanding"))
        catalog_rows.append({
            "ticker": ticker,
            "name": row.get("name"),
            "type": row.get("type") or "stock",
            "share_type": row.get("share_type"),
            "is_preferred": row.get("is_preferred") or _board_says_preferred(row),
            "market_cap": market_input["market_cap"],
            "last_price": market_input["price"],
            "last_trade_date": market_input["price_as_of"],
            "shares_outstanding": market_input["shares_outstanding"],
            "market_input": market_input,
        })
    groups = fundamentals.group_by_issuer(catalog_rows)

    rows: list[dict[str, Any]] = []
    by_issuer: dict[str, Any] = {}
    for key, classes in groups.items():
        tickers = [c["ticker"] for c in classes]
        # The issuer's statement is whichever class carries one — they describe
        # the same legal entity, so a preferred-only filing still applies.
        fin = next((financials.get(t) for t in tickers if financials.get(t)), None)
        rat = next((ratios.get(t) for t in tickers if ratios.get(t)), None)
        record = next((records[t] for t in tickers if t in records), None)
        multiples = fundamentals.issuer_multiples(classes, fin, rat)
        multiples = public_contract.multiplier_contract(
            multiples, classes, fin, rat, market_as_of=inputs.get("trade_date"))
        multiples = unified_market.overlay(multiples, record, fin)
        if record and record.get('warned'):
            multiples = warned.item(multiples, record, date.today())
        by_issuer[key] = {"tickers": tickers, "multiples": multiples}
        for cls in classes:
            rows.append({
                "ticker": cls["ticker"],
                "issuer": key,
                "issuer_classes": tickers,
                "share_class": "preferred" if cls.get("is_preferred") else "ordinary",
                # Class-specific, by design (ТЗ §8).
                "market_cap_class": cls.get("market_cap"),
                "market_input": cls.get("market_input"),
                # Issuer-level, identical across the classes above.
                **{k: v for k, v in multiples.items()},
            })
    rows.sort(key=lambda r: r["ticker"])
    _apply_audit_blocks(rows)
    # What the auditor took off gives way to the last sound year too, where the owner lets readers see it.
    rows = [warned.item(row, record, date.today()) if (record := records.get(row["ticker"])) and record.get('warned') else row for row in rows]
    rows = [unified_market.calculated(row) for row in rows]
    return {"ok": True, "count": len(rows), "issuers": len(groups),
            "contract_version": public_contract.CONTRACT_VERSION,
            "input_snapshot": public_contract.market_inputs_version(inputs),
            "items": rows, "by_issuer": by_issuer}


_BOARD_MULTIPLE_FIELDS = (
    "pe", "pb", "ps", "roe", "roa", "net_margin", "equity_assets", "bvps",
)


_BOARD_METRIC_FIELDS = (
    # The table needs the published figure and enough context to show the same
    # audit/status tooltip as the detailed company view.  Calculation inputs,
    # class ledgers and snapshots are deliberately left on the detailed route.
    "value", "status", "base_period", "financial_period", "note", "reasons",
    "allowed", "estimate", "computed",
    "annualised", "denominator_basis", "period_months",
    # The unified calculation: the figure's status, its twelve months, its average.
    "mark", "marks", "period", "average", "refuted", "instead", "about",
    # The two amounts it was divided from, for the calculation the cell opens.
    "calc",
)


_BOARD_CLASS_INPUT_FIELDS = (
    # Just what the cell needs to say WHICH class blocks the issuer cap and
    # why («нет цены AGMK», «цена от 31.10.2019») instead of a bare
    # «нет капитализации» beside a class cap the reader can see.
    "ticker", "price_as_of", "price_age_days", "max_price_age_days",
    "limitation_reason", "usable_for_issuer_cap", "market_cap",
)


def _board_issuer_cap(cap: Any) -> dict[str, Any] | None:
    """The issuer-cap gap, trimmed for the board; None when nothing is missing."""
    if not isinstance(cap, dict) or cap.get("status") != "incomplete":
        return None
    return {
        "status": "incomplete",
        "missing_classes": list(cap.get("missing_classes") or []),
        "class_inputs": [
            {key: item[key] for key in _BOARD_CLASS_INPUT_FIELDS if key in item}
            for item in (cap.get("class_inputs") or []) if isinstance(item, dict)
        ],
    }


def _board_as_filed(filed: dict[str, Any]) -> dict[str, Any]:
    """The figure struck on the amount a refused line files, as the cell prints it
    beside «≠»: never the metric's `value`, which is what ranks and compares."""
    return {**{key: filed[key] for key in ("value", "marks", "period", "calc") if key in filed},
            "why": [{key: why.get(key) for key in ("period", "reason")} for why in filed.get("why") or []]}


def _board_multiples_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """The small, table-safe form of the multiples contract.

    The market board never renders the issuer ledger or calculation inputs.  It
    used to download those repeated objects for every class (over 1 MB) just to
    print seven cells.  Keep the display value, audit status and tooltip context
    here; a company page requests its one complete record separately.
    """
    items: list[dict[str, Any]] = []
    for source in payload.get("items") or []:
        row: dict[str, Any] = {"ticker": source.get("ticker")}
        for field in _BOARD_MULTIPLE_FIELDS:
            metric = source.get(field)
            if isinstance(metric, dict):
                row[field] = {key: metric[key] for key in _BOARD_METRIC_FIELDS
                              if key in metric}
                if metric.get("as_filed"):
                    row[field]["as_filed"] = _board_as_filed(metric["as_filed"])
            else:
                row[field] = metric
        issuer_cap = _board_issuer_cap(source.get("market_cap_issuer"))
        if issuer_cap:
            row["market_cap_issuer"] = issuer_cap
        items.append(row)
    return {
        "ok": True,
        "count": len(items),
        "issuers": payload.get("issuers", 0),
        "contract_version": payload.get("contract_version"),
        "input_snapshot": payload.get("input_snapshot"),
        "items": items,
    }


def _apply_audit_blocks(rows: list[dict[str, Any]]) -> int:
    """Withhold every metric an open BLOCKING finding covers (ТЗ v1.3 §12.2).

    This is the line between a report and a control. The auditor is allowed to
    take a number off the screen: the cell becomes a dash carrying the rule that
    withheld it. Without this the module would only describe problems it had no
    power to stop, and a wrong figure would keep being published next to a
    perfectly accurate description of why it is wrong.

    An audit outage must never blank the board, so a failure here leaves the
    data untouched.
    """
    try:
        from audit import blocking_index

        index = blocking_index()
    except Exception:  # noqa: BLE001
        http.logger.exception("audit blocking index unavailable; publishing unfiltered")
        return 0
    if not index:
        return 0
    blocked = 0
    for row in rows:
        metrics = index.get(str(row.get("ticker") or "").upper())
        if not metrics:
            continue
        for metric in metrics:
            current = row.get(metric)
            if isinstance(current, dict) and "as_filed" in current:
                # The finding may be of our own calculation, not of the report's lines.
                current = row[metric] = {k: v for k, v in current.items() if k != "as_filed"}
            if isinstance(current, dict) and current.get("value") is not None:
                # The calculated value is withheld; the figure a reader sees stays,
                # flagged «проверить», like every other value under review.
                row[metric] = {**current, "value": None, "status": "audit_blocked",
                               "computed": current.get("computed", current["value"]),
                               "display_value": current.get("display_value", current["value"]), "display_warning": True,
                               "calculation_status": public_contract.DATA_CONFLICT,
                               "note": "цифры отчёта не сходятся, поэтому показатель не считается",
                               "limitation_reason": "цифры отчёта не сходятся, поэтому показатель не считается",
                               "audit_metric": metric}
                if any(isinstance(m, dict) and m.get("mark") for m in row.values()):
                    row[metric] = unified_market.withheld(row[metric], bool(row.get('balance_refused')))
                blocked += 1
    return blocked
