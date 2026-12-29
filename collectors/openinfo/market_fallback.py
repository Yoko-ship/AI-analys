"""Validated UZSE market data from OpenInfo when the exchange is unreachable."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
import json
import logging
import math
import statistics
from typing import Any

import openinfo_http
from collectors.openinfo.transport import _json_get, _make_session
import trade_stats as ts

log = logging.getLogger(__name__)
TASHKENT = timezone(timedelta(hours=5))
# Bound records independently of pages: OpenInfo may cap a requested 1,000
# rows at 100 (04.11.2026 needed 148 pages for 14,742 executions). Keep the
# original 100,000-record capacity even at that smaller page size. A separate
# request ceiling still stops a malformed response advertising tiny pages.
MAX_SESSION_RECORDS = 100_000
MAX_SESSION_PAGES = 1_000


def _number(value: Any) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise ValueError("non-finite market number")
    return number


def _price_below(price: float, bound: float | None) -> bool:
    # OpenInfo mixes decimal and binary-float prices, including within the
    # same conclusion. Match the tolerance used to reconcile daily prices.
    return bound is not None and price < bound and not math.isclose(
        price, bound, rel_tol=1e-7, abs_tol=.01)


def _latest_day(client: Any) -> str:
    payload = _json_get(client, "/iuzse/trade-results/", {"page": 1, "page_size": 1})
    stamp = datetime.fromisoformat(payload["results"][0]["trade_datetime"])
    if stamp.tzinfo is not None:
        stamp = stamp.astimezone(TASHKENT)
    if stamp.date() > datetime.now(TASHKENT).date():
        raise ValueError("archive latest session is in the future")
    return stamp.date().isoformat()


def latest_session(*, session: Any = None) -> str:
    """The archive's newest session as YYYYMMDD — one request."""
    return _latest_day(session or _make_session()).replace("-", "")


def conclusions_posted(day: str, *, session: Any = None) -> bool:
    """Whether openinfo holds the day's conclusions yet — one request for all securities.

    ``isu_cd=""`` answers every security's conclusion for the dates asked
    (73 rows for 30.09). end_date is exclusive, so ask one day past.
    """
    iso = date.fromisoformat(f"{day[:4]}-{day[4:6]}-{day[6:]}" if len(day) == 8 else day)
    payload = _json_get(session or _make_session(), "/iuzse/conclusions/", {
        "isu_cd": "", "start_date": iso.isoformat(), "end_date": (iso + timedelta(days=1)).isoformat()})
    return any(str(p.get("date")) == iso.isoformat() for p in payload.get("results") or [])


def _board_execution(record: dict, day: str) -> dict | None:
    """One archive record as a board execution; None off the board; ValueError if broken.

    The archive carries every market the exchange runs. REPO deals (`RPO`)
    are financing, not board trades, and two of them on 28.09 made the whole
    session look corrupt, so nothing was published. A named market off the
    board is skipped; a missing one is still a broken record.
    """
    item = dict(record, issue_code=str(record["isin_code"]).strip().upper(), trade_date=day)
    market = str(item.get("market_id") or "")
    if market and market not in {"STK", "BND"}:
        return None
    if (not item["issue_code"] or not item.get("board_id")
            or item.get("market_id") not in {"STK", "BND"}
            or ts.trade_moment(item) is None):
        raise ValueError("archive execution has no valid identity/date/market")
    for field in ("trade_price", "trade_quantity", "trading_value"):
        item[field] = _number(item[field])
        if item[field] <= 0:
            raise ValueError("archive execution has a non-positive value")
    return item


def _on_another_day(record: dict, iso_day: str) -> bool:
    try:
        return _local_timestamp(record["trade_datetime"]).date().isoformat() != iso_day
    except (KeyError, TypeError, ValueError):
        return False                     # it states no day at all


class NoSession(ValueError):
    """The archive holds no executions on that day: a holiday or a day off."""


class SurplusRows(ValueError):
    """The archive served more executions than its own count says it holds.

    09.10.2026: count 7 334, rows 7 335, the same in one page or eight — one
    BECMP execution listed twice, while the day's conclusion counts it once.
    The read is otherwise whole; only the conclusions can say which row is the
    phantom (see ``_drop_phantoms``).
    """

    def __init__(self, trades: list[dict], surplus: int):
        super().__init__(f"archive served {surplus} execution(s) beyond its count")
        self.trades = trades
        self.surplus = surplus


def _served_twice(records: list[dict], count: int) -> bool:
    """Whether one security's list came whole twice.

    03.11.2026: BECMP's count is 4 and its rows 8, each of the four trades listed
    twice, and so on every day it trades. The count and an even number of every
    row leave one reading; anything less regular stays SurplusRows.
    """
    rows = Counter(json.dumps(record, sort_keys=True, default=str) for record in records)
    return len(records) == 2 * count and all(n % 2 == 0 for n in rows.values())


