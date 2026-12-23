"""Production collection survives an exchange outage without publishing partial data."""
from copy import deepcopy
import gzip
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from collectors.openinfo import market_fallback as archive
from collectors.financials import trading, market, delivery, retry
import openinfo_http
import trade_stats as ts
import uzse_quotes as uq

ISIN = "UZ7001100005"
DAY = "20260925"


def execution(**over):
    return {"isin_code": ISIN, "trade_datetime": "2026-09-25T10:00:01.123000",
            "market_id": "STK", "board_id": "G1", "trade_price": 10,
            "trade_quantity": 2, "trading_value": 20, **over}


def conclusion(**over):
    return {"date": "2026-09-25", "open": 10, "close": 10, "high": 10, "low": 10,
            "change": 1, "trading_volume": 4, "trading_value": 40, **over}


@pytest.fixture
def source(monkeypatch):
    # Two genuinely separate executions with identical visible fields, over
    # two pages. Neither deduplication nor half a download may turn four shares
    # into two. Production uses the server-reported page size in the same way.
    state = {"trades": [execution(), execution()], "conclusions": [conclusion()],
             "calls": [], "mutate": lambda payload, params: payload}

    def get(client, path, params):
        state["calls"].append((path, params))
        if path.endswith("stock-screener/"):
            return {"results": [], "has_next": False}
        if path.endswith("conclusions/"):
            return {"ticker": "KFSK", "name": "Kafolat", "results": deepcopy(state["conclusions"])}
        if "start_date" not in params:
            return {"results": [state["trades"][0]]}
        page = params["page"]
        payload = {"count": 2, "total_pages": 2, "page_size": 1, "current_page": page,
                   "has_next": page < 2, "results": deepcopy(state["trades"][page - 1:page])}
        return state["mutate"](payload, params)

    monkeypatch.setattr(archive, "_json_get", get)
    return state


def test_complete_fallback_preserves_identical_executions_and_official_closes(source):
    data = archive.fetch_latest_trade_stats(session=object())
    assert data["complete"] and data["source"] == "openinfo"
    row = data["stats"][ISIN]
    assert (row["trade_count"], row["total_qty"], row["total_value"]) == (2, 4, 40)
    assert (row["open_price"], row["close_price"]) == (10, 10)
    assert data["quotes"][0]["history"][0]["quantity"] == 4
    bar, = data["intraday"]  # identical tied executions: one bar, both counted
    assert (bar["hour"], bar["open"], bar["close"], bar["quantity"]) == (10, 10, 10, 4)
    bar, = data["minutes"]       # and the minute of the same executions
    assert (bar["minute"], bar["open"], bar["close"], bar["quantity"]) == (600, 10, 10, 4)


@pytest.mark.parametrize("problem", ["short", "wrong_count", "wrong_page", "broken_page",
                                    "wrong_day", "no_board", "nan", "lagging_quote", "short_quote"])
def test_incomplete_or_inconsistent_archive_never_exposes_publishable_rows(source, problem, monkeypatch):
    def mutate(payload, params):
        if params["page"] == 2:
            if problem == "short":
                payload["results"] = []
            elif problem == "wrong_count":
                payload["count"] = 3
            elif problem == "wrong_page":
                payload["current_page"] = 1
            elif problem == "broken_page":
                raise ConnectionError("upstream unavailable")
        return payload

    source["mutate"] = mutate
    if problem == "wrong_day":
        source["trades"][1]["trade_datetime"] = "2026-09-24T10:00:00"
    elif problem == "no_board":
        source["trades"][1]["board_id"] = None
    elif problem == "nan":
        source["trades"][1]["trade_quantity"] = "NaN"
    elif problem == "lagging_quote":
        # No conclusions yet for a session still trading: nothing to publish.
        source["conclusions"][0]["date"] = "2026-09-24"
        monkeypatch.setattr(archive, "_session_finished", lambda day: False)
    elif problem == "short_quote":
        source["conclusions"][0]["trading_volume"] = 2
    result = archive.fetch_latest_trade_stats(session=object())
    assert not result["complete"]
    assert result["stats"] == {} and result["intraday"] == []


def test_a_finished_session_without_conclusions_is_published_provisionally(source):
    """openinfo posts conclusions overnight; the executions are whole at 16:02."""
    source["trades"] = [execution(trade_datetime="2026-09-25T10:00:01.100000", trade_price=10),
                        execution(trade_datetime="2026-09-25T15:59:59.500000", trade_price=12)]
    source["conclusions"] = [conclusion(date="2026-09-24", close=9, low=9, change=-1,
                                        trading_volume=3, trading_value=27)]
    data = archive.fetch_latest_trade_stats(session=object())
    assert data["complete"] and data["provisional"]
    quote, = data["quotes"]
    assert (quote["trade_date"], quote["open_price"], quote["close_price"]) == (DAY, 10, 12)
    assert (quote["prev_close"], quote["change_value"], quote["quantity"], quote["turnover"]) == (9, 3, 4, 40)
    assert [h["date"] for h in quote["history"]] == ["20260924", DAY]


@pytest.mark.parametrize("before, tied, close", [
    (4176, [3889, 3903.02, 3906.67, 3905], 3889),   # YRFS 06.10: a sell sweep ends lowest
    (11500, [11070, 11080, 11100, 11110], 11070),   # UZIR 06.10
    (107800, [107800, 108027.65], 108027.65),       # ACMT2B5 06.10: a buy sweep ends highest
])
def test_a_sweep_closes_at_the_level_furthest_from_the_trade_before(source, before, tied, close):
    stamp = "2026-09-25T15:05:39.964000"
    source["trades"] = [execution(trade_datetime="2026-09-25T14:39:51.532000", trade_price=before)] + [
        execution(trade_datetime=stamp, trade_price=p) for p in tied]
    source["conclusions"] = [conclusion(date="2026-09-24")]
    source["mutate"] = lambda payload, params: dict(
        payload, count=len(source["trades"]), total_pages=1, page_size=1000, has_next=False,
        results=deepcopy(source["trades"]))
    quote, = archive.fetch_latest_trade_stats(session=object())["quotes"]
    assert quote["close_price"] == close


