"""Does the board agree with the exchange? Asked by the machine, every session.

Every time the board has disagreed with the exchange's own bulletin, the failure
had the same two properties: it produced a plausible number rather than an error,
and it was found by a human comparing two screens. The registry's week-old trade
price divides just as happily as the previous close does; a feed that carries 78
of 122 securities returns HTTP 200; a page whose markup changed parses to None and
is skipped in silence. Nothing anywhere asserted that the securities we serve are
the securities that traded, or that a row's numbers come from one session.

These are those assertions. Each one is a statement the exchange itself would
recognise, checked against data we already hold:

  * every security that traded has a quote for that session, and a board row;
  * the session turnover the exchange publishes on a security's page equals the
    sum of the executions it publishes in the trade feed — two independent
    derivations of one number, so a drift in either path shows up here;
  * a traded security's row can actually produce a change % (a price and a
    positive previous close).

They are cheap because they compare stored data, and they fail loudly: the
collector exits non-zero, which is the difference between "the board is wrong for
a week" and "Saturday's run went red".
"""
from __future__ import annotations

from typing import Any, Iterable

# The two paths to a session's turnover round differently (the page prints a
# rounded total, the feed sums exact executions), so agreement is proportional.
TOLERANCE = 0.005
ABS_TOLERANCE = 1.0


def _num(value: Any) -> float | None:
    try:
        return None if value is None else float(value)
    except (TypeError, ValueError):
        return None


def _day(value: Any) -> str:
    """Any of the three date shapes in this pipeline as YYYYMMDD."""
    s = str(value or "").strip()
    if len(s) == 10 and s[2] == "." and s[5] == ".":
        return f"{s[6:]}{s[3:5]}{s[:2]}"
    s = s.replace("-", "")
    return s if len(s) == 8 and s.isdigit() else ""


def _agree(a: float | None, b: float | None) -> bool:
    if a is None or b is None:
        return False
    if abs(a - b) <= ABS_TOLERANCE:
        return True
    scale = max(abs(a), abs(b))
    return scale > 0 and abs(a - b) / scale <= TOLERANCE


def _check(name: str, ok: bool, detail: str, offenders: Iterable[str] = ()) -> dict[str, Any]:
    listed = sorted(offenders)
    return {"name": name, "ok": bool(ok), "detail": detail,
            "offenders": listed[:20], "offender_count": len(listed)}


