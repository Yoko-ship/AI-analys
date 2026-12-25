"""The board's change % must be the exchange's change %.

The exchange states a security's daily move against its own previous close, and
it CARRIES that close forward through sessions with no trades. UQEQ closed at
25 600 on 30.07 without a single execution — its last real trade was 29.07, and
before that 24.07 at 32 000 — so its +20.00% on 31.07 cannot be derived from the
execution feed, from openinfo's conclusions archive, or from the registry price
the board used to divide by. It exists only on the exchange's own security page.

These fixtures are that page, captured verbatim (header, session totals, session
OHLC and the daily closing history) for the three shapes that matter: a security
that traded, one whose previous close was carried forward, and one that did not
trade at all.
"""
from __future__ import annotations

from pathlib import Path

import pytest

import uzse_quotes as uq

FIXTURES = Path(__file__).parent / "fixtures"


def _page(name: str) -> str:
    return (FIXTURES / f"uzse_{name}.html").read_text(encoding="utf-8")


@pytest.fixture()
def kfsk() -> dict:
    return uq.parse_quote(_page("kfsk_traded"), isin="UZ7001100005")


@pytest.fixture()
def uqeq() -> dict:
    return uq.parse_quote(_page("uqeq_carried_forward"), isin="UZ7042540003")


class TestSeptemberCards:
    @pytest.mark.parametrize("fixture,isin,ticker,market,day,close,previous,quantity,turnover", [
        ("kfsk_cards", "UZ7001100005", "KFSK", "STK", "20260925", 89.5, 89.96, 2955, 261254.53),
        ("uqeq_cards", "UZ7042540003", "UQEQ", "STK", "20260924", 75000, 67500, 98, 6895000),
        ("ctfb3b2_cards", "UZ6059057AB6", "CTFB3B2", "BND", "20260925", 112800, 112979, 7, 775595),
    ])
    def test_real_stock_and_bond_pages_after_the_session_rolls_over(
            self, fixture, isin, ticker, market, day, close, previous, quantity, turnover):
        quote = uq.parse_quote(_page(fixture), isin=isin, market=market)
        assert quote is not None
        assert (quote["isin"], quote["ticker"], quote["market"]) == (isin, ticker, market)
        assert quote["name"]
        assert quote["traded"] is False
        assert quote["trade_date"] is None
        settled = uq.settled_quote(quote)
        assert settled["trade_date"] == day
        assert settled["close_price"] == pytest.approx(close)
        assert settled["prev_close"] == pytest.approx(previous)
        assert settled["quantity"] == quantity
        assert settled["turnover"] == pytest.approx(turnover)
        assert settled["change_percent"] == pytest.approx((close / previous - 1) * 100, abs=0.0001)
        assert settled["open_price"] is None  # today's zero must not overwrite yesterday's OHLC

    def test_a_current_session_reads_totals_and_ohlc_by_label(self):
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(_page("kfsk_cards"), "html.parser")
        values = {"Кол-во ЦБ за день": "2,955", "Объём торгов, UZS": "261,254.53",
                  "Стартовая цена": "89.96", "Максимальная цена": "90", "Минимальная цена": "86"}
        for stat in soup.select(".stats .st"):
            label = stat.span.get_text(strip=True)
            if label in values:
                stat.b.string = values[label]
        soup.select_one(".pprice .d").string = "▼ 0.46"
        quote = uq.parse_quote(str(soup), isin="UZ7001100005")
        assert quote["trade_date"] == "20260925"
        assert quote["traded"] is True
        assert (quote["open_price"], quote["high_price"], quote["low_price"]) == (89.96, 90, 86)
        assert quote["quantity"] == 2955
        assert quote["turnover"] == pytest.approx(261254.53)
        assert quote["change_value"] == pytest.approx(-0.46)

    def test_another_security_cannot_be_published_under_the_requested_isin(self):
        assert uq.parse_quote(_page("kfsk_cards"), isin="UZ7042540003") is None

    @pytest.mark.parametrize("selector", [".pid .isin", ".stats .st:nth-child(2)", ".stats .st:nth-child(3)"])
    def test_a_partial_card_is_not_mistaken_for_an_idle_session(self, selector):
        from bs4 import BeautifulSoup
        soup = BeautifulSoup(_page("kfsk_cards"), "html.parser")
        soup.select_one(selector).decompose()
        assert uq.parse_quote(str(soup), isin="UZ7001100005") is None

    def test_the_collector_delivers_the_settled_card_quote(self, monkeypatch):
        monkeypatch.setattr(uq, "fetch_quote", lambda isin, market="STK", session=None:
                            uq.parse_quote(_page("ctfb3b2_cards"), isin=isin, market=market))
        outcome = {}
        quotes = uq.fetch_session_quotes([("UZ6059057AB6", "BND")], pace=0,
                                         with_detail=False, settle=True, outcome=outcome)
        assert len(quotes) == 1
        assert quotes[0]["close_price"] == 112800
        assert quotes[0]["trade_date"] == "20260925"
        assert outcome["settled"] == 1
        assert not outcome["unread"]


