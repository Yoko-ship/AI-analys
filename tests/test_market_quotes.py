"""The board must carry every security the exchange trades, at the exchange's price.

The market board is assembled from a third-party ``/stocks`` mirror whose universe
is a fixed 78 securities. The exchange lists 122 shares and 40 bonds. On 31.07.2026
seven securities traded outside that universe, and five of them were on the
exchange's own top-ten boards: UQEQ +20.00%, METQ +19.74%, KFSKP +17.27%,
PLST +11.37% and KFSK -6.82%. Two (KFSKP, EQQU) were absent from our board
outright; the rest were priced from the openinfo registry's last-known trade —
a week-old number, with the day's percentage struck against it.

These tests pin the repair: the exchange's own quote decides a row's close and the
previous close it is measured against, and a security no feed carries still gets a
row.
"""
from __future__ import annotations

import reports_catalog as subject_reports_catalog
import catalogue.market_store as catalogue_market_store
import catalogue.market_store as catalogue_market_store
import requests as subject_requests
import securities_catalog as subject_securities_catalog
import server.market.board as subject_server_market_board
import server.market.previous_close as previous_close
import server.settings as subject_server_settings

import reports_catalog as subject_reports_catalog
import catalogue.market_store as catalogue_market_store
import requests as subject_requests
import securities_catalog as subject_securities_catalog
import server.market.board as subject_server_market_board
import server.settings as subject_server_settings

import pytest
from fastapi.testclient import TestClient

import api


@pytest.fixture(autouse=True)
def _configured_mirror(monkeypatch):
    """These tests describe how a live mirror feed is merged, so configure one.

    Production runs without a mirror (the former one is gone); that path is
    covered by test_no_configured_mirror_builds_the_board_without_a_request.
    """
    monkeypatch.setattr(subject_server_settings, 'UZSE_STOCK_API_BASE', "https://uzse-mirror.test")


def _quote(**over) -> dict:
    """UQEQ as the exchange published it on 31.07.2026."""
    base = {
        "isin": "UZ7042540003", "ticker": "UQEQ", "name": "<O'zqishloqelektrqurilish> AJ",
        "market": "STK", "share_type": "ordinary", "trade_date": "20260731",
        "close_price": 30720.0, "prev_close": 25600.0, "prev_close_date": "20260730",
        "change_value": 5120.0, "change_percent": 20.0,
        "open_price": 30720.0, "high_price": 30720.0, "low_price": 30720.0,
        "quantity": 1.0, "turnover": 30720.0, "shares_outstanding": 2404129.0,
    }
    base.update(over)
    return base