def _read_executions(client: Any, iso_day: str, *, still_newest: bool,
                     max_pages: int = MAX_SESSION_PAGES, isin: str | None = None,
                     recheck_single_page: bool = True,
                     broken: set[str] | None = None, halve: bool = False) -> list[dict]:
    """Every board execution of one session, or ValueError — never a short read.

    Pin the session before pagination; require the advertised count on every
    page and recheck it afterwards. Preserve identical executions: the archive
    has no execution IDs, and separate auction trades can share every visible
    field. Deduplicating those would understate actual volume. ``still_newest``
    also requires the session to still be the archive's newest when the read
    ends — a pinned older one cannot be the session still being written.

    A record that states no usable trade refuses the read, unless the caller
    passes ``broken``: the record's security is then named there and none of its
    trades are returned, because the fault is that security's and the read is
    whole. A trade of another day, or a record that names no security, is a
    fault of the read itself and always refuses it.

    ``halve`` takes a list served whole twice (``_served_twice``) once; the
    evening's statistics do not ask for it and keep refusing such a security.
    """
    day = iso_day.replace("-", "")
    params = {"start_date": iso_day, "end_date": iso_day, "page_size": 1000}
    if isin:
        params["isu_cd"] = isin
    trades: list[dict] = []
    records: list[dict] = []
    read = 0
    other_markets: dict[str, int] = defaultdict(int)
    expected = pages = page_size = None
    first = None
    for page in range(1, max_pages + 1):
        payload = _json_get(client, "/iuzse/trade-results/", {**params, "page": page})
        batch = payload["results"]
        if first is None:
            first = payload
            expected, pages, page_size = (int(payload[k]) for k in
                                          ("count", "total_pages", "page_size"))
            if expected == 0 and not still_newest:
                raise NoSession(iso_day)
            if expected <= 0 or page_size <= 0 or pages < 1:
                raise ValueError("invalid archive session pagination")
            if pages != math.ceil(expected / page_size):
                raise ValueError("archive page count disagrees with record count")
            if expected > MAX_SESSION_RECORDS:
                raise ValueError(f"archive session exceeds record budget: {expected} > {MAX_SESSION_RECORDS}")
            if pages > max_pages:
                raise ValueError(f"archive session exceeds page budget: {pages} > {max_pages} "
                                 f"({expected} records, {page_size} per page)")
            log.info("OpenInfo %s: reading %d executions across %d pages (%d per page)",
                     iso_day, expected, pages, page_size)
        if (payload["count"] != expected or payload["total_pages"] != pages
                or payload["page_size"] != page_size or payload["current_page"] != page
                or payload["has_next"] is not (page < pages)
                or not isinstance(batch, list)
                # More rows than the count is SurplusRows below; fewer is a short read.
                or len(batch) < min(page_size, expected - read)):
            raise ValueError("archive session changed or a page is incomplete")
        read += len(batch)
        records += batch
        if read > MAX_SESSION_RECORDS:
            raise ValueError(f"archive session exceeds record budget: {read} > {MAX_SESSION_RECORDS}")
        for record in batch:
            if isin and str(record.get("isin_code") or "").strip().upper() != isin:
                raise ValueError("filtered archive returned another security")
            try:
                item = _board_execution(record, day)
            except (KeyError, TypeError, ValueError):
                owner = str(record.get("isin_code") or "").strip().upper()
                if broken is None or not owner or _on_another_day(record, iso_day):
                    raise
                broken.add(owner)
                continue
            if item is None:
                other_markets[str(record.get("market_id"))] += 1
            else:
                trades.append(item)
        if page == pages:
            break
    if pages > 1 or recheck_single_page:
        check = _json_get(client, "/iuzse/trade-results/", {**params, "page": 1})
        if check != first:
            raise ValueError("archive session changed while being read")
    if read < expected or (still_newest and _latest_day(client) != iso_day):
        raise ValueError("archive session changed while being read")
    if broken:
        trades = [trade for trade in trades if trade["issue_code"] not in broken]
    if not trades and not broken:
        raise ValueError("archive session has no board executions")
    if other_markets:
        log.info("OpenInfo fallback: skipped executions off the board: %s",
                 ", ".join(f"{k} {v}" for k, v in sorted(other_markets.items())))
    if halve and _served_twice(records, expected):
        half: Counter = Counter()
        kept = []
        for trade in trades:
            half[key := json.dumps(trade, sort_keys=True, default=str)] += 1
            if half[key] % 2:
                kept.append(trade)
        return kept
    if read > expected:
        raise SurplusRows(trades, read - expected)
    return trades


def _verified_securities(grouped, iso_day, read_security):
    """Replace suspect market-wide rows with complete per-security reads."""
    verified, withheld = [], []
    for isin, rows in sorted(grouped.items()):
        try:
            checked = read_security(isin)
        except Exception as error:
            log.warning('OpenInfo %s %s withheld: %s', iso_day, isin, type(error).__name__)
            withheld.append({'isin': isin, 'ticker': (rows[0].get('ticker') if rows else None) or isin})
        else:
            # The market-wide read may skip or repeat trades at page boundaries.
            # The complete filtered read supplies this security's whole session.
            verified.extend(checked)
    return verified, withheld


def _session_boards(client, iso_day, markets=("STK", "BND")):
    """Group the screener's stock and bond board totals for this session by ISIN."""
    expected = defaultdict(dict)
    for market in markets:
        for page in range(1, MAX_SESSION_PAGES + 1):
            payload = _json_get(client, "/iuzse/stock-screener/",
                                {"mkt_id": market, "page_size": 100, "page": page})
            for item in payload["results"]:
                if str(item.get("trade_datetime") or "")[:10] != iso_day:
                    continue
                isin, board = item["isin_code"], item["board_id"]
                if item["market_id"] != market:
                    continue
                expected[isin][market, board] = item
            if payload["has_next"] is False:
                break
            if payload["has_next"] is not True or not payload["results"]:
                raise ValueError("Invalid market screener pagination")
        else:
            raise ValueError("Market screener exceeds page budget")
    return expected


