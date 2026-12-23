from __future__ import annotations

import server.market.patterns as market_patterns

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from datetime import date, timedelta
from functools import partial
from typing import Any
import asyncio
import corporate_actions
import formulas
import obs
import reports_catalog as catalog_store
import catalogue.market_store as catalogue_market_store
import securities_catalog as securities_store
import server.auth.access as auth_access
import server.http as http
import server.market.history as market_history


router = APIRouter()


@router.get("/api/company/{ticker}/metrics", dependencies=[Depends(http.fresh_for(300))])
async def api_company_metrics(ticker: str, months: int = 12,
                              days: int | None = None,
                              window: str | None = None) -> dict[str, Any]:
    """Window and absolute price metrics for one instrument (ТЗ v1.2 §5).

    The two blocks are the contract: ``window`` follows the period button,
    ``absolute`` never does.

    ``window`` names the period (``1w`` … ``5y``, ``ytd``); a name the site knows
    is measured by formulas.PERIOD_SPANS — the definition the board's change
    columns use — ending on the market's latest session. ``months`` / ``days``
    remain for a client that does not send a name. Without a week's own span the
    card answered «1Н» with a month: twenty-one sessions and a range four times
    too wide, under a label that said one week. Everything is computed by
    formulas.py from one full history fetch, so the card, the market screen and
    the export cannot each arrive at a different VWAP or a different YTD.
    """
    from datetime import datetime, timezone

    ticker = ticker.upper()
    months = max(1, min(months, 60))
    days = max(1, min(int(days), 3650)) if days else None
    code = str(window).strip().lower()[:12] or None if window else None
    # A period the site knows by name is measured by the shared definition
    # (formulas.PERIOD_SPANS) — the board's — whatever months/days came with it.
    span = formulas.PERIOD_SPANS.get(code) if code else None
    if span and span.get("months"):
        months = int(span["months"])
    label = market_history._WINDOW_LABELS_RU.get(code) if code else None
    # ТЗ §12: every number on the card can be replayed step by step under one
    # trace_id — input, decision with its reason, output.
    trace = obs.Trace(endpoint="company/metrics", ticker=ticker, months=months, days=days)
    try:
        isin = await market_history._resolve_isin(ticker)
        if not isin:
            trace.reject("resolve_isin", reason="ISIN not found")
            return JSONResponse({"ok": False, "ticker": ticker, "error": "ISIN not found",
                                 "trace_id": trace.trace_id}, status_code=404)
        trace.step("resolve_isin", out={"isin": isin})
        # Match the company's default chart archive so first paint shares one
        # upstream fetch instead of downloading separate 5- and 20-year series.
        data = await market_history._full_history(isin, months=240)
        points = data.get("points") or []
        trace.step("history_fetch", out={"points": len(points)})
        # The window ends on the MARKET's latest session — the day the board's
        # change columns end on — so «1Г» here and on the board are one set of
        # sessions whatever weekday the reader opens the card on.
        market_as_of = await market_history._market_as_of()
        trace.step("anchor", out={"as_of": market_as_of.isoformat() if market_as_of else None})
        metrics = formulas.company_metrics(points, months=months, days=days,
                                           code=code, label=label, today=market_as_of)
        window, absolute, quality = metrics["window"], metrics["absolute"], metrics["quality"]
        trace.step("window_metrics", out={"code": window["code"], "points": window["points"],
                                          "vwap": window["vwap"].get("value"),
                                          "method": window["vwap"].get("method")})
        trace.step("absolute_metrics", decision="no_window_param",
                   out={k: (v or {}).get("value") for k, v in absolute.items()})
        trace.step("quality", decision=quality["data_tier"], reason=quality.get("reason"),
                   out={"candles": quality["candles_enabled"]})
        return {
            "ok": True, "ticker": ticker, "isin": isin,
            "as_of": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "market_as_of": market_as_of.isoformat() if market_as_of else None,
            "trace_id": trace.trace_id,
            **metrics,
        }
    except Exception as exc:
        trace.reject("metrics", reason=str(exc))
        http.logger.exception("metrics failed for %s", ticker)
        return JSONResponse({"ok": False, "ticker": ticker, "error": str(exc),
                             "trace_id": trace.trace_id}, status_code=502)
    finally:
        trace.close()