class TestAQuoteOverlaysABoardRow:
    @pytest.mark.parametrize("row_day,expected", [
        ("2026-07-30", (None, None, None)),
        (None, (None, None, None)),
        ("2026-07-31", (30000.0, 31000.0, 29000.0)),
    ])
    def test_a_settled_close_cannot_keep_another_sessions_range(self, row_day, expected):
        row = {"last_trade_date": row_day, "last_price": 30720.0,
               "open": 30000.0, "high": 31000.0, "low": 29000.0}
        subject_server_market_board._apply_quote(
            row, _quote(open_price=None, high_price=None, low_price=None))
        assert row["last_trade_date"] == "2026-07-31"
        assert (row["open"], row["high"], row["low"]) == expected

    def test_the_change_becomes_the_exchanges_change(self) -> None:
        """The registry priced UQEQ at 32 000 (24.07): -4.00%. The exchange says +20%."""
        row = {"ticker": "UQEQ", "isin": "UZ7042540003", "last_price": 32000.0,
               "close_price": 32000.0, "last_trade_date": "2026-07-24",
               "close_date": "2026-07-24", "inactive": True}

        subject_server_market_board._apply_quote(row, _quote())

        assert row["last_price"] == pytest.approx(30720.0)
        assert row["close_price"] == pytest.approx(25600.0)
        assert row["last_trade_date"] == "2026-07-31"
        # What the page then computes: (30720 - 25600) / 25600.
        assert (row["last_price"] - row["close_price"]) / row["close_price"] * 100 == pytest.approx(20.0)

    def test_a_security_that_traded_is_no_longer_tagged_dormant(self) -> None:
        row = {"ticker": "UQEQ", "isin": "UZ7042540003", "last_price": 32000.0,
               "close_price": 32000.0, "last_trade_date": "2026-07-24", "inactive": True}

        subject_server_market_board._apply_quote(row, _quote())

        assert not row["inactive"]

    def test_session_totals_and_cap_come_with_it(self) -> None:
        row = {"ticker": "UQEQ", "isin": "UZ7042540003", "volume": 4283999.17,
               "last_trade_date": "2026-07-31"}

        subject_server_market_board._apply_quote(row, _quote())

        assert row["volume"] == pytest.approx(30720.0)
        assert row["quantity"] == pytest.approx(1.0)
        assert row["market_cap"] == pytest.approx(2404129.0 * 30720.0)

    def test_a_row_from_a_later_session_is_left_alone(self) -> None:
        """A stored quote for a security that has since gone quiet must not
        pull a live row backwards."""
        row = {"ticker": "UQEQ", "isin": "UZ7042540003", "last_price": 31000.0,
               "close_price": 30720.0, "last_trade_date": "2026-08-03"}

        subject_server_market_board._apply_quote(row, _quote())

        assert row["last_price"] == pytest.approx(31000.0)
        assert row["last_trade_date"] == "2026-08-03"

    def test_a_carried_forward_close_outranks_an_older_trade(self) -> None:
        """No trade today, and the exchange is carrying a close our quote does not
        know: that is a session newer than ours, so the quote waits."""
        row = {"ticker": "UQEQ", "isin": "UZ7042540003", "last_price": None,
               "close_price": 26000.0, "last_trade_date": None, "close_date": "30.07.2026"}

        subject_server_market_board._apply_quote(row, _quote(trade_date="20260724", close_price=32000.0,
                                     prev_close=33000.0, prev_close_date="20260723"))

        assert row["close_price"] == pytest.approx(26000.0)
        assert row["last_price"] is None

    def test_the_carried_close_is_the_quoted_session_when_they_agree(self) -> None:
        """UTGA last traded on 29.07 at 116 000 and the exchange has repeated that
        close every session since — so the mirror's 03.08 "close date" is that
        same trade, not a later one. The row was showing the date and no price.
        """
        row = {"ticker": "UTGA", "isin": "UZ7043380003", "last_price": None,
               "close_price": 116000.0, "last_trade_date": None,
               "close_date": "03.08.2026", "quantity": None, "volume": None}

        subject_server_market_board._apply_quote(row, _quote(
            ticker="UTGA", isin="UZ7043380003", trade_date="20260729",
            close_price=116000.0, prev_close=116000.0, prev_close_date="20260728",
            change_value=0.0, change_percent=0.0, quantity=3.0, turnover=348000.0,
            open_price=None, high_price=None, low_price=None, shares_outstanding=None))

        assert row["last_price"] == pytest.approx(116000.0)
        assert row["last_trade_date"] == "2026-07-29"
        assert row["quantity"] == pytest.approx(3.0)
        assert row["volume"] == pytest.approx(348000.0)


class TestTheDaysTurnover:
    """The session's totals come from the executions we hold, not the mirror's.

    The ``/trades`` mirror is a 44-row snapshot of the same fixed universe: it
    called 31.07 "120,7 млн over ~900 trades" while the session the exchange
    published — and the board itself listed — was 1,56 млрд over 6 507.
    """

    def _totals(self, monkeypatch, stats, mirror_calls=None):
        def _mirror(*a, **kw):
            if mirror_calls is not None:
                mirror_calls.append(a)
            raise AssertionError("the mirror must not be consulted when we hold statistics")

        monkeypatch.setattr(catalogue_market_store, 'get_all_trade_stats', lambda: stats)
        monkeypatch.setattr(subject_requests, "get", _mirror)
        with TestClient(api.app) as client:
            return client.get("/api/market/trades").json()

    def test_only_the_latest_session_counts(self, monkeypatch, authenticated_reader) -> None:
        body = self._totals(monkeypatch, {
            "UZ7047110000": {"trade_date": "20260731", "total_value": 190_783_267.47,
                             "total_qty": 27342, "trade_count": 838},
            "UZ7001100005": {"trade_date": "20260731", "total_value": 4_954_916.68,
                             "total_qty": 60572, "trade_count": 91},
            # A backfilled row for a security whose last trade was another week.
            "UZ7012480008": {"trade_date": "20260716", "total_value": 9_999_999.0,
                             "total_qty": 1, "trade_count": 1},
        })

        assert body["trade_date"] == "20260731"
        assert body["securities"] == 2
        assert body["total_volume"] == pytest.approx(195_738_184.15)
        assert body["total_trade_count"] == 929

    def test_an_empty_cache_falls_back_to_the_mirror(self, monkeypatch, authenticated_reader) -> None:
        class _Resp:
            def raise_for_status(self):
                return None

            def json(self):
                return {"trades": [{"volume": 7.8e6, "quantity": 10, "trade_count": 73}]}

        monkeypatch.setattr(catalogue_market_store, 'get_all_trade_stats', dict)
        monkeypatch.setattr(subject_requests, "get", lambda *a, **kw: _Resp())
        with TestClient(api.app) as client:
            body = client.get("/api/market/trades").json()

        assert body["total_volume"] == pytest.approx(7.8e6)
        assert body["total_trade_count"] == 73