def session_so_far(iso_day: str, markets=("STK", "BND"), *, session: Any = None) -> dict[str, dict]:
    """Each security's session so far by ISIN, from one read of the screener.

    ``totals`` are the shares and сумы traded, ``last_trade`` the newest
    regular-board print (``_last_regular_print``). Either is absent when the
    screener does not state it readably; one bad row costs only its own security.

    The screener keeps a running total per board through the day (22.12.2026,
    15:42: all 63 shares the uzse.uz strip printed, at the strip's own last
    prices). Negotiated boards (T1, NC) are left out, as the exchange's own
    bulletin and the evening statistics leave them out, so the evening's figure
    only completes this one. It carries no count of trades.
    """
    found: dict[str, dict] = {}
    for isin, boards in _session_boards(session or _make_session(), iso_day, markets).items():
        regular = [item for item in boards.values() if not ts._is_block(item)]
        if not regular:
            continue
        found[isin] = {}
        try:
            found[isin]["totals"] = {
                "quantity": math.fsum(_number(i["trade_quantity"]) for i in regular),
                "turnover": round(math.fsum(_number(i["trade_volume"]) for i in regular), 2)}
        except (KeyError, TypeError, ValueError):
            log.warning("OpenInfo screener %s %s: unreadable session totals", iso_day, isin)
        try:
            printed = _last_regular_print(regular)
        except (KeyError, TypeError, ValueError):
            printed = None
        if printed:
            found[isin]["last_trade"] = printed[0]
        else:
            log.warning("OpenInfo screener %s %s: no single last price", iso_day, isin)
    return found


def _matches_board_turnover(rows, boards):
    for key, item in boards.items():
        fills = [r for r in rows if (r["market_id"], r["board_id"]) == key]
        if (sum(r["trade_quantity"] for r in fills) != _number(item["trade_quantity"])
                or round(math.fsum(r["trading_value"] for r in fills), 2) != round(_number(item["trade_volume"]), 2)):
            return False
    return True


def _last_regular_print(boards):
    """The screener's newest regular-board print, and the board rows that state it.

    None without a regular board, without a positive price, or when two boards
    state different prices at that same moment. Raises on an unreadable row.
    The reference price is known only when the screener states the change.
    """
    eligible = [b for b in boards if not ts._is_block(b)]
    if not eligible:
        return None
    latest = max(_local_timestamp(b["trade_datetime"]) for b in eligible)
    last = [b for b in eligible if _local_timestamp(b["trade_datetime"]) == latest]
    prices = {_number(b["trade_price"]) for b in last}
    if len(prices) != 1 or (price := prices.pop()) <= 0:
        return None
    board = last[0]
    trade = {"isin": board["isin_code"], "market": board["market_id"],
             "ticker": board.get("ticker") or board["isin_code"],
             "price": price, "traded_at": latest.isoformat(timespec="microseconds")}
    changes = {b.get("change") for b in last}
    if len(changes) == 1 and None not in changes:
        try:
            reference = price - _number(changes.pop())
        except (TypeError, ValueError):
            reference = 0
        if reference > 0:
            trade["reference_price"] = reference
    return trade, last


def _confirmed_last_trade(boards, executions):
    """Match the screener's latest regular-board print to a dated execution.

    An unreliable execution count still permits this identity check. Never
    sum these rows or infer a close, a range or a trade count from them.
    """
    fills = [r for r in executions if not ts._is_block(r)]
    if not fills:
        return None
    try:
        printed = _last_regular_print(boards.values())
        if not printed:
            return None
        trade, last = printed
        latest = _local_timestamp(trade["traded_at"])
        if max(_local_timestamp(r["trade_datetime"]) for r in fills) != latest:
            return None
        for board in last:
            if not any(r["issue_code"] == board["isin_code"] and r["market_id"] == board["market_id"]
                       and r["board_id"] == board["board_id"] and r["trade_price"] == trade["price"]
                       and _local_timestamp(r["trade_datetime"]) == latest for r in fills):
                return None
        return trade
    except (KeyError, ValueError, TypeError):
        return None


def _verify_provisional_turnover(iso_day, grouped, validation, session_boards, read_security):
    """Use complete filtered reads and flag disagreements with screener totals."""
    withheld = {item["isin"] for item in validation["withheld"]}
    for isin, boards in session_boards.items():
        if isin in withheld or _matches_board_turnover(grouped.get(isin, []), boards):
            continue
        try:
            checked = read_security(isin)
        except Exception as error:
            grouped.pop(isin, None)
            validation["partial"] = True
            validation["withheld"].append({"isin": isin, "ticker": next(iter(boards.values()))["ticker"]})
            log.warning("OpenInfo %s %s provisional turnover withheld: %s", iso_day, isin, type(error).__name__)
        else:
            grouped[isin] = checked
            if not _matches_board_turnover(checked, boards):
                validation.setdefault('disputed', []).append({
                    'isin': isin, 'ticker': next(iter(boards.values()))['ticker']})
                log.warning('OpenInfo %s %s: publishing provisional executions; screener totals differ',
                            iso_day, isin)


# The most securities whose official conclusion may stand in for executions
# that disagree with it — at most five, and at most one in ten of the traded
# ones — before the session is treated as misread instead.
MAX_RECONCILED = 5


def _matches_conclusion(row: dict, quote: dict) -> bool:
    return (all(quote.get(q) is not None and math.isclose(quote[q], row[k], rel_tol=1e-9, abs_tol=.02)
                for q, k in (("quantity", "total_qty"), ("turnover", "total_value")))
            and all(quote.get(f) is not None and row.get(f) is not None
                    and math.isclose(quote[f], row[f], rel_tol=1e-7, abs_tol=.01)
                    for f in ("high_price", "low_price")))