class TestTheExchangesOwnNumbers:
    """Each assertion is a cell of the exchange's 31.07.2026 bulletin."""

    def test_a_falling_security(self, kfsk) -> None:
        assert kfsk["ticker"] == "KFSK"
        # The issuer, not the security heading ("UZ7001100005 KFSK") — this row
        # may be the only name the board ever gets for the security.
        assert kfsk["name"].startswith("<Kafolat sug'urta kompaniyasi>")
        assert kfsk["trade_date"] == "20260731"
        assert kfsk["close_price"] == pytest.approx(82.0)
        assert kfsk["prev_close"] == pytest.approx(88.0)
        assert kfsk["prev_close_date"] == "20260730"
        assert kfsk["change_value"] == pytest.approx(-6.0)
        # The bulletin prints -6,82%.
        assert kfsk["change_percent"] == pytest.approx(-6.82, abs=0.005)

    def test_session_totals_and_ohlc(self, kfsk) -> None:
        assert kfsk["quantity"] == pytest.approx(60572)
        assert kfsk["turnover"] == pytest.approx(4_954_916.68)
        assert (kfsk["open_price"], kfsk["high_price"], kfsk["low_price"]) == (81.01, 82.0, 81.01)

    def test_a_previous_close_nobody_traded_at(self, uqeq) -> None:
        """The +20% that no feed of executions can produce."""
        assert uqeq["ticker"] == "UQEQ"
        assert uqeq["close_price"] == pytest.approx(30720.0)
        # 30.07 closed at 25 600 on zero volume — carried forward from 29.07.
        assert uqeq["prev_close"] == pytest.approx(25600.0)
        assert uqeq["prev_close_date"] == "20260730"
        assert uqeq["change_percent"] == pytest.approx(20.0)

    def test_the_registry_price_would_have_said_minus_four(self, uqeq) -> None:
        """openinfo's last conclusion for UQEQ is 32 000 (24.07): -4.00%, not +20%."""
        registry_percent = (uqeq["close_price"] - 32000.0) / 32000.0 * 100
        assert registry_percent == pytest.approx(-4.0)
        assert uqeq["change_percent"] != pytest.approx(registry_percent)


class TestASessionASecuritySatOut:
    """A page showing 0 / 0 / 0 dates no session, and must not overwrite one.

    Before a security's first trade of the day its page shows the current session
    as empty — the same shape it shows all day for a security that never trades.
    Attributing that to the latest session would replace a real close with a
    blank one every time the collector runs early.
    """

    def test_no_trade_means_no_dated_quote(self) -> None:
        quote = uq.parse_quote(_page("mxus_untraded"), isin="UZ7012480008")

        assert quote["traded"] is False
        assert quote["trade_date"] is None
        assert quote["quantity"] == 0
        # The close is still known — it is the carried-forward one.
        assert quote["close_price"] == pytest.approx(500.0)

    def test_the_collector_skips_it(self, monkeypatch) -> None:
        monkeypatch.setattr(uq, "fetch_quote",
                            lambda isin, market="STK", session=None:
                            uq.parse_quote(_page("mxus_untraded"), isin=isin))
        assert uq.fetch_session_quotes([("UZ7012480008", "STK")], pace=0) == []