class TestTheBoardIsCompleted:
    """A security no feed carries still trades, and still belongs on the board."""

    def _board(self, monkeypatch, quotes, mirror=(), listings=None, kind=None, synced=None):
        class _Resp:
            def __init__(self, payload):
                self._payload = payload

            def raise_for_status(self):
                return None

            def json(self):
                return self._payload

        monkeypatch.setattr(subject_requests, "get",
                            lambda *a, **kw: _Resp({"stocks": list(mirror),
                                                    "updated_at": "2026-07-31T14:00:00"}))
        monkeypatch.setattr(catalogue_market_store, 'get_all_quotes', lambda: quotes)
        monkeypatch.setattr(catalogue_market_store, 'get_all_listings', lambda: listings or {})
        monkeypatch.setattr(subject_securities_catalog, 'get_securities_map', lambda: {})
        def _sync(rows, logos):
            if synced is not None:
                synced.extend(str(r.get("ticker") or "") for r in rows)
            return len(rows)

        monkeypatch.setattr(subject_securities_catalog, 'sync_securities', _sync)
        monkeypatch.setattr(subject_securities_catalog, 'record_volume', lambda *a, **kw: 0)
        monkeypatch.setattr(subject_server_settings, '_load_logos', lambda: {})
        with TestClient(api.app) as client:
            url = "/api/market/stocks" + (f"?type={kind}" if kind else "")
            return client.get(url).json()

    def test_a_security_absent_from_the_mirror_gets_a_row(self, monkeypatch, authenticated_reader) -> None:
        body = self._board(monkeypatch, {"UZ7042540003": _quote()})

        rows = {r["ticker"]: r for r in body["stocks"]}
        assert "UQEQ" in rows
        assert rows["UQEQ"]["last_price"] == pytest.approx(30720.0)
        assert rows["UQEQ"]["close_price"] == pytest.approx(25600.0)
        assert rows["UQEQ"]["url"].endswith("STK?isu_cd=UZ7042540003")

    def test_an_unavailable_mirror_falls_back_to_stored_rows(self, monkeypatch, authenticated_reader) -> None:
        def unavailable(*args, **kwargs):
            raise subject_requests.ConnectionError("mirror unavailable")

        monkeypatch.setattr(subject_requests, "get", unavailable)
        monkeypatch.setattr(catalogue_market_store, 'get_all_quotes', lambda: {"UZ7042540003": _quote()})
        monkeypatch.setattr(catalogue_market_store, 'get_all_listings', lambda: {})
        monkeypatch.setattr(subject_securities_catalog, 'get_securities_map', lambda: {})
        monkeypatch.setattr(subject_securities_catalog, 'sync_securities', lambda *args, **kwargs: 0)
        monkeypatch.setattr(subject_securities_catalog, 'record_volume', lambda *args, **kwargs: 0)
        monkeypatch.setattr(subject_server_settings, '_load_logos', lambda: {})

        with TestClient(api.app) as client:
            response = client.get("/api/market/stocks?type=stock")

        assert response.status_code == 200
        body = response.json()
        assert body["source"] == "stored-openinfo-listings+uzse-quotes"
        assert [row["ticker"] for row in body["stocks"]] == ["UQEQ"]

    def test_kafolats_preferred_share_is_not_dormant(self, monkeypatch, authenticated_reader) -> None:
        """KFSKP was suppressed as a dormant registry line; it traded 39 times
        on 31.07 and closed +17.27%, third on the exchange's gainers board."""
        assert "KFSKP" not in subject_server_settings.BOARD_DENYLIST

        body = self._board(monkeypatch, {"UZ700110K018": _quote(
            isin="UZ700110K018", ticker="KFSKP", share_type="preferred",
            close_price=936.99, prev_close=799.0, change_value=137.99,
            change_percent=17.2703, quantity=801.0, turnover=641586.99)})

        row = next(r for r in body["stocks"] if r["ticker"] == "KFSKP")
        assert (row["last_price"] - row["close_price"]) / row["close_price"] * 100 == pytest.approx(17.27, abs=0.005)

    def test_a_deleted_security_cannot_return_through_the_quote_cache(self, monkeypatch, authenticated_reader) -> None:
        """UZAL2 came back as a nameless tile the moment its ticker was purged.

        The quote cache is keyed by ISIN, and this row carries no ticker at all —
        the mirror never named the security — so the ticker denylist had nothing
        to match on. Deleting the registry line is what exposed it: while that
        line existed it shared the ISIN and deduped the quote away.
        """
        body = self._board(monkeypatch, {"UZ6011507AA9": _quote(
            isin="UZ6011507AA9", ticker=None, name=None,
            close_price=1015000.0, prev_close=1000000.0, shares_outstanding=None)})

        assert body["stocks"] == []

    def test_a_bond_quote_stays_out_of_the_share_view(self, monkeypatch, authenticated_reader) -> None:
        bond = _quote(isin="UZ6058967AB7", ticker="UZUMN2B2", market="BND")

        shares = self._board(monkeypatch, {"UZ6058967AB7": bond}, kind="stock")
        bonds = self._board(monkeypatch, {"UZ6058967AB7": bond}, kind="bond")

        assert [r["ticker"] for r in shares["stocks"]] == []
        assert [r["ticker"] for r in bonds["stocks"]] == ["UZUMN2B2"]
        assert bonds["stocks"][0]["type"] == "bond"

    def test_a_mirror_row_is_updated_not_duplicated(self, monkeypatch, authenticated_reader) -> None:
        body = self._board(monkeypatch, {"UZ7042540003": _quote()}, mirror=[
            {"ticker": "UQEQ", "isin": "UZ7042540003", "last_price": 32000.0,
             "close_price": 32000.0, "last_trade_date": "24.07.2026",
             "close_date": "24.07.2026"},
        ])

        rows = [r for r in body["stocks"] if r["ticker"] == "UQEQ"]
        assert len(rows) == 1
        assert rows[0]["close_price"] == pytest.approx(25600.0)

    def test_a_quoted_security_is_catalogued(self, monkeypatch, authenticated_reader) -> None:
        """Without a catalog row a board line has no name, logo, sector or company
        page — which is what a security outside the mirror's universe always had.
        Trading is the qualification, whichever source put the row on the board."""
        synced: list[str] = []
        self._board(monkeypatch, {"UZ7042540003": _quote()}, mirror=[
            {"ticker": "UQEQ", "isin": "UZ7042540003", "last_price": 32000.0,
             "close_price": 32000.0, "last_trade_date": "24.07.2026"},
        ], synced=synced)

        assert "UQEQ" in synced

    def test_the_audit_reads_the_board_the_site_serves(self, monkeypatch, authenticated_reader) -> None:
        """/api/market/audit must compare the exchange against the merged board,
        not the mirror — reading the mirror is what made the old coverage report
        blind to exactly the securities it was supposed to surface."""
        class _Resp:
            def raise_for_status(self):
                return None

            def json(self):
                return {"stocks": [], "updated_at": "2026-07-31T14:00:00"}

        monkeypatch.setattr(subject_requests, "get", lambda *a, **kw: _Resp())
        monkeypatch.setattr(catalogue_market_store, 'get_all_quotes', lambda: {"UZ7042540003": _quote()})
        monkeypatch.setattr(catalogue_market_store, 'get_all_trade_stats', lambda: {
            "UZ7042540003": {"trade_date": "20260731", "total_value": 30720.0,
                             "total_qty": 1.0, "trade_count": 1}})
        monkeypatch.setattr(catalogue_market_store, 'get_all_listings', lambda: {})
        monkeypatch.setattr(subject_securities_catalog, 'get_securities_map', lambda: {})
        monkeypatch.setattr(subject_securities_catalog, 'sync_securities', lambda *a, **kw: 0)
        monkeypatch.setattr(subject_securities_catalog, 'record_volume', lambda *a, **kw: 0)
        monkeypatch.setattr(subject_server_settings, '_load_logos', lambda: {})

        with TestClient(api.app) as client:
            body = client.get("/api/market/audit").json()

        assert body["ok"] is True
        assert body["trade_date"] == "20260731"
        # The row exists only because the quote put it there.
        assert (body["audited"], body["on_board"]) == (1, 1)

    def test_a_delisted_ticker_still_cannot_come_back_through_a_quote(self, monkeypatch, authenticated_reader) -> None:
        body = self._board(monkeypatch, {"UZ7000000001": _quote(
            isin="UZ7000000001", ticker=sorted(subject_server_settings.BOARD_DENYLIST)[0])})

        assert body["stocks"] == []