def _official_day(row: dict, quote: dict) -> None:
    """Restate one security's day from its official conclusion, in place.

    09.10.2026: the archive's executions over-counted SQBNP (+421 shares),
    ALKBP (+108 828) and BECMP (one execution listed twice; the archive's own
    count was one short of its rows) against the exchange's conclusions, and
    the whole session was refused all weekend. The conclusion is the
    exchange's official figure for the day, so volume, turnover and the price
    range are taken from it; the execution count and largest deal stay as read.
    """
    for field in ("quantity", "turnover", "open_price", "close_price", "high_price", "low_price"):
        if quote.get(field) is None:
            raise ValueError(f"conclusion for {row['isin']} has no {field}")
    row["total_qty"] = quote["quantity"]
    row["total_value"] = round(quote["turnover"], 2)
    for field in ("open_price", "close_price", "high_price", "low_price"):
        row[field] = quote[field]
    row["vwap"] = round(row["total_value"] / row["total_qty"], 2) if row["total_qty"] else None
    big_value, big_qty = row.get("largest_value"), row.get("largest_qty")
    row["largest_pct_value"] = (round(min(big_value / row["total_value"] * 100, 100), 2)
                                if big_value is not None and row["total_value"] else None)
    row["largest_pct_qty"] = (round(min(big_qty / row["total_qty"] * 100, 100), 2)
                              if big_qty is not None and row["total_qty"] else None)