@router.get("/api/price-history/{ticker}", dependencies=[Depends(http.fresh_for(300))])
async def api_price_history(ticker: str, months: int = 12, include_unknown: bool = False) -> dict[str, Any]:
    """Close price history for a ticker via UZSE ISIN lookup.

    The ceiling is 20 years, not 5: the chart's «Макс» button means the whole
    record, and a 60-month clamp would quietly serve five years under that label
    the moment an issuer's history grew past it. The archive answers with what
    exists, so asking for more than a security has costs nothing.

    Stock-return contract: ticker resolves to its exact share-class ISIN, never
    an issuer aggregate. Closes are UZS per share, with recorded split/bonus
    actions already applied once by the archive collector and stored-session
    merger; cash dividends are excluded. No currency conversion or presentation
    scaling is applied here. `as_of` is the authoritative market session, and
    remains null when unavailable: consumers must not substitute a stale last
    trade. Returns request include_unknown=true to retain unknown closing prices;
    existing charts keep their established filtered response by default.
    See test_returns_endpoint_preserves_share_class_units_adjustments_and_market_anchor
    for an integration check through the actual resolver, collector and mapper.
    """
    ticker = ticker.upper()
    months = max(1, min(months, 240))
    try:
        isin = await market_history._resolve_isin(ticker)
        if not isin:
            # ТЗ §10.4.6: an unknown instrument is a 404. Returning 200 with a
            # failure body is why neither the browser, retries nor monitoring
            # could tell a fault from a normal answer.
            return JSONResponse({"ok": False, "ticker": ticker, "error": "ISIN not found",
                                 "points": []}, status_code=404)
        market_as_of = await market_history._market_as_of()
        data = (await market_history._full_history(isin, months=months, as_of=market_as_of) if include_unknown
                else await market_history._full_history(isin, months=months))
        if include_unknown and (data.get("archive_unavailable") or data.get("store_unavailable") or data.get("unresolved_dates")):
            return {"ok": False, "ticker": ticker, "error": "Complete price history unavailable", "points": []}
        points = [
            {
                "date": p.get("date"),
                "open": p.get("open"),
                "high": p.get("high"),
                "low": p.get("low"),
                "close": p.get("close"),
                "change": p.get("change"),
                "volume": p.get("trading_volume"),
                "value": p.get("trading_value"),
                **({"trades": p["trade_count"]} if p.get("trade_count") else {}),
            }
            for p in [*(data.get("points") or []), *(data.get("unknown_points") or [] if include_unknown else [])]
            # A dated unknown close must reach consumers as unknown. Removing
            # it would silently substitute an older quote for period returns.
            if (include_unknown or p.get("date")) and (include_unknown or p.get("close") is not None)
            and not (include_unknown and p.get("trading_volume") == 0 and p.get("trading_value") == 0)
        ]
        if include_unknown:
            points.sort(key=lambda point: str(point["date"]))
        # Non-empty only when the series spans a split or a bonus issue: the older prices
        # have been restated onto today's share, so the chart says so rather than let a
        # reader reconcile it against uzse.uz and conclude we are wrong.
        return {
            "ok": True, "ticker": ticker, "isin": isin, "points": points,
            "adjustments": data.get("adjustments") or [],
            # The day every period ends on (the board's anchor): the chart's preset
            # windows are cut from it, not from the reader's clock.
            "as_of": market_as_of.isoformat() if market_as_of else None,
        }
    except Exception as exc:
        http.logger.exception("price-history failed for %s", ticker)
        return {"ok": False, "ticker": ticker, "error": str(exc), "points": []}