class TestABondIsNotAShare:
    """IPYB2B6 is «Ipak Yo'li» AITB's 20% issue, admitted on 04.08.2026.

    The live mirror types every row it carries as a share, so the placement —
    100 000 bonds at par on 06.08 — reached the equities board as a 104,8 млрд
    turnover AND the same figure as a capitalisation. It led «Топ ликвидности»
    over the whole equity market, and an issue has no shares to capitalise.
    """

    def _board(self, monkeypatch, mirror, register, kind="stock"):
        class _Resp:
            def raise_for_status(self):
                return None

            def json(self):
                return {"stocks": list(mirror), "updated_at": "2026-08-20T14:00:00"}

        monkeypatch.setattr(subject_requests, "get", lambda *a, **kw: _Resp())
        monkeypatch.setattr(catalogue_market_store, 'get_all_quotes', lambda: {})
        monkeypatch.setattr(catalogue_market_store, 'get_all_listings', lambda: {})
        monkeypatch.setattr(subject_securities_catalog, 'get_securities_map', lambda: {})
        monkeypatch.setattr(subject_securities_catalog, 'sync_securities', lambda rows, logos: len(rows))
        monkeypatch.setattr(subject_securities_catalog, 'record_volume', lambda *a, **kw: 0)
        monkeypatch.setattr(subject_server_settings, '_load_logos', lambda: {})
        monkeypatch.setattr(subject_server_market_board, '_registered_bond_isins', lambda: frozenset(register))
        with TestClient(api.app) as client:
            url = "/api/market/stocks" + (f"?type={kind}" if kind else "")
            return client.get(url).json()

    _BOND = {"isin": "UZ6039927AA7", "ticker": "IPYB2B6", "type": "stock",
             "share_type": "ordinary", "last_price": 1047901.88,
             "last_trade_date": "2026-08-06", "volume": 104790188000.0,
             "quantity": 100000.0, "shares_outstanding": 100000.0,
             "market_cap": 104790188000.0}
    # Aloqabank's SHARE. Its bond is registered under the ISSUER's ticker,
    # because the issue has no ticker of its own.
    _SHARE = {"isin": "UZ7044760005", "ticker": "ALKB", "type": "stock",
              "share_type": "ordinary", "last_price": 1440.0,
              "last_trade_date": "2026-08-20", "volume": 17263321.6}

    def test_the_issue_is_off_the_equities_board(self, monkeypatch, authenticated_reader) -> None:
        body = self._board(monkeypatch, [self._BOND, self._SHARE],
                           {"UZ6039927AA7"})

        assert [r["ticker"] for r in body["stocks"]] == ["ALKB"]

    def test_a_bond_registered_under_its_issuers_ticker_keeps_the_share(self, monkeypatch, authenticated_reader) -> None:
        """Matching on the TICKER would take Aloqabank's share off with its bond."""
        body = self._board(monkeypatch, [self._BOND, self._SHARE],
                           {"UZ6039927AA7", "UZ60447611B9"})

        assert [r["ticker"] for r in body["stocks"]] == ["ALKB"]

    def test_the_all_view_keeps_it_and_says_what_it_is(self, monkeypatch, authenticated_reader) -> None:
        """The everything board keeps the row — re-typed, and with the placement
        turnover no longer standing in for a capitalisation."""
        body = self._board(monkeypatch, [self._BOND, self._SHARE],
                           {"UZ6039927AA7"}, kind="")

        row = next(r for r in body["stocks"] if r["ticker"] == "IPYB2B6")
        assert row["type"] == "bond"
        assert row["share_type"] == "bond"
        assert row["market_cap"] is None
        assert row["shares_outstanding"] is None
        assert row["url"] == "https://uzse.uz/isu_infos/BND?isu_cd=UZ6039927AA7"

    def test_an_unreadable_register_leaves_the_board_alone(self, monkeypatch, authenticated_reader) -> None:
        """Fail-soft: no register is a board with an extra row, never an empty one."""
        body = self._board(monkeypatch, [self._BOND, self._SHARE], set())

        assert {r["ticker"] for r in body["stocks"]} == {"IPYB2B6", "ALKB"}