def test_a_sweep_opens_at_the_level_nearest_the_previous_close(source):
    stamp = "2026-09-25T10:00:18.808000"
    source["trades"] = [execution(trade_datetime=stamp, trade_price=102500),
                        execution(trade_datetime=stamp, trade_price=104505)]
    source["conclusions"] = [conclusion(date="2026-09-24", close=106999, high=106999)]
    quote, = archive.fetch_latest_trade_stats(session=object())["quotes"]
    assert quote["open_price"] == 104505


def test_conclusions_for_some_securities_only_are_still_refused(monkeypatch):
    other = "UZ7002200006"
    trades = [execution(), execution(isin_code=other)]

    def get(client, path, params):
        if path.endswith("conclusions/"):
            day = "2026-09-25" if params["isu_cd"] == ISIN else "2026-09-24"
            return {"results": [conclusion(date=day, trading_volume=2, trading_value=20)]}
        if "start_date" not in params:
            return {"results": [trades[0]]}
        return {"count": 2, "total_pages": 1, "page_size": 1000, "current_page": 1,
                "has_next": False, "results": deepcopy(trades)}

    monkeypatch.setattr(archive, "_json_get", get)
    assert not archive.fetch_latest_trade_stats(session=object())["complete"]


def test_repo_deals_are_skipped_not_taken_for_a_corrupt_session(source):
    """Two REPO deals (market RPO) on 28.09 made the fallback refuse the whole
    session, so the board kept 25.09 and every change read 0 %."""
    source["trades"].append(execution(market_id="RPO", board_id="R1",
                                      isin_code="IQMK3B5XX030"))

    def mutate(payload, params):
        payload.update(count=3, total_pages=3)
        payload["has_next"] = params["page"] < 3
        return payload

    source["mutate"] = mutate
    data = archive.fetch_latest_trade_stats(session=object())
    assert data["complete"]
    assert set(data["stats"]) == {ISIN}
    assert data["stats"][ISIN]["total_qty"] == 4


def test_execution_with_no_market_is_still_refused(source):
    source["trades"][1]["market_id"] = None
    assert not archive.fetch_latest_trade_stats(session=object())["complete"]


def test_archive_cannot_roll_back_a_newer_partial_exchange_session(source):
    assert not archive.fetch_latest_trade_stats(min_day="20260926", session=object())["complete"]


def test_archive_page_budget_is_enforced(source):
    assert not archive.fetch_latest_trade_stats(max_pages=1, session=object())["complete"]


@pytest.mark.parametrize("page_size", [100, 1000])
@pytest.mark.parametrize("broken_last_page", [False, True])
def test_nov4_session_uses_actual_page_size_without_publishing_a_short_read(
        monkeypatch, page_size, broken_last_page):
    # Real 04.11 response: 14,742 executions, 148 pages of 100, even though
    # page_size=1000 was requested. Repeat its BRBNP sample to isolate paging;
    # these are synthetic totals, not a recorded full BRBNP trading session.
    count = 14742
    pages = (count + page_size - 1) // page_size
    sample = execution(isin_code="UZ701879K017", ticker="BRBNP",
                       trade_datetime="2026-11-04T16:02:00.356000",
                       trade_price=820, trade_quantity=10, trading_value=8200)
    requested_pages = []

    def get(client, path, params):
        if path.endswith("conclusions/"):
            return {"ticker": "BRBNP", "results": [conclusion(
                date="2026-11-04", open=820, close=820, high=820, low=820,
                trading_volume=count * 10, trading_value=count * 8200)]}
        if "start_date" not in params:
            return {"results": [sample]}
        assert params["start_date"] == params["end_date"] == "2026-11-04"
        page = params["page"]
        requested_pages.append(page)
        size = min(page_size, count - (page - 1) * page_size)
        if broken_last_page and page == pages:
            size -= 1
        return {"count": count, "total_pages": pages, "page_size": page_size,
                "current_page": page, "has_next": page < pages,
                "results": [dict(sample) for _ in range(size)]}

    monkeypatch.setattr(archive, "_json_get", get)
    result = archive.fetch_latest_trade_stats(session=object(), session_day="2026-11-04")
    if broken_last_page:
        assert requested_pages == list(range(1, pages + 1))
        assert not result["complete"] and result["stats"] == {} and result["intraday"] == []
    else:
        assert result["complete"] and result["trade_date"] == "20261104"
        row = result["stats"][sample["isin_code"]]
        assert (row["trade_count"], row["total_qty"], row["total_value"]) == (
            count, count * 10, count * 8200)
        assert requested_pages == [*range(1, pages + 1), 1]  # final stability check