class TestASecurityThatHasGoneQuiet:
    """UTGA last traded on 29.07 and the exchange has carried 116 000 forward ever
    since. Reading only the securities that traded left its board row — and eight
    others — showing an em-dash where uzse.uz publishes a price, because the page's
    *current* session is empty for a quiet security every day.

    The page answers anyway: its header dates the last trade, and its daily history
    prints that session's close, change, quantity and turnover. Captured verbatim on
    2026-08-04.
    """

    @pytest.fixture()
    def utga(self) -> dict:
        return uq.parse_quote(_page("utga_quiet"), isin="UZ7043380003")

    def test_the_current_session_is_empty(self, utga) -> None:
        assert utga["traded"] is False
        assert utga["trade_date"] is None
        # ...but the exchange still states when it last traded, and at what.
        assert utga["last_trade_date"] == "20260729"
        assert utga["last_price"] == pytest.approx(116000.0)

    def test_the_history_carries_the_close_forward_on_zero_volume(self, utga) -> None:
        carried = {h["date"]: h for h in utga["history"]}
        assert carried["20260803"]["quantity"] == 0
        assert carried["20260803"]["close"] == pytest.approx(116000.0)
        assert carried["20260729"]["quantity"] == pytest.approx(3.0)
        assert carried["20260729"]["turnover"] == pytest.approx(348000.0)

    def test_the_settled_row_is_the_session_it_last_traded_in(self, utga) -> None:
        settled = uq.settled_quote(utga)

        assert settled["trade_date"] == "20260729"
        assert settled["traded"] is True
        assert settled["close_price"] == pytest.approx(116000.0)
        assert settled["quantity"] == pytest.approx(3.0)
        assert settled["turnover"] == pytest.approx(348000.0)
        assert settled["change_percent"] == pytest.approx(0.0)
        # A finished session publishes no OHLC; saying nothing keeps whatever the
        # run that watched it live already stored (see bulk_upsert_quotes).
        assert (settled["open_price"], settled["high_price"], settled["low_price"]) == (None,) * 3

    def test_the_collector_takes_it_when_asked_to_settle(self, monkeypatch, utga) -> None:
        monkeypatch.setattr(uq, "fetch_quote",
                            lambda isin, market="STK", session=None: dict(utga))
        monkeypatch.setattr(uq, "fetch_issue_detail",
                            lambda isin, session=None: None)
        outcome: dict[str, int] = {}
        quotes = uq.fetch_session_quotes([("UZ7043380003", "STK")], pace=0,
                                         settle=True, outcome=outcome)

        assert [q["trade_date"] for q in quotes] == ["20260729"]
        assert outcome == {"targets": 1, "unreadable": 0, "idle": 0,
                           "settled": 1, "quoted": 1, "unread": []}

    def test_a_site_that_has_stopped_answering_ends_the_pass(self, monkeypatch) -> None:
        """Retrying keeps a bad minute from becoming a hole in the board; it also
        turns uzse.uz being down into a hundred pages x four attempts x a
        thirty-second timeout, and Railway skips a cron run whose predecessor is
        still going. Five unreadable in a row is the site being down."""
        asked: list[str] = []

        def _dead(isin, market="STK", session=None):
            asked.append(isin)
            return None

        monkeypatch.setattr(uq, "fetch_quote", _dead)
        outcome: dict[str, int] = {}
        quotes = uq.fetch_session_quotes([(f"UZ70000000{i:02d}", "STK") for i in range(40)],
                                         pace=0, outcome=outcome)

        assert quotes == []
        assert len(asked) == 5
        # ...and the securities never asked about are still reported unread, so
        # the caller sees a failed pass rather than a quiet one.
        assert outcome["unreadable"] == 40

    def test_a_security_that_never_traded_still_yields_nothing(self) -> None:
        """MXUS has no last-trade date at all — every history row is carried
        forward at 500 on zero volume. There is no session to publish."""
        assert uq.settled_quote(uq.parse_quote(_page("mxus_untraded"),
                                               isin="UZ7012480008")) is None