class TestEveryRowIsNamed:
    """The exchange mirror names 9 of its 78 securities. The other 69 read "—"
    in the company column — every preferred share, every bond, UZTL included.
    The name was never missing from our data, only from that one feed."""

    NAMES = {"UZTL": "«O'zbektelekom» AJ", "UPOS": "«O'zbekiston pochtasi» AJ",
             "ACMT1B2": "«AGAT CREDIT» AJ MMT"}

    def test_the_issuer_catalog_names_what_the_feed_does_not(self) -> None:
        rows = [{"ticker": "UZTL", "name": None}, {"ticker": "ACMT1B2", "name": ""}]

        assert subject_server_market_board._fill_names(rows, self.NAMES) == 2
        assert [r["name"] for r in rows] == ["«O'zbektelekom» AJ", "«AGAT CREDIT» AJ MMT"]

    def test_a_name_the_feed_does_carry_wins(self) -> None:
        """The exchange's own name for a security is never overwritten."""
        rows = [{"ticker": "UZTL", "name": "Uzbektelecom JSC"}]

        assert subject_server_market_board._fill_names(rows, self.NAMES) == 0
        assert rows[0]["name"] == "Uzbektelecom JSC"

    def test_a_preferred_share_borrows_its_common_siblings_name(self) -> None:
        """UPOSP is the only board ticker no catalog names on its own. Its type
        cell already says "привилегированные" — the issuer is the same one."""
        rows = [{"ticker": "UPOSP", "name": None}]

        assert subject_server_market_board._fill_names(rows, self.NAMES) == 1
        assert rows[0]["name"] == "«O'zbekiston pochtasi» AJ"

    def test_an_unknown_ticker_is_left_unnamed(self) -> None:
        """No catalog, no name — the column says "—" rather than inventing one."""
        rows = [{"ticker": "ZZZZ", "name": None}, {"ticker": None, "name": None}]

        assert subject_server_market_board._fill_names(rows, self.NAMES) == 0
        assert [r["name"] for r in rows] == [None, None]

    def test_the_board_serves_the_name(self, monkeypatch, authenticated_reader) -> None:
        monkeypatch.setattr(subject_server_market_board, '_issuer_names', lambda: self.NAMES)
        board = TestTheBoardIsCompleted()
        body = board._board(monkeypatch, {}, mirror=[
            {"ticker": "UZTL", "isin": "UZ7038030001", "name": None,
             "last_price": 3000.0, "close_price": 3000.0},
        ])

        assert body["stocks"][0]["name"] == "«O'zbektelekom» AJ"

    def test_every_row_links_to_its_page_on_the_exchange(self, monkeypatch, authenticated_reader) -> None:
        """The mirror sends url=null for all 78 of its securities, so the source
        column was «—» for every live row while registry rows linked fine."""
        monkeypatch.setattr(subject_server_market_board, '_issuer_names', lambda: self.NAMES)
        board = TestTheBoardIsCompleted()
        body = board._board(monkeypatch, {}, mirror=[
            {"ticker": "UZTL", "isin": "UZ7038030001", "type": "stock", "url": None},
            {"ticker": "ACMT1B2", "isin": "UZ6058977AB6", "type": "bond", "url": None},
        ])

        urls = {r["ticker"]: r["url"] for r in body["stocks"]}
        assert urls["UZTL"] == "https://uzse.uz/isu_infos/STK?isu_cd=UZ7038030001"
        assert urls["ACMT1B2"] == "https://uzse.uz/isu_infos/BND?isu_cd=UZ6058977AB6"

    def test_a_link_the_feed_carries_is_kept(self, monkeypatch, authenticated_reader) -> None:
        monkeypatch.setattr(subject_server_market_board, '_issuer_names', lambda: self.NAMES)
        board = TestTheBoardIsCompleted()
        body = board._board(monkeypatch, {}, mirror=[
            {"ticker": "UZTL", "isin": "UZ7038030001", "url": "https://uzse.uz/elsewhere"},
        ])

        assert body["stocks"][0]["url"] == "https://uzse.uz/elsewhere"

    def test_a_row_with_no_isin_gets_no_link(self, monkeypatch) -> None:
        """A registry line for an issuer with no tradable security has no page
        on the exchange — the column says «—» rather than link to a 404."""
        assert subject_server_market_board._exchange_url(None, False) is None
        assert subject_server_market_board._exchange_url("  ", True) is None

    def test_a_row_that_joined_from_the_quote_cache_is_named_too(self, monkeypatch, authenticated_reader) -> None:
        """The quote-cache rows are appended after the mirror pass, and they are
        the ones with no name of their own at all."""
        monkeypatch.setattr(subject_server_market_board, '_issuer_names', lambda: self.NAMES)
        board = TestTheBoardIsCompleted()
        body = board._board(monkeypatch, {"UZ6058977AB6": _quote(
            isin="UZ6058977AB6", ticker="ACMT1B2", name=None, market="BND")}, kind="bond")

        assert [r["name"] for r in body["stocks"]] == ["«AGAT CREDIT» AJ MMT"]