def fetch_latest_trade_stats(*, min_day: str | None = None, session: Any = None,
                             max_pages: int = MAX_SESSION_PAGES, session_day: str | None = None) -> dict:
    """Return validated session data, preserving official quotes in partial reads.

    ``session_day`` (YYYY-MM-DD) publishes that finished session instead of the
    newest one — the newest is often still being written (trading, or openinfo
    not yet holding its daily conclusions), and an operator may need the one
    before it now rather than at 21:30.

    The executions are read by ``_read_executions``; the official daily
    conclusions must agree before execution-derived statistics are published.
    Independently valid daily quotes survive disputed execution totals.
    """
    failure = {"source": "openinfo", "reachable": False, "complete": False,
               "trade_date": None, "count": 0, "stats": {}, "intraday": [], "minutes": []}
    client = session or _make_session()
    try:
        latest = _latest_day(client)
        iso_day = latest
        if session_day:
            iso_day = date.fromisoformat(str(session_day)).isoformat()
            if iso_day > latest:
                raise ValueError(f"archive has no session {iso_day} yet (latest {latest})")
        day = iso_day.replace("-", "")
        if min_day and day < str(min_day).replace("-", ""):
            raise ValueError("archive is behind the exchange session")
        surplus = 0
        try:
            trades = _read_executions(client, iso_day, still_newest=not session_day,
                                      max_pages=max_pages)
        except SurplusRows as extra:
            trades, surplus = extra.trades, extra.surplus

        grouped: dict[str, list] = defaultdict(list)
        for trade in trades:
            grouped[trade["issue_code"]].append(trade)
        stats = {isin: ts._aggregate(isin, rows, day) for isin, rows in grouped.items()}
        quotes = fetch_quotes([(isin, row["market"]) for isin, row in stats.items()],
                              session=client, as_of=iso_day)
        quoted = {row["isin"]: row for row in quotes}
        traded = [isin for isin, row in stats.items() if row["trade_count"]]
        conclusions_out = traded and not any((quoted.get(isin) or {}).get("trade_date") == day
                                             for isin in traded)
        validation = {'trade_date': day, 'partial': False, 'withheld': []}
        observed = grouped.copy()
        filtered_fills = {}

        def read_security(isin):
            # The ISIN pages may include a closing fill omitted at a market-wide
            # page boundary. Preserve the fills for the price/time check even
            # when their count or turnover makes the session totals unusable.
            try:
                fills = _read_executions(client, iso_day, still_newest=False, max_pages=max_pages, isin=isin)
            except SurplusRows as extra:
                filtered_fills[isin] = extra.trades
                raise
            filtered_fills[isin] = fills
            return fills

        if surplus and conclusions_out:
            if not _session_finished(iso_day):
                raise ValueError(f"session {iso_day} is still trading")
            trades, withheld = _verified_securities(grouped, iso_day, read_security)
            validation.update(partial=bool(withheld), withheld=withheld)
            grouped = defaultdict(list)
            for trade in trades:
                grouped[trade['issue_code']].append(trade)
            stats = {isin: ts._aggregate(isin, rows, day) for isin, rows in grouped.items()}
            traded = [isin for isin, row in stats.items() if row['trade_count']]
            quotes = [q for q in quotes if q['isin'] in stats]
            log.warning('OpenInfo %s: %d verified securities, %d withheld', day, len(stats), len(withheld))
        if conclusions_out:
            # openinfo posts the day's conclusions only overnight (none by 21:30
            # on 02.10, 05.10 or 06.10), while its executions are complete at the
            # close — and a day rebuilt from them matched the conclusions exactly
            # (15/15 securities, OHLC and volume, 05–06.10). So a FINISHED session
            # is published from the executions now, marked provisional; the next
            # run that finds the conclusions publishes the official one over it.
            if not _session_finished(iso_day):
                raise ValueError(f"session {iso_day} is still trading and has no conclusions")
            boards = _session_boards(client, iso_day)
            _verify_provisional_turnover(iso_day, grouped, validation, boards, read_security)
            last_trades = []
            for item in validation["withheld"]:
                isin = item["isin"]
                candidates = observed.get(isin, []) + filtered_fills.get(isin, [])
                trade = _confirmed_last_trade(boards.get(isin, {}), candidates)
                if trade:
                    last_trades.append(trade)
            if not grouped and not last_trades:
                raise ValueError("no security could be independently verified")
            trades = [trade for rows in grouped.values() for trade in rows]
            stats = {isin: ts._aggregate(isin, rows, day) for isin, rows in grouped.items()}
            traded = [isin for isin, row in stats.items() if row["trade_count"]]
            quotes = [q for q in quotes if q["isin"] in stats and q["isin"] not in traded] + [
                _provisional_quote(isin, stats[isin], grouped[isin], quoted.get(isin), day)
                for isin in traded]
            log.info("OpenInfo fallback: %s provisional from %d executions, %d securities "
                     "(conclusions not posted yet)", day, len(trades), len(stats))
            edges = {(isin, day): (stats[isin]["open_price"], stats[isin]["close_price"]) for isin in traded}
            return {"source": "openinfo", "reachable": True, "complete": not validation["partial"],
                    "partial": validation["partial"], "validation": validation, "provisional": True, "trade_date": day, "count": len(stats),
                    "stats": stats, "quotes": quotes, "last_trades": last_trades,
                    "intraday": session_bars(trades, edges),
                    "minutes": session_bars(trades, edges, minutes=1)}
        disagree: list[str] = []
        for isin, row in stats.items():
            if not row["trade_count"]:
                continue  # negotiated trades have no auction close
            quote = quoted.get(isin) or {}
            if quote.get("trade_date") != day:
                raise ValueError(f"archive conclusions lag executions for {isin}")
            if not _matches_conclusion(row, quote):
                # The full-market pages can repeat/omit tied closing-auction
                # executions across their boundaries without changing count.
                # Do not deduplicate real identical trades or loosen the daily
                # checks: replace this security only with a complete filtered
                # read whose totals and range agree with its official day.
                try:
                    checked = _read_executions(client, iso_day, still_newest=False,
                                               max_pages=max_pages, isin=isin)
                    verified = ts._aggregate(isin, checked, day)
                    if _matches_conclusion(verified, quote):
                        row = stats[isin] = verified
                        grouped[isin] = checked
                        log.info("OpenInfo %s %s: recovered from %d independently read executions",
                                 iso_day, isin, len(checked))
                except Exception as error:
                    log.warning("OpenInfo %s %s filtered recovery unavailable: %s",
                                iso_day, isin, type(error).__name__)
            if not _matches_conclusion(row, quote):
                disagree.append(isin)
                continue
            for field in ("open_price", "close_price"):
                if quote[field] is None or not row["low_price"] - .01 <= quote[field] <= row["high_price"] + .01:
                    raise ValueError(f"archive {field} is outside the execution range for {isin}")
            # Simultaneous auction trades lack IDs in this archive. The official
            # daily conclusion resolves their order; arbitrary row order cannot.
            for field in ("open_price", "close_price", "high_price", "low_price"):
                row[field] = quote[field]
        traded_count = sum(1 for row in stats.values() if row["trade_count"])
        if len(disagree) > MAX_RECONCILED or len(disagree) * 10 > traded_count:
            # Widespread disagreement is not permission to restate the whole
            # session. Keep only securities that passed the original checks or
            # a complete filtered read; expose the delayed names to readers.
            validation.update(partial=True, withheld=[
                {"isin": isin, "ticker": quoted[isin].get("ticker") or isin}
                for isin in sorted(disagree)])
            for isin in disagree:
                stats.pop(isin)
                grouped.pop(isin)
            # The daily conclusions are independently published official data.
            # Disputed executions cannot supply statistics or hourly bars, but
            # must not discard valid daily quotes, even if no executions pass.
            log.warning("OpenInfo %s: %d verified securities, %d withheld after conclusion checks",
                        day, len(stats), len(disagree))
            disagree = []
        for isin in disagree:
            _official_day(stats[isin], quoted[isin])
        if disagree or surplus:
            log.warning("OpenInfo fallback: %s executions disagree with the conclusions for %s"
                        " (archive rows beyond its count: %d) — the official conclusion stands",
                        day, ", ".join(sorted(disagree)) or "no security", surplus)
        trades = [trade for rows in grouped.values() for trade in rows]
        log.info("OpenInfo fallback: %s %s, %d executions, %d securities",
                 day, "partial" if validation["partial"] else "complete", len(trades), len(stats))
        edges = {(isin, day): (row.get("open_price"), row.get("close_price")) for isin, row in stats.items()}
        return {"source": "openinfo", "reachable": True, "complete": not validation["partial"],
                "partial": validation["partial"], "validation": validation,
                "trade_date": day, "count": len(stats), "stats": stats,
                "intraday": session_bars(trades, edges),
                "minutes": session_bars(trades, edges, minutes=1),
                "quotes": quotes}
    except Exception:
        log.exception("OpenInfo market session unavailable or incomplete; nothing published")
        return failure


# The session's last executions land at 16:02 (05.10, 06.10); after this the
# archive holds the whole day.
_SESSION_CLOSED = (16, 5)


def _session_finished(iso_day: str) -> bool:
    now = datetime.now(TASHKENT)
    return iso_day < now.date().isoformat() or (now.hour, now.minute) >= _SESSION_CLOSED