@router.get("/api/intraday/{ticker}")
async def api_intraday(ticker: str, days: int = 8, interval: int | None = None,
                       before: date | None = None) -> dict[str, Any]:
    """Bars within the day for the price charts; hourly ones from ``catalog_intraday_history``.

    The bars are rolled up from the exchange's own trade feed (per-trade moments
    live in each record's header; negotiated T1 deals are excluded — see
    trade_stats.hourly_bars) and banked by the collector: hourly by the
    trade-stats cron, historically by ``--backfill-intraday``, which the feed's
    date-filtered view makes possible months back. Days the bank has nothing
    for honestly have no bars, and the chart mixes in daily closes for them.
    Dates are ISO with an hour ("2026-08-17T14:00") so a series shared with the
    daily feed still sorts as strings.

    ``interval`` asks for bars of 1, 3, 5, 10, 15, 30 or 60 minutes instead,
    rolled up from ``catalog_minute_history``, and adds ``minutes_from``: the
    first day the security has minutes for. Below 60 a day without minutes comes
    as its stored hourly bars, each with ``"hourly": true``. An answer with such
    days, or without bars, also has ``market_minutes``: the first day any
    security has minutes for, and whether every kept session is in, so "none"
    is not said of days not yet loaded. ``trades`` is on the bars whose every
    minute had its trades counted.

    The past is read a page at a time: ``from`` is the first day an answer covers
    and ``older`` whether anything is stored before it. ``before`` asks for the
    ``days`` up to the last stored one ahead of that day, so a security that sat
    out half a year costs one request and not one for every empty page.
    Without ``interval`` the answer is the hourly one it always was.

    The bars are stored as traded. Prices from before a split or a bonus issue
    are restated in today's shares here, as the daily chart's are; volume and
    turnover stay what changed hands.
    """
    if interval is not None and interval not in catalogue_market_store.CHART_MINUTES:
        raise HTTPException(status_code=422, detail="interval must be one of "
                            + ", ".join(map(str, catalogue_market_store.CHART_MINUTES)))
    ticker = ticker.upper()
    days = max(1, min(days, 60))
    loop = asyncio.get_running_loop()

    def iso(day: str | None) -> str | None:
        return f"{day[:4]}-{day[4:6]}-{day[6:]}" if day else None

    try:
        isin = await market_history._resolve_isin(ticker)
        if not isin:
            return JSONResponse({"ok": False, "ticker": ticker, "error": "ISIN not found",
                                 "points": []}, status_code=404)
        stated: dict[str, Any] = {}
        store = catalogue_market_store
        if interval is None:
            rows = await loop.run_in_executor(None, partial(catalogue_market_store.get_intraday_history, isin, days))
        else:
            end = before and await loop.run_in_executor(None, partial(store.newest_bar_before, isin, before))
            rows = [] if before and end is None else await loop.run_in_executor(
                None, partial(store.get_interval_history, isin, days, interval, end))
            opens = before if before and end is None else (end or store.date.today()) - timedelta(days=days - 1)
            first = await loop.run_in_executor(None, partial(store.first_minute_date, isin))
            older = await loop.run_in_executor(None, partial(store.newest_bar_before, isin, opens))
            stated = {"interval": interval, "minutes_from": iso(first),
                      "from": opens.isoformat(), "older": older is not None}
            if not rows or any(r.get("hourly") for r in rows):
                since, complete = await loop.run_in_executor(None, catalogue_market_store.minute_history_loaded)
                stated["market_minutes"] = {"from": iso(since), "complete": complete}
        rows, _applied = corporate_actions.adjust_history(
            rows, ticker, isin, date_key="trade_date",
            price_fields=("open_price", "high_price", "low_price", "close_price"))
        points = [
            {
                "date": f"{d[:4]}-{d[4:6]}-{d[6:8]}T" + (
                    f"{int(r['hour']):02d}:00" if interval is None else f"{r['minute'] // 60:02d}:{r['minute'] % 60:02d}"),
                "open": r.get("open_price"),
                "high": r.get("high_price"),
                "low": r.get("low_price"),
                "close": r.get("close_price"),
                "volume": r.get("quantity"),
                "value": r.get("turnover"),
                **({"hourly": True} if r.get("hourly") else {}),
                **({"trades": r["trades"]} if r.get("trades") else {}),
            }
            for r in rows
            if (d := str(r.get("trade_date") or "")) and r.get("close_price") is not None
        ]
        return {"ok": True, "ticker": ticker, "isin": isin, **stated, "points": points}
    except Exception as exc:
        http.logger.exception("intraday failed for %s", ticker)
        return {"ok": False, "ticker": ticker, "error": str(exc), "points": []}