def test_no_configured_mirror_builds_the_board_without_a_request(monkeypatch):
    import asyncio

    monkeypatch.setattr(subject_server_settings, 'UZSE_STOCK_API_BASE', "")

    def _no_network(*a, **kw):
        raise AssertionError("no request may be made without a configured mirror")

    monkeypatch.setattr(subject_requests, "get", _no_network)
    board = asyncio.run(subject_server_market_board._build_board("stock"))
    assert board["ok"] is True
    assert board["source"] == "stored-openinfo-listings+uzse-quotes"
    assert board["source_url"] is None


class TestThePreviousCloseIsDatedToItsOwnSession:
    """Audit of 12.10.2026 («Неверная дата закрытия», 15 rows): the mirror stamps its
    row with the session it quotes, but its ``close_price`` is the PREVIOUS close — so
    BECMP read «28 000 · закр. 09.10» against 28 620, a close the exchange last printed
    on 25.09. A previous close cannot share its date with the trade it is the base of."""

    def test_becmp_previous_close_takes_the_date_of_the_session_that_printed_it(self) -> None:
        row = {"isin": "UZ7027830042", "last_price": 28000.0, "last_trade_date": "2026-10-09",
               "close_price": 28620.0, "close_date": "2026-10-09"}
        history = {"UZ7027830042": [
            {"trade_date": "20260923", "close_price": 28620.0},
            {"trade_date": "20260925", "close_price": 28620.0},
            {"trade_date": "20261009", "close_price": 28000.0},
        ]}
        previous_close.date_previous_closes([row], history)
        assert row["close_date"] == "2026-09-25"

    def test_without_a_session_that_printed_it_the_date_is_left_empty(self) -> None:
        """DRBK: one trade in 2019, the close and the trade the same price and date."""
        row = {"isin": "UZ7004510002", "last_price": 5000.0, "last_trade_date": "2019-10-31",
               "close_price": 5000.0, "close_date": "2019-10-31"}
        history = {"UZ7004510002": [{"trade_date": "20191031", "close_price": 5000.0}]}
        previous_close.date_previous_closes([row], history)
        assert row["close_date"] is None

    def test_a_correctly_dated_previous_close_is_left_alone(self) -> None:
        row = {"isin": "UZ0001", "last_price": 120.0, "last_trade_date": "2026-10-12",
               "close_price": 100.0, "close_date": "2026-10-09"}
        previous_close.date_previous_closes([row], {})
        assert row["close_date"] == "2026-10-09"