@pytest.mark.parametrize("count,page_size,message", [
    (100001, 1000, "record budget"),  # large pages must not evade the memory bound
    (1001, 1, "page budget"),  # tiny pages must not cause an unbounded crawl
])
def test_archive_rejects_excessive_work_before_walking_pages(source, count, page_size, message, caplog):
    source["mutate"] = lambda payload, params: dict(
        payload, count=count, page_size=page_size,
        total_pages=(count + page_size - 1) // page_size)
    result = archive.fetch_latest_trade_stats(session=object())
    assert not result["complete"] and result["stats"] == {}
    assert len(source["calls"]) == 2  # latest day + first page only
    assert message in caplog.text


@pytest.mark.parametrize("problem", [None, "short", "wrong_security", "disagree", "changed", "one_disagrees"])
def test_nov4_boundary_duplicates_require_complete_filtered_reads_matching_conclusions(monkeypatch, problem):
    evidence = json.loads(gzip.decompress(Path(
        "tests/fixtures/openinfo/market_20261104_pagination.json.gz").read_bytes()))
    filtered_calls = []

    def get(client, path, params):
        isin = params.get("isu_cd")
        if path.endswith("conclusions/"):
            return deepcopy(evidence["conclusions"][isin])
        if "start_date" not in params:
            return {"results": [evidence["raw"][0]]}
        if isin:
            filtered_calls.append((isin, params["page"]))
            payload = deepcopy(evidence["filtered"][isin][params["page"] - 1])
            if problem == "short":
                payload["results"].pop()
            elif problem == "wrong_security":
                payload["results"][0]["isin_code"] = "UZ0000000000"
            elif problem == "disagree" or (problem == "one_disagrees" and isin == "UZ7001100005"):
                payload["results"][0]["trade_quantity"] += 100
            elif problem == "changed" and filtered_calls.count((isin, 1)) > 1:
                payload["count"] += 1
            return payload
        return {"count": len(evidence["raw"]), "total_pages": 1, "page_size": 1000,
                "current_page": 1, "has_next": False, "results": deepcopy(evidence["raw"])}

    monkeypatch.setattr(archive, "_json_get", get)
    result = archive.fetch_latest_trade_stats(session=object(), session_day="2026-11-04")
    if problem == "one_disagrees":
        assert result["partial"] and not result["complete"]
        assert set(result["stats"]) == {"UZ701879K017"}
        assert result["validation"] == {"trade_date": "20261104", "partial": True,
            "withheld": [{"isin": "UZ7001100005", "ticker": "KFSK"}]}
        # Official daily quotes are independent of the disputed executions.
        assert {q["isin"] for q in result["quotes"]} == {"UZ7001100005", "UZ701879K017"}
        assert {b["isin"] for b in result["intraday"]} == {"UZ701879K017"}
    elif problem:
        assert not result["complete"] and result["stats"] == {} and result["intraday"] == []
    else:
        assert result["complete"]
        for isin, qty, value, count in [("UZ701879K017", 1737, 1419407.46, 105),
                                        ("UZ7001100005", 6755, 595294.78, 82)]:
            row = result["stats"][isin]
            assert (row["total_qty"], row["total_value"], row["trade_count"]) == (qty, value, count)
            assert sum(b["quantity"] for b in result["intraday"] if b["isin"] == isin) == qty
            assert (isin, 1) in filtered_calls


def test_growing_archive_session_is_refused(source):
    first_reads = []

    def mutate(payload, params):
        if params["page"] == 1:
            first_reads.append(1)
            if len(first_reads) > 1:
                payload["count"] = 3
        return payload

    source["mutate"] = mutate
    assert not archive.fetch_latest_trade_stats(session=object())["complete"]


def test_negotiated_trade_does_not_change_auction_totals(source):
    source["trades"][1].update(board_id="T1", trade_price=5, trade_quantity=200, trading_value=1000)
    source["conclusions"][0].update(trading_volume=2, trading_value=20)
    row = archive.fetch_latest_trade_stats(session=object())["stats"][ISIN]
    assert (row["total_qty"], row["total_value"], row["block_qty"]) == (2, 20, 200)


def test_historical_zero_placeholder_does_not_hide_latest_valid_quote(source):
    source["conclusions"].append(conclusion(date="2026-04-21", close=0))
    quote = archive.fetch_quotes([(ISIN, "STK")], session=object())[0]
    assert quote["close_price"] == 10 and len(quote["history"]) == 1


def test_quiet_security_keeps_its_actual_trading_date(source):
    source["conclusions"] = [conclusion(trading_volume=0, trading_value=0),
                             conclusion(date="2026-09-24", close=9, low=9, change=2)]
    quote = archive.fetch_quotes([(ISIN, "STK")], session=object())[0]
    assert quote["trade_date"] == "20260924" and quote["prev_close"] == 7


@pytest.mark.parametrize("stamp,expected", [
    ("2026-09-25T10:15:00.100000", (DAY, 10)),
    ("2026-09-25T05:15:00+00:00", (DAY, 10)),
    ("2026-09-24T10:15:00", None), ("not-a-time", None),
])
def test_archive_timestamp_uses_exchange_local_day(stamp, expected):
    moment = ts.trade_moment({"trade_datetime": stamp, "trade_date": DAY})
    assert (moment[:2] if moment else None) == expected


@pytest.mark.parametrize("available", [True, False])
def test_scheduled_collector_publishes_only_a_complete_fallback(monkeypatch, source, available):
    data = archive.fetch_latest_trade_stats(session=object())
    monkeypatch.setattr(ts, "fetch_trade_stats", lambda: {"complete": False, "reachable": False})
    monkeypatch.setattr(archive, "fetch_latest_trade_stats", lambda **kw: data if available else {})
    monkeypatch.setattr(retry, "RETRY_WAIT_SECONDS", 0)
    monkeypatch.setattr(market, "board_securities", lambda: [{"isin": ISIN, "_market": "STK"}])
    monkeypatch.setattr(market, "audit_board", lambda: 0)
    monkeypatch.setattr(market, "SKIP_QUOTES", False)
    def forbidden(*args, **kwargs):
        raise AssertionError("fallback must not crawl the unavailable exchange quote pages")
    monkeypatch.setattr(uq, "fetch_session_quotes", forbidden)
    monkeypatch.setattr(delivery, "_stamp_step", lambda *args: None)
    pushed = []
    monkeypatch.setattr(delivery, "_post", lambda path, body: pushed.append((path, body)) or 0)
    assert trading.push_trade_stats() == (0 if available else 1)
    if available:
        assert [p for p, _ in pushed] == ["/api/admin/trade-stats", "/api/admin/quotes",
                                          "/api/admin/quotes", "/api/admin/quotes", "/api/admin/facts"]
        assert pushed[1][1]["intraday"][0]["quantity"] == 4  # the hourly bars
        assert pushed[2][1]["rows"][0]["close_price"] == 10
        assert pushed[2][1]["history"][0]["trade_date"] == DAY
        [minute] = pushed[3][1]["minute_bars"]
        assert (minute["minute"], minute["quantity"], minute["source"]) == (600, 4, "openinfo.uz")
    else:
        assert pushed == []


def test_failure_to_obtain_current_archive_quote_is_not_reported_as_success(monkeypatch):
    monkeypatch.setattr(market, "board_securities", list)
    monkeypatch.setattr(archive, "fetch_quotes", lambda targets, **kw: [])
    monkeypatch.setattr(delivery, "_post", lambda *args: pytest.fail("must not publish stale quotes"))
    assert market.push_quotes({ISIN: {"trade_date": DAY, "trade_count": 1}}, source="openinfo") == 1


@pytest.mark.parametrize("payload", [{"error": "unavailable"}, {"results": {"error": "unavailable"}}])
def test_exchange_error_payload_is_not_an_empty_successful_session(monkeypatch, payload):
    monkeypatch.setattr(ts.time, "sleep", lambda seconds: None)
    session = SimpleNamespace(get=lambda *a, **kw: SimpleNamespace(json=lambda: payload))
    result = ts.fetch_trade_stats(session=session)
    assert not result["reachable"] and not result["complete"]


def test_archive_daily_range_must_agree_with_the_executions(source):
    source["conclusions"][0]["high"] = 50
    assert not archive.fetch_latest_trade_stats(session=object())["complete"]


def test_a_pinned_older_session_is_read_even_after_a_newer_one_started(source):
    """28.09 for a test while 29.09 was still being written: the pin reads the
    finished session and quotes it as of its own day."""
    data = archive.fetch_latest_trade_stats(session=object(), session_day="2026-09-25")
    assert data["complete"] and data["trade_date"] == DAY
    trade_calls = [p for path, p in source["calls"] if "start_date" in p and not path.endswith("conclusions/")]
    assert trade_calls and all(p["start_date"] == "2026-09-25" for p in trade_calls)
    conclusion_calls = [p for path, p in source["calls"] if path.endswith("conclusions/")]
    assert conclusion_calls and all(p["end_date"] == "2026-09-26" for p in conclusion_calls)  # exclusive


def test_a_pinned_session_newer_than_the_archive_is_refused(source):
    assert not archive.fetch_latest_trade_stats(session=object(), session_day="2026-09-26")["complete"]


def test_quotes_ask_a_year_first_and_a_decade_only_for_a_quiet_security(source):
    archive.fetch_quotes([(ISIN, "STK")], session=object(), as_of="2026-09-25")
    spans = [p["start_date"] for path, p in source["calls"] if path.endswith("conclusions/")]
    assert spans == ["2025-08-21"]           # 400 days: it traded, no decade asked

    source["calls"].clear()
    source["conclusions"] = [conclusion(trading_volume=0)]
    archive.fetch_quotes([(ISIN, "STK")], session=object(), as_of="2026-09-25")
    spans = [p["start_date"] for path, p in source["calls"] if path.endswith("conclusions/")]
    assert spans == ["2025-08-21", "2016-09-27"]


def ex(stamp, price, isin=ISIN):
    return {**execution(trade_datetime=f"2026-09-25T{stamp}", trade_price=price,
                        trading_value=2 * price),
            "issue_code": isin, "trade_date": DAY}


def test_hourly_bars_resolve_tied_edges_to_real_neighbouring_prices():
    trades = [
        # 10h opens on a tie (12 / 9): the official day open (12) decides.
        ex("10:00:01.000000", 12), ex("10:00:01.000000", 9),
        # ...and closes on a tie (11 / 14): nearest 11h's first executions (14).
        ex("10:59:00.000000", 11), ex("10:59:00.000000", 14),
        # 11h opens on a tie (15 / 13.5): nearest 10h's close, 14 -> 13.5.
        ex("11:00:05.000000", 15), ex("11:00:05.000000", 13.5),
        # The last hour closes on a tie: the official day close (16) decides.
        ex("11:30:00.000000", 16), ex("11:30:00.000000", 17),
    ]
    ten, eleven = archive.session_bars(trades, {(ISIN, DAY): (12, 16)})
    assert (ten["open"], ten["close"], ten["high"], ten["low"]) == (12, 14, 14, 9)
    assert (eleven["open"], eleven["close"]) == (13.5, 16)
    assert ten["quantity"] == 8 and eleven["turnover"] == 2 * (15 + 13.5 + 16 + 17)
    # The minutes settle their ties the same way, against the minute beside them.
    minutes = archive.session_bars(trades, {(ISIN, DAY): (12, 16)}, minutes=1)
    assert [(b["minute"], b["open"], b["close"]) for b in minutes] == [
        (600, 12, 12), (659, 11, 14), (660, 13.5, 15), (690, 16, 16)]
    assert sum(b["quantity"] for b in minutes) == ten["quantity"] + eleven["quantity"]


def test_session_bars_backfill_reads_conclusions_only_for_tied_day_edges(source):
    other = "UZ7011340005"
    source["trades"] = [execution(trade_price=10), execution(trade_price=11),
                        execution(isin_code=other, trade_datetime="2026-09-25T10:00:02.000000")]
    source["mutate"] = lambda payload, params: {
        **payload, "count": 3, "total_pages": 3, "has_next": params["page"] < 3}
    source["conclusions"] = [conclusion(open=11, close=10, high=11, low=10)]
    read = archive.fetch_session_bars("2026-09-25", session=object())
    bars = read["bars"]
    assert [(b["isin"], b["minute"], b["quantity"]) for b in read["minutes"]] == [(ISIN, 600, 4), (other, 600, 2)]
    asked = [p["isu_cd"] for path, p in source["calls"] if path.endswith("conclusions/")]
    assert asked == [ISIN]  # the other security's day has no tie to resolve
    assert {b["isin"]: b["open"] for b in bars}[ISIN] == 11


def test_session_bars_backfill_takes_a_day_without_trades_as_empty(source):
    source["mutate"] = lambda payload, params: {**payload, "count": 0, "total_pages": 0,
                                                "has_next": False, "results": []}
    assert archive.fetch_session_bars("2026-09-27", session=object()) == {"bars": [], "minutes": [], "withheld": []}


# ── One security's bad record must not cost the others their day ──────────────
BECMP, SHARE, BOND = "UZ701204K014", "UZ7011340005", "UZ6058118AE8"


@pytest.fixture
def past_session(monkeypatch):
    """09.10.2026 in small: three securities, each also served by its own ISIN."""
    rows = {BECMP: [execution(isin_code=BECMP, ticker="BECMP"), execution(isin_code=BECMP, ticker="BECMP")],
            SHARE: [execution(isin_code=SHARE), execution(isin_code=SHARE)],     # two genuine identical fills
            BOND: [execution(isin_code=BOND, market_id="BND")]}
    state = {"rows": rows, "own": {}, "count": None, "calls": [], "paused": False, "pause_at": None,
             "mutate": lambda payload, params: payload}

    def get(client, path, params):
        state["calls"].append(params.get("isu_cd"))
        if path.endswith("conclusions/"):
            return {"results": []}
        isin = params.get("isu_cd")
        if isin and isin == state["pause_at"]:
            state["paused"] = True
        if state["paused"]:
            raise ConnectionError("paused")
        if isin:
            own = state["own"].get(isin, (len(rows[isin]), rows[isin]))
            count, found = own
        else:
            found = [row for listed in rows.values() for row in listed]
            count = state["count"] or len(found)
        return state["mutate"]({"count": count, "total_pages": 1, "page_size": 1000, "current_page": 1,
                                "has_next": False, "results": deepcopy(found)}, params)

    monkeypatch.setattr(archive, "_json_get", get)
    monkeypatch.setattr(openinfo_http, "paused_until", lambda: 9e9 if state["paused"] else 0.0)
    state["read"] = lambda **kw: archive.fetch_session_bars("2026-09-25", session=object(), **kw)
    return state


def quantities(read, key="minutes"):
    return {b["isin"]: b["quantity"] for b in read[key]}


@pytest.mark.parametrize("own_is_whole", [True, False])
def test_a_repeated_row_costs_only_its_own_security(past_session, own_is_whole):
    """09.10.2026: BECMP's execution was listed once more than the count, and a
    past day with such a row gave no minutes to any issuer."""
    good = past_session["rows"][BECMP][:]
    past_session["rows"][BECMP].append(execution(isin_code=BECMP, ticker="BECMP"))
    past_session["count"] = 5
    past_session["own"][BECMP] = (2, good if own_is_whole else past_session["rows"][BECMP])
    read = past_session["read"]()
    whole = {SHARE: 4, BOND: 2, **({BECMP: 4} if own_is_whole else {})}
    assert quantities(read) == quantities(read, "bars") == whole
    assert read["withheld"] == ([] if own_is_whole else [BECMP])


@pytest.mark.parametrize("broken", [{"trade_price": 0}, {"trade_quantity": "NaN"}, {"trading_value": None},
                                    {"board_id": None}, {"market_id": None}])
def test_a_broken_record_costs_only_its_own_security(past_session, broken):
    past_session["rows"][BECMP][1].update(broken)
    read = past_session["read"]()
    # Never the half of its day that could be read.
    assert quantities(read) == {SHARE: 4, BOND: 2} and read["withheld"] == [BECMP]
    assert set(past_session["calls"]) == {None, BECMP}             # the others are not read twice
    past_session["own"][BECMP] = (2, [execution(isin_code=BECMP)] * 2)   # its own list is in order
    read = past_session["read"]()
    assert quantities(read) == {SHARE: 4, BOND: 2, BECMP: 4} and read["withheld"] == []


def test_a_repeated_row_and_a_broken_record_on_one_day(past_session):
    past_session["rows"][BECMP] = [execution(isin_code=BECMP, trade_price=0)]
    past_session["rows"][SHARE].append(execution(isin_code=SHARE))
    past_session["count"] = 4
    past_session["own"][SHARE] = (2, past_session["rows"][SHARE][:2])
    read = past_session["read"]()
    assert quantities(read) == {SHARE: 4, BOND: 2} and read["withheld"] == [BECMP]


@pytest.mark.parametrize("problem", ["short", "changed_count", "changed_page", "other_day", "nameless"])
def test_a_day_that_was_not_read_whole_is_still_refused(past_session, problem):
    """A bad record belongs to one security; a bad read could have lost any."""
    past_session["rows"][BECMP][1]["trade_price"] = 0
    reads = []

    def mutate(payload, params):
        reads.append(1)
        if problem == "short":
            payload["results"].pop()
        elif problem == "changed_count" and len(reads) == 2:
            payload["count"] += 1
        elif problem == "changed_page" and len(reads) == 2:
            payload["results"][0]["trade_quantity"] = 7
        elif problem == "other_day":                                  # the date filter was not honoured
            payload["results"][-1]["trade_datetime"] = "2026-09-24T10:00:00"
        elif problem == "nameless":                                   # nobody to withhold
            payload["results"][1]["isin_code"] = ""
        return payload

    past_session["mutate"] = mutate
    assert past_session["read"]() is None


def test_withheld_securities_are_read_again_alone(past_session):
    past_session["own"][BECMP] = (2, past_session["rows"][BECMP] + [execution(isin_code=BECMP, ticker="BECMP")])   # one too many still
    read = past_session["read"](only=[BECMP, SHARE])
    assert quantities(read) == {SHARE: 4} and read["withheld"] == [BECMP]
    assert set(past_session["calls"]) == {BECMP, SHARE}


def test_a_list_served_whole_twice_is_read_once(past_session):
    """BECMP, 03.11.2026: the archive counted 4 trades and listed each of them twice, as on
    every other day it traded, and its chart had one session of minutes out of 22."""
    prices = ("37158.92", 1), ("37158.92", 2), ("46000", 1), ("46000", 1)      # two genuine identical fills
    trades = [execution(isin_code=BECMP, ticker="BECMP", trade_price=price, trade_quantity=quantity,
                        trading_value=float(price) * quantity) for price, quantity in prices]
    past_session["rows"][BECMP] = trades
    past_session["count"] = 7
    past_session["own"][BECMP] = (4, [row for row in trades for _ in range(2)])
    read = past_session["read"](only=[BECMP])
    assert quantities(read) == {BECMP: 5} and read["withheld"] == []
    assert sum(b["turnover"] for b in read["minutes"]) == pytest.approx(203476.76)


@pytest.mark.parametrize("listed", [(0, 0, 0, 1), (0, 0, 1), (0, 0, 0, 0, 1, 1, 1, 1)])
def test_repeats_that_do_not_match_the_count_are_not_guessed_at(past_session, listed):
    """Double the count but not each trade twice; one row too many; eight rows for a count of three."""
    kinds = [execution(isin_code=BECMP, trade_quantity=1), execution(isin_code=BECMP, trade_quantity=3)]
    past_session["own"][BECMP] = (3 if len(listed) == 8 else 2, [kinds[i] for i in listed])
    read = past_session["read"](only=[BECMP])
    assert quantities(read) == {} and read["withheld"] == [BECMP]


def test_a_pause_in_the_middle_withholds_nobody(past_session):
    past_session["rows"][BECMP][1]["trade_price"] = 0
    past_session["pause_at"] = BECMP
    assert past_session["read"]() is None
    past_session["paused"], past_session["calls"][:] = False, []
    assert past_session["read"](only=[BECMP, "UZ7999999999"]) is None
    assert past_session["calls"] == [BECMP]                           # and nothing more is asked for


def test_a_day_nobody_could_be_verified_on_is_not_in(past_session):
    """The site went down between the day and its securities: ask for the day again."""
    past_session["rows"][BECMP].append(execution(isin_code=BECMP))
    past_session["count"] = 5

    def mutate(payload, params):
        if params.get("isu_cd"):
            raise ConnectionError("upstream unavailable")
        return payload

    past_session["mutate"] = mutate
    assert past_session["read"]() is None


def test_the_published_day_still_refuses_a_broken_record(past_session):
    """The evening's statistics keep their own, stricter rule."""
    past_session["rows"][BECMP][1]["trade_price"] = 0
    assert not archive.fetch_latest_trade_stats(session=object())["complete"]


def live(monkeypatch, payload):
    calls = []
    monkeypatch.setattr(archive, "_json_get", lambda client, path, params: calls.append(params) or deepcopy(payload))
    return calls


def test_live_bars_read_the_session_so_far_in_one_request(monkeypatch):
    today = archive.datetime.now(archive.TASHKENT).date().isoformat()
    trades = [execution(trade_datetime=f"{today}T10:00:01.000000", trade_price=12),
              execution(trade_datetime=f"{today}T10:00:01.000000", trade_price=9),
              execution(trade_datetime=f"{today}T11:15:00.000000", trade_price=10),
              execution(trade_datetime=f"{today}T11:20:00.000000", market_id="RPO"),
              # A negotiated deal and a placement stand in no session figure.
              execution(trade_datetime=f"{today}T11:25:00.000000", board_id="T1", trade_price=1, trading_value=9e9),
              execution(isin_code="UZ7000000NC1", trade_datetime=f"{today}T11:26:00.000000", board_id="NC")]
    trades[2].update(trade_quantity=3, trading_value=30)
    calls = live(monkeypatch, {"count": 6, "has_next": False, "results": trades})
    before = archive.datetime.now(archive.TASHKENT)
    read = archive.fetch_live_session(session=object())
    ten, eleven = read["bars"]
    assert len(calls) == 1 and calls[0]["page_size"] == archive._LIVE_PAGE
    assert (ten["hour"], ten["open"], ten["low"], ten["quantity"]) == (10, 9, 9, 4)  # no conclusion yet
    assert (eleven["hour"], eleven["close"], eleven["quantity"]) == (11, 10, 3)      # REPO left out
    assert [(b["minute"], b["quantity"]) for b in read["minutes"]] == [(600, 4), (675, 3)]
    # The same executions say how many deals there were and which was the largest;
    # a security with no auction trade has neither.
    [deal] = read["deals"]
    as_of = archive.datetime.fromisoformat(deal.pop("as_of"))
    assert before.replace(microsecond=0) <= as_of <= archive.datetime.now(archive.TASHKENT)
    # Two prices share the first moment and the archive does not say which came
    # first, so the open is left unsaid. The negotiated deals set no high or low.
    assert deal == {"isin": ISIN, "trade_count": 3, "turnover": 70, "largest_value": 30, "largest_qty": 3,
                    "open_price": None, "high_price": 12, "low_price": 9, "source": "openinfo.uz"}


@pytest.mark.parametrize("payload, expected", [
    ({"count": 0, "has_next": False, "results": []}, {"bars": [], "minutes": [], "deals": []}),
    ({"count": 3, "has_next": False, "results": [execution()]}, None),   # short read
    ({"count": 1, "has_next": True, "results": [execution()]}, None),    # not one page
])
def test_live_bars_never_push_a_partial_read(monkeypatch, payload, expected):
    live(monkeypatch, payload)
    assert archive.fetch_live_session(session=object()) == expected


def test_live_bars_step_pushes_the_bars_and_the_deals_behind_them(monkeypatch):
    bar = {"isin": ISIN, "date": DAY, "hour": 10, "open": 1, "high": 1, "low": 1,
           "close": 1, "quantity": 1, "turnover": 1}
    deal = {"isin": ISIN, "as_of": "2026-09-25T11:05:00+05:00", "trade_count": 1,
            "turnover": 1, "largest_value": 1, "largest_qty": 1}
    minute = {**bar, "minute": 600}
    monkeypatch.setattr(archive, "fetch_live_session", lambda: {"bars": [bar], "minutes": [minute], "deals": [deal]})
    pushed = []
    monkeypatch.setattr(delivery, "_post", lambda path, body: pushed.append((path, body)) or 0)
    assert trading.push_live_bars() == 0
    # The bars, their minutes, and never /api/admin/trade-stats: day statistics would make a
    # session still trading look closed to the home page and the evening run.
    assert pushed == [("/api/admin/quotes", {"rows": [], "history": [], "intraday": [bar],
                                             "session_deals": [deal]}),
                      ("/api/admin/quotes", {"minute_bars": [{**minute, "source": "openinfo.uz"}]})]
    monkeypatch.setattr(archive, "fetch_live_session", lambda: None)
    assert trading.push_live_bars() == 1


@pytest.mark.parametrize("change", [None, "page_shift", "wrong_turnover", "newer_fill", "other_board"])
def test_nov26_live_bars_with_a_100_row_archive_cap(monkeypatch, change):
    # Actual first market page (100 of 8,579), screener totals and all filtered
    # execution pages for UZTL (293 fills) and UTGA (3 fills) on 26 November.
    sample = json.loads(gzip.decompress(Path(
        "tests/fixtures/openinfo/live_bars_20261126.json.gz").read_bytes()))
    issues = {item["board"]["isin_code"]: item for item in sample["issues"]}
    uztl = "UZ7047110000"
    if change == "wrong_turnover":
        issues[uztl]["pages"][1]["results"][0]["trading_value"] += 1
    if change == "newer_fill":
        # Trading continued after the screener snapshot. The newer trade
        # belongs to the next snapshot and must not inflate the published bar.
        pages = issues[uztl]["pages"]
        rows = [record for page in pages for record in page["results"]]
        rows.insert(0, dict(rows[0], trade_datetime="2026-11-26T16:03:00"))
        issues[uztl]["board"]["trade_datetime"] = "2026-11-26T11:02:00.519000Z"
        for index, page in enumerate(pages):
            page.update(count=len(rows), results=rows[100 * index:100 * (index + 1)])
    if change == "other_board":
        page = issues[uztl]["pages"][-1]
        page["results"].append(dict(page["results"][-1], board_id="G2"))
        for page in issues[uztl]["pages"]:
            page["count"] += 1

    class SessionClock(archive.datetime):
        @classmethod
        def now(cls, tz):
            return cls(2026, 11, 26, 16, 5, tzinfo=tz)

    def get(client, path, params):
        if path.endswith("stock-screener/"):
            return {"results": [i["board"] for i in issues.values()
                                if i["board"]["market_id"] == params["mkt_id"]], "has_next": False}
        assert path.endswith("trade-results/")
        assert params["start_date"] == params["end_date"] == "2026-11-26"
        if "isu_cd" not in params:
            assert params["page"] == 1
            return sample["head"]
        filtered_calls.append((params["isu_cd"], params["page"]))
        page = deepcopy(issues[params["isu_cd"]]["pages"][params["page"] - 1])
        if change == "page_shift" and params["isu_cd"] == uztl and params["page"] == 2:
            page["count"] += 1
        return page

    filtered_calls = []
    monkeypatch.setattr(archive, "datetime", SessionClock)
    monkeypatch.setattr(archive, "_json_get", get)
    read = archive.fetch_live_session(session=object())
    assert read is not None
    bars, deals = read["bars"], {d["isin"]: d for d in read["deals"]}
    as_of = "2026-11-26T16:05:00+05:00"  # when the read began, never later than its trades
    assert deals["UZ7043380003"] == {"isin": "UZ7043380003", "as_of": as_of, "trade_count": 3,
                                     "turnover": 2240000, "largest_value": 750000, "largest_qty": 1,
                                     "open_price": 750000, "high_price": 750000, "low_price": 740000,
                                     "source": "openinfo.uz"}
    assert filtered_calls.count(("UZ7043380003", 1)) == 1  # whole ISIN snapshot in one response
    assert [(b["hour"], b["quantity"]) for b in bars if b["isin"] == "UZ7043380003"] == [
        (10, 2), (16, 1)]
    uztl_bars = [b for b in bars if b["isin"] == uztl]
    if change in ("page_shift", "wrong_turnover", "other_board"):
        assert not uztl_bars and uztl not in deals
    else:
        # `newer_fill`: the trade after the snapshot is in neither.
        assert deals[uztl] == {"isin": uztl, "as_of": as_of, "trade_count": 293, "turnover": 230357437.21,
                               "largest_value": 15260000, "largest_qty": 700,
                               "open_price": 21000, "high_price": 21900, "low_price": 21000,
                               "source": "openinfo.uz"}
        assert [(b["hour"], b["quantity"]) for b in uztl_bars] == [
            (10, 2184), (11, 2354), (12, 1047), (13, 90), (14, 435), (15, 462), (16, 4031)]
        assert uztl_bars[-1]["close"] == 21900
        assert sum(b["turnover"] for b in uztl_bars) == pytest.approx(230357437.21, abs=.005, rel=0)
        minutes = [b for b in read["minutes"] if b["isin"] == uztl]
        assert sum(b["quantity"] for b in minutes) == sum(b["quantity"] for b in uztl_bars) and len(minutes) > 7


def coverage(monkeypatch, stats_day, quotes_day=None, official=None):
    import requests
    steps = {"trade_stats": {"last_day": stats_day},
             "quotes": {"last_day": stats_day if quotes_day is None else quotes_day}}
    if official:
        steps["official_quotes"] = {"last_day": official}
    answer = SimpleNamespace(json=lambda: {"collector": {"steps": steps}})
    monkeypatch.setattr(requests, "get", lambda url, **kw: answer)


@pytest.mark.parametrize("published, quotes_day, official, newest, posted, finished, outcome", [
    ("20260930", None, None, "20260930", True, True, "published"),        # nothing new
    ("20260930", None, None, "20261002", False, False, "not yet"),        # still trading
    ("20260930", None, None, "20261002", False, True, "go"),              # closed: provisional
    ("20261002", None, "20260930", "20261002", False, True, "published"), # provisional, no conclusions yet
    ("20261002", None, "20260930", "20261002", True, True, "go"),         # conclusions came: official
    ("20260930", None, None, "20261002", True, True, "go"),               # a new, complete session
    ("20260930", "20260929", None, "20260930", True, True, "go"),         # quotes never landed for it
    ("", None, None, "20260930", True, True, "go"),                       # no stamp at all
])
def test_a_run_with_nothing_to_publish_stops_after_one_or_two_requests(
        monkeypatch, capsys, published, quotes_day, official, newest, posted, finished, outcome):
    coverage(monkeypatch, published, quotes_day, official)
    monkeypatch.setattr(archive, "_session_finished", lambda day: finished)
    monkeypatch.setattr(trading.uzse_access, "enabled", lambda: False)
    monkeypatch.setattr(trading, "SESSION_DATE", None)
    monkeypatch.setattr(archive, "latest_session", lambda **kw: newest)
    monkeypatch.setattr(archive, "conclusions_posted", lambda day, **kw: posted)
    walked = []
    monkeypatch.setattr(archive, "fetch_latest_trade_stats", lambda **kw: walked.append(1) or {"reachable": False})
    monkeypatch.setattr(market, "audit_board", lambda: 0)
    status = trading.push_trade_stats()
    assert bool(walked) is (outcome == "go")
    assert status == (0 if outcome == "published" else 1)
    from collection_ops.model import parse_receipts
    receipts = parse_receipts(capsys.readouterr().out.splitlines())
    if outcome == "published":
        assert receipts[-1]["unchanged"] is True
        assert newest in receipts[-1]["reason"]
    elif outcome == "not yet":
        assert receipts[-1]["ok"] is False
        assert "still trading" in receipts[-1]["reason"]


def test_unknown_prod_state_or_a_pinned_session_always_runs_in_full(monkeypatch):
    import requests
    monkeypatch.setattr(requests, "get", lambda url, **kw: (_ for _ in ()).throw(requests.ConnectionError()))
    monkeypatch.setattr(trading.uzse_access, "enabled", lambda: False)
    monkeypatch.setattr(archive, "latest_session", lambda **kw: "20260930")
    monkeypatch.setattr(archive, "conclusions_posted", lambda day, **kw: True)
    assert trading._session_to_publish() == "go"
    coverage(monkeypatch, "20260930")
    monkeypatch.setattr(trading, "SESSION_DATE", "2026-09-30")
    walked = []
    monkeypatch.setattr(archive, "fetch_latest_trade_stats", lambda **kw: walked.append(kw) or {"reachable": False})
    trading.push_trade_stats()
    assert walked and walked[0]["session_day"] == "2026-09-30"


def test_conclusions_posted_reads_all_securities_in_one_request(monkeypatch):
    calls = []
    monkeypatch.setattr(archive, "_json_get", lambda c, path, params: calls.append(params) or
                        {"results": [{"date": "2026-10-02"}] if params["start_date"] == "2026-10-02" else []})
    assert archive.conclusions_posted("20261002", session=object()) is True
    assert archive.conclusions_posted("20261001", session=object()) is False
    assert calls[0] == {"isu_cd": "", "start_date": "2026-10-02", "end_date": "2026-10-03"}


@pytest.mark.parametrize("provisional", [False, True])
def test_only_a_session_from_the_conclusions_is_stamped_official(monkeypatch, source, provisional):
    if provisional:
        source["conclusions"] = [conclusion(date="2026-09-24")]
    data = archive.fetch_latest_trade_stats(session=object())
    assert bool(data.get("provisional")) is provisional
    monkeypatch.setattr(trading, "_session_to_publish", lambda: "go")
    monkeypatch.setattr(trading.uzse_access, "enabled", lambda: False)
    monkeypatch.setattr(trading, "SESSION_DATE", None)
    monkeypatch.setattr(archive, "fetch_latest_trade_stats", lambda **kw: data)
    monkeypatch.setattr(market, "board_securities", lambda: [{"isin": ISIN, "_market": "STK"}])
    monkeypatch.setattr(market, "SKIP_QUOTES", False)
    monkeypatch.setattr(market, "push_quotes", lambda *a, **kw: 0)
    monkeypatch.setattr(delivery, "_post", lambda path, body: 0)
    stamps = []
    monkeypatch.setattr(delivery, "_stamp_step", lambda step, day="": stamps.append((step, day)))
    assert trading.push_trade_stats() == 0
    assert ("trade_stats", DAY) in stamps
    assert (("official_quotes", DAY) in stamps) is not provisional


def _session_of_ten(monkeypatch, *, surplus=False, posted=True, bad=("UZ7000000000",)):
    """Ten securities, two executions each; ``bad`` over-counts one of them."""
    isins = [f"UZ70000000{i:02d}"[:12] for i in range(10)]
    trades = [execution(isin_code=i) for i in isins for _ in range(2)]
    if surplus:
        trades.append(execution(isin_code=isins[0]))  # listed twice: beyond the count
    count = 20

    def get(client, path, params):
        if path.endswith("conclusions/"):
            over = params["isu_cd"] in bad
            return {"results": [conclusion(date="2026-09-25" if posted else "2026-09-24",
                                           trading_volume=2 if over else 4,
                                           trading_value=20 if over else 40)]}
        if "start_date" not in params:
            return {"results": [trades[0]]}
        return {"count": count, "total_pages": 1, "page_size": 1000, "current_page": 1,
                "has_next": False, "results": deepcopy(trades)}

    monkeypatch.setattr(archive, "_json_get", get)
    return isins


def test_one_security_out_of_line_with_its_conclusion_takes_the_official_figures(monkeypatch):
    # 09.10.2026: SQBNP, ALKBP and BECMP disagreed with their conclusions and
    # the whole session was refused all weekend.
    isins = _session_of_ten(monkeypatch)
    data = archive.fetch_latest_trade_stats(session=object())
    assert data["complete"] and not data.get("provisional")
    bad = data["stats"][isins[0]]
    assert (bad["total_qty"], bad["total_value"], bad["vwap"], bad["trade_count"]) == (2, 20, 10, 2)
    assert bad["largest_pct_value"] == 100
    assert data["stats"][isins[1]]["total_qty"] == 4


def test_a_row_beyond_the_archive_count_is_settled_by_the_conclusions(monkeypatch):
    isins = _session_of_ten(monkeypatch, surplus=True, bad=())
    data = archive.fetch_latest_trade_stats(session=object())
    assert data["complete"]
    assert data["stats"][isins[0]]["total_qty"] == 4  # the conclusion, not the 6 the rows add up to


def test_a_row_beyond_the_count_without_conclusions_is_refused(monkeypatch):
    _session_of_ten(monkeypatch, surplus=True, bad=(), posted=False)
    monkeypatch.setattr(archive, "_session_finished", lambda day: True)
    assert not archive.fetch_latest_trade_stats(session=object())["complete"]


def test_many_securities_out_of_line_still_refuse_the_session(monkeypatch):
    _session_of_ten(monkeypatch, bad=("UZ7000000000", "UZ7000000001"))  # 2 of 10: more than one in ten
    assert not archive.fetch_latest_trade_stats(session=object())["complete"]


@pytest.mark.parametrize("filtered_matches", [True, False])
def test_provisional_iptb_uses_verified_board_turnover_before_daily_conclusions(monkeypatch, filtered_matches):
    day, isin = "2026-11-26", "UZ7054570005"
    # Summarize the other executions in one row so the closing trade stays visible.
    def trade(qty, value):
        return execution(isin_code=isin, ticker="IPTB", trade_datetime=day + "T16:02:00.519000",
                         trade_price=6.94, trade_quantity=qty, trading_value=value)

    stale = [trade(8957403, 60734948.75)]
    correct = [trade(9164647, 62173222.11), trade(249804779, 1733645166.26)]
    def source(client, path, params):
        if path.endswith("stock-screener/"):
            rows = [{"isin_code": isin, "ticker": "IPTB", "market_id": "STK", "board_id": "G1",
                     "trade_datetime": day + "T16:02:00.519000", "trade_volume": 1795818388.37,
                     "trade_quantity": 258969426}] if params["mkt_id"] == "STK" else []
            return {"results": rows, "has_next": False}
        if path.endswith("conclusions/"):
            return {"ticker": "IPTB", "results": [conclusion(date="2026-11-25")]}
        if "start_date" not in params:
            return {"results": stale}
        rows = correct if params.get("isu_cd") and filtered_matches else stale
        return {"results": rows, "count": len(rows), "total_pages": 1, "current_page": 1,
                "page_size": 100, "has_next": False}

    monkeypatch.setattr(archive, "_json_get", source)
    monkeypatch.setattr(archive, "_session_finished", lambda date: True)
    data = archive.fetch_latest_trade_stats(session=object())
    if filtered_matches:
        assert data["stats"][isin]["total_value"] == data["quotes"][0]["turnover"] == 1795818388.37
        assert data["stats"][isin]["total_qty"] == 258969426
        assert data["intraday"][0]["quantity"] == 258969426
        assert not data['validation'].get('disputed')
    else:
        assert data['complete'] and data['provisional']
        assert data['stats'][isin]['total_value'] == 60734948.75
        assert data['validation']['disputed'] == [{'isin': isin, 'ticker': 'IPTB'}]
        assert data['validation']['withheld'] == []