class TestTheHeadingIsNotTheSession:
    """ACMT1B2's page heads it "16.07.2026 — 100 000,01": 17.07's price against
    16.07's date. Its history has both sessions and they agree on nothing —
    100 000,01 over 43 units on the 17th, 100 500 over 412 on the 16th. Taking
    the heading's date would publish the wrong one, and the board carries the
    right one only because the store refuses to move a quote backwards.

    The exchange carries a close forward at zero volume, so the newest history
    row that HAS a quantity is the last session traded, and the heading is not
    needed to find it. Captured verbatim on 2026-08-04.
    """

    @pytest.fixture()
    def acmt(self) -> dict:
        return uq.parse_quote(_page("acmt1b2_stale_header"), isin="UZ6058977AB6",
                              market="BND")

    def test_the_heading_disagrees_with_the_history(self, acmt) -> None:
        assert acmt["last_trade_date"] == "20260716"
        assert acmt["last_price"] == pytest.approx(100000.01)   # ...which is the 17th's
        newest = acmt["history"][0]
        assert (newest["date"], newest["close"]) == ("20260717", pytest.approx(100000.01))

    def test_the_history_decides(self, acmt) -> None:
        settled = uq.settled_quote(acmt)

        assert settled["trade_date"] == "20260717"
        assert settled["close_price"] == pytest.approx(100000.01)
        assert settled["quantity"] == pytest.approx(43.0)
        assert settled["turnover"] == pytest.approx(4_300_000.36)
        assert settled["prev_close"] == pytest.approx(100500.0)
        assert settled["change_percent"] == pytest.approx(-0.4975, abs=0.0005)


class TestTheParserRefusesWhatItCannotRead:
    def test_a_page_for_another_security_is_not_ours(self) -> None:
        """uzse.uz answers an unknown ISIN with its default security, not a 404."""
        assert uq.parse_quote(_page("kfsk_traded"), isin="UZ0000000000") is None

    @pytest.mark.parametrize("html", ["", "<html><body>Ошибка</body></html>",
                                      "<table><tr><td>nothing</td></tr></table>"])
    def test_a_page_without_the_tables_yields_nothing(self, html) -> None:
        assert uq.parse_quote(html, isin="UZ7001100005") is None


class TestNumbersAreReadInTheExchangesLocale:
    """"1,234.56" is 1234.56 here — a thousands comma read as a decimal point is
    a 1000x error, and these cells feed price, turnover and market cap."""

    @pytest.mark.parametrize(("cell", "expected"), [
        ("▼\n              6", -6.0),
        ("▲               5,120", 5120.0),
        ("▲                 897.98", 897.98),
        ("0", 0.0),
        ("", None),
    ])
    def test_the_arrow_carries_the_sign(self, cell, expected) -> None:
        assert uq._signed(cell) == (pytest.approx(expected) if expected is not None else None)

    def test_grouped_thousands(self) -> None:
        assert uq._num("4,954,916.68") == pytest.approx(4_954_916.68)
        assert uq._num("100,000,000") == pytest.approx(100_000_000)