def audit_session(stats: dict[str, dict], quotes: dict[str, dict], board: list[dict],
                  denylist: Iterable[str] = (), today: str | None = None) -> dict[str, Any]:
    """Audit the latest session the execution feed knows about.

    ``stats``: per-ISIN execution statistics; ``quotes``: per-ISIN exchange quotes;
    ``board``: the merged market rows as served. Returns a verdict with one entry
    per check; ``ok`` is false when any check fails.

    ``today`` (YYYYMMDD, exchange time) says which session is still running. Both
    turnover paths grow all session long and they are read minutes apart — the
    feed first, then the pages — so during the day their totals are *supposed* to
    differ: the 13:00 run summed 68 securities' executions and then read pages
    that had gone on trading, and reported 16 "disagreements" that had all
    settled by 16:10. While the session is open the only wrong direction is
    backwards: a page BEHIND the executions we already summed cannot be
    explained by more trading. Once the day has turned, both sides are final and
    equality is required again.
    """
    suppressed = {str(t).upper() for t in denylist or ()}
    day = max((str(s.get("trade_date") or "") for s in stats.values()), default="")
    traded = {
        isin.upper(): s for isin, s in stats.items()
        if day and str(s.get("trade_date") or "") == day
        and (_num(s.get("total_qty")) or 0) > 0
    }

    rows: dict[str, dict] = {}
    for row in board or []:
        isin = str(row.get("isin") or "").upper()
        if isin:
            rows.setdefault(isin, row)
    # A suppressed ticker is absent from the board on purpose; auditing it would
    # report a gap the site is choosing to have.
    expected = {isin: s for isin, s in traded.items()
                if str((rows.get(isin) or {}).get("ticker") or "").upper() not in suppressed}

    def _label(isin: str) -> str:
        return str((rows.get(isin) or quotes.get(isin) or {}).get("ticker") or isin)

    checks: list[dict[str, Any]] = []

    missing_quotes = {_label(i) for i in expected
                      if str((quotes.get(i) or {}).get("trade_date") or "") != day}
    checks.append(_check(
        "quotes_cover_the_session", not missing_quotes,
        f"{len(expected) - len(missing_quotes)}/{len(expected)} traded securities have "
        f"the exchange's quote for {day or '—'}", missing_quotes))

    missing_rows = {_label(i) for i in expected
                    if i not in rows or _day(rows[i].get("last_trade_date")) != day}
    checks.append(_check(
        "board_carries_the_session", not missing_rows,
        f"{len(expected) - len(missing_rows)}/{len(expected)} traded securities are on "
        "the board with that session's date", missing_rows))

    live = bool(day) and str(today or "") == day
    turnover_off, quantity_off, ahead = set(), set(), set()
    for isin, stat in expected.items():
        quote = quotes.get(isin) or {}
        if str(quote.get("trade_date") or "") != day:
            continue  # already reported as a missing quote
        for page_value, feed_value, offenders in (
            (_num(quote.get("turnover")), _num(stat.get("total_value")), turnover_off),
            (_num(quote.get("quantity")), _num(stat.get("total_qty")), quantity_off),
        ):
            if _agree(page_value, feed_value):
                continue
            if live and page_value is not None and feed_value is not None and page_value > feed_value:
                ahead.add(_label(isin))  # the session went on after we summed it
                continue
            offenders.add(_label(isin))
    still_trading = (" (the session is still open, so a page ahead of the feed is "
                     f"the session continuing — {len(ahead)} such)" if live else "")
    checks.append(_check(
        "turnover_agrees_with_the_executions", not turnover_off,
        "the session turnover on each security's page equals the sum of its "
        "executions in the trade feed" + still_trading, turnover_off))
    checks.append(_check(
        "quantity_agrees_with_the_executions", not quantity_off,
        "the securities traded on each page equal the quantity summed from its "
        "executions" + still_trading, quantity_off))

    uncomputable = set()
    for isin in expected:
        row = rows.get(isin)
        if not row:
            continue  # already reported as a missing row
        last, close = _num(row.get("last_price")), _num(row.get("close_price"))
        if last is None or close is None or close <= 0:
            uncomputable.add(_label(isin))
    checks.append(_check(
        "every_traded_row_states_a_change", not uncomputable,
        "each traded security's row carries a price and a positive previous close, "
        "so the board can state the exchange's move", uncomputable))

    # A row the exchange has never quoted falls back to openinfo's listing
    # registry, whose reference price is usually the nominal and, when it is not,
    # can be years out of date and simply wrong: the board carried Kapitalbank at
    # 1 030 from February 2024 while both the exchange's own closing series and
    # openinfo's execution record for that very day said 5 284.8. A registry row
    # that names a trade date is the case that must never happen — the exchange
    # published that session, so its price is the one to serve. A registry row
    # with no trade date at all is a security that has never traded, and the
    # reference price is the only price there is.
    registry_priced = {
        str(row.get("ticker") or isin)
        for isin, row in rows.items()
        if row.get("inactive") and str(row.get("last_trade_date") or "").strip()
        and str(row.get("ticker") or "").upper() not in suppressed
    }
    checks.append(_check(
        "no_row_is_priced_from_the_registry", not registry_priced,
        "every security that has ever traded is priced by the exchange, not by "
        "openinfo's listing registry", registry_priced))

    return {
        "ok": all(c["ok"] for c in checks),
        "trade_date": day or None,
        # Whether the audited session was still running when this was answered —
        # a reader comparing two runs needs to know which of them was final.
        "session_open": live,
        "still_trading": sorted(ahead),
        "traded": len(traded),
        "audited": len(expected),
        "quoted": sum(1 for i in expected
                      if str((quotes.get(i) or {}).get("trade_date") or "") == day),
        "on_board": sum(1 for i in expected if i in rows),
        "board_rows": len(rows),
        "checks": checks,
    }


# A share-count event moves the exchange's reference by a whole ratio (2, 3, 1.5…);
# a stored close that merely disagrees with the exchange's own (a tie resolved the
# other way) moves it by a fraction of one day's corridor. The line between the two
# is the corridor itself: the exchange limits a session to ±20 % of its reference.
SHARE_EVENT_MIN_RATIO_DEVIATION = 0.2