@router.get("/api/company/{ticker}/patterns")
async def api_company_patterns(ticker: str, sensitivity: str = "medium") -> Any:
    """Chart figures, reversal candles and cycles in a security's daily history.

    Annotation, not advice: every pattern arrives with how that pattern type
    has actually done on liquid UZSE shares, beside the rate an ordinary
    session reaches the same target by chance — and on this market the first
    number is usually the smaller. Securities outside the full liquidity tier
    get no patterns at all: on a day that printed one price a candle has no
    shape, and a triangle drawn through three trades a month is a drawing of
    the gaps. ``sensitivity`` (low / medium / high) is the ZigZag swing size,
    and the outcome table quoted is the one measured at that size.
    """
    import formulas
    import pattern_engine

    ticker = ticker.strip().upper()
    level = sensitivity if sensitivity in pattern_engine.SENSITIVITY else "medium"
    isin = await market_history._resolve_isin(ticker)
    if not isin:
        return JSONResponse({"ok": False, "ticker": ticker, "error": "ISIN not found"}, status_code=404)
    isin = str(isin).upper()
    data = await market_history._full_history(isin, months=240)
    points = data.get("points") or []
    quality = formulas.data_quality(formulas.normalize_points(points))
    stats = market_patterns._pattern_market_stats()
    level_stats = (stats.get("by_sensitivity") or {}).get(level) or {}
    base = {"ok": True, "ticker": ticker, "isin": isin, "tier": quality["data_tier"], "sensitivity": level,
            "model_version": pattern_engine.MODEL_VERSION, "market_stats": level_stats.get("types", {}),
            "stats_meta": {"securities": level_stats.get("securities"),
                           **{k: stats.get(k) for k in ("generated", "universe", "method", "parameters")}},
            "disclaimer": "Historical pattern statistics only; not a trading recommendation."}
    if quality["data_tier"] != "full":
        return {**base, "status": "INSUFFICIENT_LIQUIDITY", "reason": quality.get("reason"), "signals": []}

    result = await market_patterns._pattern_analysis(isin, points, level)
    if result["status"] != "AVAILABLE":
        return {**base, "status": result["status"], "reason": result.get("reason"), "signals": []}
    keep = ("type", "family", "direction", "start_date", "signal_date", "price", "target", "stop",
            "points", "lines", "angles", "box", "outcome", "entry_date", "exit_date", "directional_return_pct")
    return http._json_safe({
        **base, "status": "AVAILABLE", "period": result["period"],
        "signals": [{k: s.get(k) for k in keep} for s in result["signals"]],
        "stock_stats": result["summary"],
        "backtest": {"all": result["backtest"], **result["backtest_by_family"],
                     "fee_bps": result["parameters"]["fee_bps"],
                     "slippage_bps": result["parameters"]["slippage_bps"],
                     "horizon": result["parameters"]["horizon"]},
        "cycle": result["cycle"],
    })


@router.get("/api/admin/minutes/missing", dependencies=[Depends(auth_access._require_admin_user)])
async def api_admin_missing_minutes(limit: int = Query(default=30, ge=1, le=100),
                                    offset: int = Query(default=0, ge=0)) -> dict[str, Any]:
    """Sessions whose minute bars were not saved, newest first, with the securities.

    ``limit`` and ``offset`` count sessions, ``days`` is how many there are.
    ``unconfirmed`` holds securities whose day may have been negotiated deals alone.
    """
    loop = asyncio.get_running_loop()
    found = await loop.run_in_executor(None, partial(catalogue_market_store.missing_minutes, limit, offset))
    listed = await loop.run_in_executor(None, securities_store.get_securities_map)
    tickers = {str(item.get("isin") or "").upper(): ticker for ticker, item in listed.items()}
    names = lambda isins: sorted(tickers.get(isin, isin) for isin in isins)
    return {"ok": True, "days": found["days"], "offset": offset, "limit": limit, "items": [
        {"date": f"{day[:4]}-{day[4:6]}-{day[6:]}", "tickers": names(item["isins"]),
         "unconfirmed": names(item["unconfirmed"])}
        for item in found["items"] for day in [item["date"]]]}