class TestTheListOfSplits:
    """«Список сплитов» as the exchange shows it for URTS: 25.11.2024 | 5.0000.

    The markup is rebuilt from the labels a screenshot shows (2026-12-25), around a captured
    page: the table is found by what its header says, so the tags around it do not matter.
    """

    URTS = "UZ7043200003"
    HEAD = "<h4>Список сплитов</h4><table><thead><tr><th>Дата сплита</th><th>Коэффициент сплита</th></tr></thead><tbody>"

    def table(self, *rows):
        return self.HEAD + "".join(f"<tr><td>{d}</td><td>{r}</td></tr>" for d, r in rows) + "</tbody></table>"

    def page(self, extra="", isin=URTS, ticker="URTS"):
        page = _page("uqeq_cards").replace("UZ7042540003", isin).replace(">UQEQ<", f">{ticker}<")
        # Ahead of the daily closes, whose header also starts with «Дата».
        head, tail = page.split("</table>", 1)
        return head + "</table>" + extra + tail

    def test_the_urts_split(self):
        assert uq.parse_splits(self.page(self.table(("25.11.2024", "5.0000"))), self.URTS) == [
            {"date": "2024-11-25", "ratio": 5.0}]

    def test_the_quote_beside_it_is_unchanged(self):
        plain = uq.parse_quote(self.page(), isin=self.URTS)
        split = uq.parse_quote(self.page(self.table(("25.11.2024", "5.0000"))), isin=self.URTS)
        assert plain.pop("splits") is None
        assert split.pop("splits") == [{"date": "2024-11-25", "ratio": 5.0}]
        assert plain == split and plain["close_price"] == 75000

    def test_no_table_is_unknown_and_an_empty_one_is_an_answer(self):
        assert uq.parse_splits(self.page(), self.URTS) is None
        assert uq.parse_splits("", self.URTS) is None
        assert uq.parse_splits(self.page(self.table()), self.URTS) == []

    def test_only_dated_real_coefficients_count_once_and_in_order(self):
        rows = [("25.11.2024", "5.0000"), ("25.11.2024", "5.0000"), ("31.02.2024", "2.0"), ("—", "2.0"),
                ("01.03.2023", "—"), ("02.03.2023", "0"), ("03.03.2023", "1.0000"), ("04.03.2020", "0.1000")]
        assert uq.parse_splits(self.page(self.table(*rows)), self.URTS) == [
            {"date": "2020-03-04", "ratio": 0.1}, {"date": "2024-11-25", "ratio": 5.0}]

    def test_another_securitys_page_is_refused(self):
        other = self.page(self.table(("25.11.2024", "5.0000")), isin="UZ7001100005")
        assert uq.parse_splits(other, self.URTS) is None
        assert uq.parse_splits(self.table(("25.11.2024", "5.0000")), self.URTS) is None

    def test_the_separate_page_of_splits(self, monkeypatch):
        body = f'<a href="/isu_infos/STK?isu_cd={self.URTS}">URTS</a>' + self.table(("25.11.2024", "5.0000"))
        asked = []

        class Session:
            def get(self, url, **kw):
                asked.append((url, kw["params"]["isu_cd"]))
                return type("Page", (), {"text": body, "raise_for_status": lambda self: None})()

        assert uq.fetch_splits(self.URTS, session=Session()) == [{"date": "2024-11-25", "ratio": 5.0}]
        assert asked == [("https://uzse.uz/isu_info_splits/STK", self.URTS)]

    @pytest.mark.parametrize("settle", [True, False])
    def test_a_quiet_security_still_brings_its_splits(self, monkeypatch, settle):
        page = self.page(self.table(("25.11.2024", "5.0000")))
        monkeypatch.setattr(uq, "fetch_quote", lambda isin, market="STK", session=None:
                            uq.parse_quote(page if market == "STK" else _page("ctfb3b2_cards"), isin=isin, market=market))
        monkeypatch.setattr(uq, "fetch_issue_detail", lambda isin, session=None: None)
        splits = {}
        quotes = uq.fetch_session_quotes([(self.URTS, "STK"), ("UZ6059057AB6", "BND")], pace=0, settle=settle, splits=splits)
        assert splits == {self.URTS: {"ticker": "URTS", "items": [{"date": "2024-11-25", "ratio": 5.0}]}}
        assert all("splits" not in q for q in quotes)