def reference_breaks(history: dict[str, list[dict]], tickers: dict[str, str],
                     actions_for=None) -> list[dict[str, Any]]:
    """Sessions whose exchange reference is not the close stored before them.

    Every session the exchange publishes carries its change, so ``close - change``
    is the reference the exchange measured that session from — its previous
    close. In the store that must be the close of the row before (carried-forward
    rows included: they ARE the exchange's close of a day without trades). Over a
    year of openinfo's archive the two agree in 13 563 of 13 587 consecutive pairs;
    every exception is either a session the archive itself lost (21.04.2026) or a
    reference the exchange RESET — a share-count event:

    * UZTL 21.04.2026: closes 5 760, then 2 880 against a reference of 2 400 —
      followed by four sessions of exactly +20 % from it;
    * TRSB / TRSBP 25.08.2026: 16 500 / 190 000 before, references of 8 250 /
      95 000 after — two for one.

    Unregistered in corporate_actions.py, such an event stays in every period
    that spans it: the board's «1Г» compares today's price with one in the old
    unit, and a move across it reads as a 50 % crash or a 200 % rally.

    A move the corridor does not allow is NOT, by itself, an error: ORFI printed
    573,95 on 27.07.2021 against its previous close of 1 250 from 07.10.2016 —
    −54 % — and the exchange's own reference that session was that 1 250. It is
    the reference, not the size of the move, that tells a real print from a
    broken history.

    A break at a registered event's ex-date by that event's ratio is the event
    itself and is not listed. ``actions_for(ticker)`` defaults to the register.
    """
    if actions_for is None:
        import corporate_actions

        actions_for = corporate_actions.actions_for
    out: list[dict[str, Any]] = []
    for isin, rows in (history or {}).items():
        ticker = str(tickers.get(isin) or isin)
        series = sorted((r for r in rows or [] if (_num(r.get("close_price")) or 0) > 0),
                        key=lambda r: _day(r.get("trade_date")))
        events = list(actions_for(ticker) or ())
        for prev, cur in zip(series, series[1:]):
            change = _num(cur.get("change_value"))
            if change is None:
                continue
            before = _num(prev["close_price"])
            reference = _num(cur["close_price"]) - change
            if abs(reference - before) <= max(0.011, abs(before) * 1e-6):
                continue
            ratio = before / reference if reference > 0 else None
            start, end = _day(prev.get("trade_date")), _day(cur.get("trade_date"))
            factor = 1.0
            for action in events:
                if start < str(action.ex_date).replace("-", "") <= end:
                    factor *= float(action.ratio)
            if factor != 1.0 and ratio and abs(ratio / factor - 1) <= 0.02:
                continue
            out.append({
                "ticker": ticker, "isin": isin, "date": end, "previous_date": start,
                "previous_close": before, "reference": round(reference, 6),
                "ratio": round(ratio, 4) if ratio else None,
                "kind": ("share_event_suspected"
                         if ratio is None or abs(ratio - 1) >= SHARE_EVENT_MIN_RATIO_DEVIATION
                         else "close_disagrees_with_reference"),
            })
    return out


def history_check(history: dict[str, list[dict]], tickers: dict[str, str],
                  actions_for=None) -> dict[str, Any]:
    """The reference-continuity audit as one verdict check (non-blocking).

    Informational, not a reason to fail a collector run: what it finds is a
    corporate action to verify and register, or a close the reconcile pass
    (``--backfill-history``) replaces with the exchange's own — neither is fixed
    by retrying the session.
    """
    breaks = reference_breaks(history, tickers, actions_for)
    events = [b for b in breaks if b["kind"] == "share_event_suspected"]
    closes = [b for b in breaks if b["kind"] != "share_event_suspected"]
    check = _check(
        "history_follows_the_exchange_reference", not breaks,
        f"every stored session is measured by the exchange from the close stored before it; "
        f"{len(events)} reference reset(s) look like an unregistered share-count event, "
        f"{len(closes)} stored close(s) disagree with the exchange's next reference",
        {f"{b['ticker']} {b['date']} ×{b['ratio']}" for b in events}
        | {f"{b['ticker']} {b['previous_date']}" for b in closes})
    check["blocking"] = False
    check["breaks"] = breaks[:50]
    return check


def splits_check(history: dict[str, list[dict]]) -> dict[str, Any]:
    """Splits uzse.uz lists inside the stored history that its prices do not show.

    Their earlier prices are left as printed (catalogue/exchange_splits.py), so each is
    either a coefficient that changed no price or a cliff on the chart: a person decides.
    """
    import corporate_actions

    open_ = [s for s in corporate_actions.unrestated_splits()
             if any(_day(r.get("trade_date")) < _day(s.date) for r in (history or {}).get(s.isin) or [])]
    check = _check("exchange_splits_are_restated", not open_,
                   f"{len(open_)} split(s) listed by uzse.uz have no matching step in the stored prices",
                   {f"{s.ticker} {s.date} ×{s.ratio:g}" for s in open_})
    check["blocking"] = False
    return check


def format_verdict(verdict: dict[str, Any]) -> str:
    """One log line per check — what a collector run prints when it disagrees."""
    lines = [f"market audit {'OK' if verdict.get('ok') else 'FAILED'} "
             f"for {verdict.get('trade_date')}: {verdict.get('audited')} traded securities, "
             f"{verdict.get('quoted')} quoted, {verdict.get('on_board')} on the board"]
    for check in verdict.get("checks") or []:
        mark = "ok  " if check.get("ok") else ("WARN" if check.get("blocking") is False else "FAIL")
        lines.append(f"  [{mark}] {check['name']}: {check['detail']}"
                     + (f" — {', '.join(check['offenders'])}"
                        f"{' …' if check['offender_count'] > len(check['offenders']) else ''}"
                        if check.get("offenders") else ""))
    return "\n".join(lines)