class TestAClosesOwnSessionIsNotItsPreviousClose:
    """23.12.2026, evening: all 69 shares of the session read 0 %. The feed stated the
    day's own close as the previous one, and only the date of it was ever questioned."""

    ISIN = "UZ7041160007"

    def _base(self, *, quote=None, trade=None, history=(), last=20800.0, day="2026-12-23", ticker="UZTL", carried=None):
        row = {"isin": self.ISIN, "ticker": ticker, "last_price": last, "last_trade_date": day,
               "close_price": last if carried is None else carried, "close_date": day}
        stored = {self.ISIN: [dict(zip(("trade_date", "close_price", "change_value"), h)) for h in history]}
        previous_close.repair_own_closes([row], {self.ISIN: quote or {}}, {self.ISIN: trade or {}}, stored)
        previous_close.date_previous_closes([row], stored)
        return row["close_price"], row["close_date"]

    def test_the_newest_earlier_session_wins_over_an_older_one_at_the_same_price(self) -> None:
        # 18.12 closed at the very price of 23.12: matching by price alone would say «no move».
        history = [("20261218", 20800.0, None), ("20261222", 20350.0, None), ("20261223", 20800.0, None)]
        assert self._base(history=history) == (20350.0, "2026-12-22")

    def test_a_stored_quote_is_a_session_too(self) -> None:
        quote = {"trade_date": "20261222", "close_price": 20350.0, "prev_close": 20100.0}
        assert self._base(quote=quote, history=[("20261218", 20696.0, None)]) == (20350.0, "2026-12-22")

    def test_without_evidence_the_base_is_unknown(self) -> None:
        assert self._base() == (None, None)
        assert self._base(history=[("20261223", 20800.0, None)]) == (None, None)

    def test_an_official_flat_day_stays_flat_even_with_gaps_in_the_history(self) -> None:
        quote = {"trade_date": "20261223", "close_price": 20800.0, "prev_close": 20800.0}
        assert self._base(quote=quote, history=[("20261216", 19000.0, None)]) == (20800.0, None)

    def test_the_reference_of_the_days_print_comes_before_a_gapped_history(self) -> None:
        trade = {"traded_at": "2026-12-23T16:04:00+05:00", "reference_price": 20350.0}
        assert self._base(trade=trade, history=[("20261216", 19000.0, None)]) == (20350.0, None)
        assert self._base(trade=trade, history=[("20261222", 20350.0, None)]) == (20350.0, "2026-12-22")
        # Another day's print names another day's previous close.
        old = {**trade, "traded_at": "2026-12-22T16:04:00+05:00"}
        assert self._base(trade=old, history=[("20261222", 20400.0, None)]) == (20400.0, "2026-12-22")

    def test_the_change_of_the_official_history_row_names_the_base(self) -> None:
        history = [("20261222", 6.42, None), ("20261223", 6.43, 0.01)]
        assert self._base(last=6.43, history=history) == (6.42, "2026-12-22")
        assert self._base(last=6.43, history=history[1:]) == (6.42, None)

    def test_a_split_between_the_sessions_is_not_a_move(self) -> None:
        # CBSK, par 10 -> 1: 10.00 on 06.05.2021, 1.05 on 17.05.2021.
        history = [("20210506", 10.0, None)]
        assert self._base(ticker="CBSK", last=1.05, day="2021-05-17", history=history) == (None, None)
        assert self._base(ticker="CBSK", last=1.10, day="2021-05-18",
                          history=[*history, ("20210517", 1.05, None)]) == (1.05, "2021-05-17")

    def test_a_close_that_differs_from_the_last_price_is_only_dated(self) -> None:
        assert self._base(carried=20350.0, history=[("20261218", 20350.0, None), ("20261222", 20500.0, None)]) \
            == (20350.0, "2026-12-18")

    def test_a_print_against_a_close_stamped_with_its_own_day_takes_the_real_date(self, monkeypatch) -> None:
        import asyncio
        monkeypatch.setattr(subject_server_settings, 'UZSE_STOCK_API_BASE', "")
        quiet = {"isin": self.ISIN, "ticker": "UZTL", "type": "stock", "last_price": None, "last_trade_date": None,
                 "close_price": 20350.0, "close_date": "2026-12-23"}
        monkeypatch.setattr(subject_server_market_board, "_listing_to_stock", lambda lst: dict(quiet))
        monkeypatch.setattr(catalogue_market_store, "get_all_listings", lambda: {"UZTL": quiet})
        monkeypatch.setattr(catalogue_market_store, "get_all_quotes", dict)
        monkeypatch.setattr(subject_securities_catalog, "get_securities_map", dict)
        monkeypatch.setattr(subject_securities_catalog, "sync_securities", lambda *a, **kw: 0)
        monkeypatch.setattr(catalogue_market_store, "get_last_trades", lambda: {self.ISIN: {
            "isin": self.ISIN, "ticker": "UZTL", "market": "STK", "price": 20800.0, "reference_price": 20350.0,
            "traded_at": "2026-12-23T10:20:00+05:00"}})
        monkeypatch.setattr(catalogue_market_store, "get_quote_history", lambda isins, days: {
            i: [{"trade_date": "20261222", "close_price": 20350.0}] for i in isins})
        [row] = asyncio.run(subject_server_market_board._build_board("stock"))["stocks"]
        assert (row["last_price"], row["close_price"], row["close_date"]) == (20800.0, 20350.0, "2026-12-22")


def test_market_quote_name_matches_verified_security_identity():
    rows = [
        {'ticker': 'BIOK', 'isin': 'UZ7025870005', 'name': 'Andijon biokimyo zavodi'},
        {'ticker': 'ABKZ', 'isin': 'UZ7047650005', 'name': 'Biokimyo'},
        {'ticker': 'BIOK', 'isin': 'UZ7047650005', 'name': 'Andijon biokimyo zavodi'},
    ]
    assert subject_server_market_board._fill_names(rows, {}) == 2
    assert [row['name'] for row in rows] == ['Biokimyo', 'Andijon biokimyo zavodi', 'Andijon biokimyo zavodi']