def _provisional_quote(isin: str, row: dict, trades: list[dict], official: dict | None,
                       day: str) -> dict:
    """One security's day as its conclusion will state it, from the executions.

    High, low, quantity and turnover are exact. The day's open and close are the
    first and last execution. Several at the same millisecond at different
    prices are one order sweeping the book, which the archive does not order:
    a sweep starts at the level nearest the price before it and ends at the
    level furthest from it. That is how the conclusions resolved every such
    open and close on 06.10 (YRFS 4 176 → 3 905…3 889 closed at 3 889, UZIR
    11 500 → 11 110…11 070 at 11 070, ACMT2B5 107 800 → 108 027,65 at
    108 027,65; its open nearest the previous close). The previous close is
    the latest official one, which the exchange's change is measured against.
    """
    official = official or {}
    previous = official.get("close_price") if official.get("trade_date", "") < day else None
    stamps: dict[str, list[float]] = defaultdict(list)
    for trade in trades:
        if not ts._is_block(trade) and _number(trade.get("trade_price") or 0) > 0:
            stamps[ts.trade_moment(trade)[2][0]].append(_number(trade["trade_price"]))
    if stamps:
        order = sorted(stamps)
        first, last = stamps[order[0]], stamps[order[-1]]
        row["open_price"] = _nearest(first, previous)
        before = statistics.median(stamps[order[-2]]) if len(order) > 1 else previous
        row["close_price"] = (max(last, key=lambda p: (abs(p - before), -p))
                              if before is not None else statistics.median_low(last))
    close = row["close_price"]
    change = close - previous if previous else None
    history = [h for h in official.get("history") or [] if h["date"] < day]
    history.append({"date": day, "close": close, "change": change,
                    "quantity": row["total_qty"], "turnover": row["total_value"]})
    return {"isin": isin, "market": row.get("market"), "ticker": official.get("ticker"),
            "name": official.get("name"), "trade_date": day, "close_price": close,
            "prev_close": previous, "change_value": change,
            "change_percent": round(change / abs(previous) * 100, 4) if previous and change is not None else None,
            "quantity": row["total_qty"], "turnover": row["total_value"],
            "open_price": row["open_price"], "high_price": row["high_price"],
            "low_price": row["low_price"], "history": history[-21:], "provisional": True}


def _nearest(prices: list[float], anchor: float | None) -> float:
    """The tied price closest to ``anchor``; the lower one on a draw."""
    if anchor is None:
        return statistics.median_low(prices)
    return min(prices, key=lambda p: (abs(p - anchor), p))


def session_bars(trades: list[dict], anchors: dict[tuple[str, str], tuple],
                 minutes: int = 60) -> list[dict]:
    """The chart's bars from the archive's executions: hourly, or of ``minutes``.

    ``trade_stats.rolled_bars`` builds them exactly as it does from uzse.uz's
    feed. The one thing the archive lacks is uzse's trade number: a bar that
    opens or closes with several executions in the same millisecond at
    different prices does not say which came first (7–8 % of the hourly bars on
    29–30.09; the tied prices sit a median 0,2 % apart, 3,6 % at the 90th
    percentile). Such an edge takes one of its own tied prices — a real
    execution, never an average: the day's first open and last close come from
    the official conclusion (``anchors``: (isin, YYYYMMDD) -> (open, close)); a
    bar in between opens nearest the previous bar's close and closes nearest the
    next bar's opening executions. High, low, quantity and turnover are exact.
    """
    bars = ts.rolled_bars(trades, minutes)
    edges: dict[tuple, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    for trade in trades:
        if ts._is_block(trade):
            continue
        moment = ts.trade_moment(trade)
        edges[(trade["issue_code"], moment[0], ts.bucket_start(moment, minutes))][moment[2][0]].append(
            trade["trade_price"])
    series: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for bar in bars:
        series[(bar["isin"], bar["date"])].append(bar)
    for key, day_bars in series.items():
        day_bars.sort(key=lambda b: b["minute"])
        day_open, day_close = anchors.get(key) or (None, None)
        for i, bar in enumerate(day_bars):
            stamps = edges[(bar["isin"], bar["date"], bar["minute"])]
            opening, closing = stamps[min(stamps)], stamps[max(stamps)]
            if len(set(opening)) > 1:
                bar["open"] = _nearest(opening, day_open if i == 0 else day_bars[i - 1]["close"])
            if len(set(closing)) > 1:
                if i == len(day_bars) - 1:
                    anchor = day_close
                else:
                    later = edges[(bar["isin"], bar["date"], day_bars[i + 1]["minute"])]
                    anchor = statistics.median(later[min(later)])
                bar["close"] = _nearest(closing, anchor)
    return ts.as_hourly(bars) if minutes == 60 else bars


def _past_executions(client: Any, iso_day: str, only: list[str] | None) -> tuple[list[dict], list[str]]:
    """(one past session's executions, the securities left out of them).

    Reads the whole market, or the securities ``only`` one by one. Those the
    market-wide read cannot vouch for are read again by their own ISIN: the ones
    with a broken record, or all of them when the archive served more rows than
    its count, since nothing there says whose the extra one is.
    """
    broken: set[str] = set()
    if only is None:
        try:
            trades = _read_executions(client, iso_day, still_newest=False, broken=broken)
            doubtful = broken
        except SurplusRows as extra:
            trades, doubtful = extra.trades, {t["issue_code"] for t in extra.trades} | broken
        except NoSession:
            return [], []
    else:
        trades, doubtful = [], set(only)
    if not doubtful:
        return trades, []

    def read_security(isin):
        if openinfo_http.paused_until():
            raise openinfo_http.OpeninfoPaused("openinfo is paused")
        return _read_executions(client, iso_day, still_newest=False, isin=isin, halve=True)

    grouped = {isin: [t for t in trades if t["issue_code"] == isin] for isin in doubtful}
    checked, withheld = _verified_securities(grouped, iso_day, read_security)
    if openinfo_http.paused_until():
        # Refused on the way: that says nothing about the securities not reached.
        raise openinfo_http.OpeninfoPaused("openinfo paused in the middle of a session")
    trades = [t for t in trades if t["issue_code"] not in doubtful] + checked
    if only is None and not trades:
        raise ValueError("no security could be independently verified")
    return trades, [item["isin"] for item in withheld]


def fetch_session_bars(iso_day: str, *, only: list[str] | None = None,
                       session: Any = None) -> dict[str, list] | None:
    """One finished session's hourly ``bars`` and one-minute ``minutes`` (the
    intraday backfill), or None. Both are empty for a day without trades.

    ``withheld`` names the ISINs whose own trades could not be read whole, and
    no bar of theirs is given: on 09.10.2026 one BECMP execution listed twice
    cost every other issuer the day. ``only`` reads just those securities again.

    One conclusions read per security traded that day supplies the day's open
    and close for the tied edges. None when the day cannot be read completely
    — a partial day would upsert understated volumes over correct bars.
    """
    client = session or _make_session()
    day = iso_day.replace("-", "")
    try:
        trades, withheld = _past_executions(client, iso_day, only)
    except Exception:
        log.exception("OpenInfo bars: session %s unreadable", iso_day)
        return None
    # Only a security whose day opens or closes on a tie needs its conclusion
    # (a handful a day), not every security that traded.
    edges: dict[str, dict[str, set]] = defaultdict(lambda: defaultdict(set))
    for trade in trades:
        if not ts._is_block(trade):
            edges[trade["issue_code"]][ts.trade_moment(trade)[2][0]].add(trade["trade_price"])
    tied = sorted(isin for isin, stamps in edges.items()
                  if len(stamps[min(stamps)]) > 1 or len(stamps[max(stamps)]) > 1)
    anchors = {}
    for quote in fetch_quotes([(isin, "") for isin in tied], session=client, as_of=iso_day):
        if quote.get("trade_date") == day:
            anchors[(quote["isin"], day)] = (quote.get("open_price"), quote.get("close_price"))
    return {"bars": session_bars(trades, anchors), "minutes": session_bars(trades, anchors, minutes=1),
            "withheld": withheld}


# Small sessions and servers that honour this size need only one request.
_LIVE_PAGE = 10000


def _local_timestamp(value):
    stamp = datetime.fromisoformat(value)
    return stamp.astimezone(TASHKENT) if stamp.tzinfo else stamp.replace(tzinfo=TASHKENT)


def _first_price(trades: list[dict]) -> float | None:
    """The price of the first trade in the order book, or None when it is not known.

    uzse.uz numbers its trades. The archive does not, and several of its
    executions in the first millisecond at different prices have no first one.
    """
    moments = [(ts.trade_moment(trade), ts._f(trade["trade_price"])) for trade in trades if not ts._is_block(trade)]
    if not moments or any(moment is None for moment, _ in moments):
        return None
    first = min(moment[2][:2] for moment, _ in moments)
    prices = {price for moment, price in moments if moment[2][:2] == first}
    return prices.pop() if len(prices) == 1 else None


def _session_deal(isin: str, trades: list[dict], as_of: datetime,
                  source: str = "openinfo.uz") -> dict | None:
    """How many deals a security has made today, the largest and their range, or None.

    Counted as the evening statistics count them, negotiated deals left out.
    The turnover is that of these same deals: the board's own is read apart
    from them, and over an earlier count it would overstate the average.
    """
    row = ts._aggregate(isin, trades, as_of.strftime("%Y%m%d"))
    if not row["trade_count"]:
        return None
    return {"isin": isin, "as_of": as_of.isoformat(timespec="seconds"), "trade_count": row["trade_count"],
            "turnover": row["total_value"], "largest_value": row["largest_value"],
            "largest_qty": row["largest_qty"], "open_price": _first_price(trades),
            "high_price": row["high_price"], "low_price": row["low_price"], "source": source}


def _paged_live_session(client, iso_day, as_of):
    # New fills move the whole market's offset pages. Pin each board to its
    # screener snapshot and verify one ISIN at a time so other stocks can trade.
    bars, minutes, deals = [], [], []
    for isin, boards in _session_boards(client, iso_day).items():
        try:
            rows = _read_executions(client, iso_day, still_newest=False, isin=isin,
                                    recheck_single_page=False)
            cutoffs = {key: _local_timestamp(item["trade_datetime"])
                       for key, item in boards.items()}
            snapshot = []
            for row in rows:
                key = (row["market_id"], row["board_id"])
                if key not in boards:
                    if not ts._is_block(row):
                        raise ValueError("no screener totals for a traded board")
                    continue
                if _local_timestamp(row["trade_datetime"]) <= cutoffs[key]:
                    snapshot.append(row)
            if not _matches_board_turnover(snapshot, boards):
                raise ValueError("execution totals differ from the board snapshot")
            security_bars, deal = session_bars(snapshot, {}), _session_deal(isin, snapshot, as_of)
            security_minutes = session_bars(snapshot, {}, minutes=1)
            bars.extend(security_bars)
            minutes.extend(security_minutes)
            if deal:
                deals.append(deal)
        except Exception as error:
            log.warning("OpenInfo live bars %s %s withheld: %s", iso_day, isin, error)
    if not bars:
        raise ValueError("no price-eligible bars verified from the paginated live session")
    return {"bars": bars, "minutes": minutes, "deals": deals}


def fetch_live_session(*, session: Any = None) -> dict[str, list[dict]] | None:
    """Today's session so far, from complete execution snapshots: its hourly
    ``bars`` and, from the same executions, its one-minute bars (``minutes``)
    and each security's ``deals``.

    The archive receives executions within seconds of the trade (02.10:
    10:39:33 visible at 10:39:30 + 3 s), while the day's conclusions come only
    after the close — so these bars carry no official day open/close, and a
    tied first open or last close takes the lower-median of its tied prices.
    The evening run rebuilds the whole day with the conclusions over them.
    The hour still in progress is partial and is upserted again next run.
    The lists are empty when nothing has traded today; None when the read is
    not usable. A security withheld from the bars has no deals either.
    """
    client = session or _make_session()
    # Before the first request, so the time shown is never later than the read.
    as_of = datetime.now(TASHKENT)
    today = as_of.date().isoformat()
    day = today.replace("-", "")
    try:
        payload = _json_get(client, "/iuzse/trade-results/", {
            "start_date": today, "end_date": today, "page": 1, "page_size": _LIVE_PAGE})
        records = payload["results"]
        count = int(payload["count"])
        if (payload.get("has_next") is True and 0 < len(records) < count <= MAX_SESSION_RECORDS
                and payload["current_page"] == 1 and len(records) == payload["page_size"]
                and payload["total_pages"] == math.ceil(count / len(records))):
            return _paged_live_session(client, today, as_of)
        if count != len(records) or payload.get("has_next") is not False:
            raise ValueError(f"live read is not the whole session ({len(records)} of {payload['count']})")
        trades = [t for t in (_board_execution(r, day) for r in records) if t is not None]
    except Exception:
        log.exception("OpenInfo live bars: today's executions unusable; bars left as they are")
        return None
    grouped: dict[str, list] = defaultdict(list)
    for trade in trades:
        grouped[trade["issue_code"]].append(trade)
    deals = [_session_deal(isin, rows, as_of) for isin, rows in sorted(grouped.items())]
    return {"bars": session_bars(trades, {}), "minutes": session_bars(trades, {}, minutes=1),
            "deals": [deal for deal in deals if deal]}


# A year of closes is what the board needs from almost every security; ten years
# is only for one that has not traded in a year. Asking for ten up front sent the
# whole decade for all ~120 board securities on every run.
_QUOTE_LOOKBACK_DAYS = (400, 3650)


def fetch_quotes(targets: list[tuple[str, str]], *, session: Any = None,
                 as_of: str | None = None) -> list[dict]:
    """Official daily closes, ranges and history, retaining actual trading dates.

    This path makes no requests to the unavailable exchange. The endpoint is
    ISIN-filtered and supplies its issuer identity along with daily conclusions.
    ``as_of`` (YYYY-MM-DD) ends the read on that session, so a pinned older
    session is quoted as it closed, not with a later day's close.
    """
    client = session or _make_session()
    today = datetime.now(TASHKENT).date()
    end = min(date.fromisoformat(as_of), today) if as_of else today
    rows = []
    for isin, market in targets:
        try:
            for lookback in _QUOTE_LOOKBACK_DAYS:
                # openinfo's end_date is EXCLUSIVE: end_date=2026-09-28 stops at
                # 25.09. Ask one day past the session; later days are dropped below.
                payload = _json_get(client, "/iuzse/conclusions/", {
                    "isu_cd": isin, "start_date": (end - timedelta(days=lookback)).isoformat(),
                    "end_date": (end + timedelta(days=1)).isoformat(),
                })
                payload["results"] = [p for p in payload.get("results") or []
                                      if str(p.get("date") or "") <= end.isoformat()]
                if any(_number(p.get("trading_volume") or 0) > 0 for p in payload.get("results") or []):
                    break
            points = payload["results"]
            if not isinstance(points, list):
                raise ValueError("invalid archive conclusions")
            history = []
            traded = []
            for index, point in enumerate(sorted(points, key=lambda p: p["date"], reverse=True)):
                day = date.fromisoformat(point["date"])
                close = _number(point["close"])
                if day > end or close <= 0:
                    if index == 0:
                        raise ValueError("invalid archive latest quote date/close")
                    continue  # historical zero placeholders are not prices
                item = {"date": day.strftime("%Y%m%d"), "close": close,
                        "change": _number(point["change"]) if point.get("change") is not None else None,
                        "quantity": _number(point["trading_volume"]),
                        "turnover": _number(point["trading_value"])}
                history.append(item)
                if item["quantity"] > 0:
                    traded.append((item, point))
            if not traded:
                continue
            latest, point = max(traded, key=lambda pair: pair[0]["date"])
            close, change = latest["close"], latest["change"]
            previous = close - change if change is not None else None
            row = {"isin": isin, "market": market, "ticker": payload.get("ticker"),
                   "name": payload.get("name"), "trade_date": latest["date"],
                   "close_price": close, "prev_close": previous, "change_value": change,
                   "change_percent": round(change / abs(previous) * 100, 4)
                   if previous and change is not None else None,
                   "quantity": latest["quantity"], "turnover": latest["turnover"],
                   "history": sorted(history, key=lambda h: h["date"])[-21:]}
            for target, source in (("open_price", "open"), ("high_price", "high"), ("low_price", "low")):
                row[target] = _number(point[source]) if point.get(source) is not None else None
            # A daily price stands on its own conclusion, not on the execution
            # pagination. Still reject malformed prices and an inconsistent
            # daily range before making it independently publishable.
            low, high = row["low_price"], row["high_price"]
            if any(row[f] is not None and row[f] <= 0
                   for f in ("open_price", "high_price", "low_price")):
                raise ValueError("invalid archive daily price")
            if low is not None and high is not None and _price_below(high, low):
                raise ValueError("invalid archive daily range")
            for price in (close, row["open_price"]):
                if price is not None and (_price_below(price, low)
                                          or (high is not None and _price_below(high, price))):
                    raise ValueError("archive daily price outside its own range")
            rows.append(row)
        except Exception:
            log.exception("OpenInfo quote %s unavailable; keeping its stored quote", isin)
    return rows
