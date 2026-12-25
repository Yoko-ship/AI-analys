"""Price back-adjustment across splits and bonus issues (corporate_actions.py).

The numbers below are the real filings. Each ratio was confirmed against the share count
uzse.uz reports today, which equals the registered emissions summed exactly — so a change
to the table that breaks these totals is a change that would put the chart back into two
different units.
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from corporate_actions import (  # noqa: E402
    CORPORATE_ACTIONS,
    actions_for,
    adjust_history,
    current_par,
    resolve_ticker,
)


def point(date: str, close: float, **extra):
    return {"date": date, "open": close, "high": close, "low": close, "close": close,
            "trading_volume": 100.0, "trading_value": close * 100.0, **extra}


def test_alskom_three_fold_cliff_closes():
    """ALSM's April 1 495 and October 897 are the same stock; only the unit differed."""
    points, applied = adjust_history(
        [point("2025-04-03", 1495.0), point("2025-10-07", 897.0)], "ALSM")
    assert points[0]["close"] == pytest.approx(1495.0 / 3, rel=1e-6)
    assert points[1]["close"] == 897.0  # after both events — untouched
    assert [a["kind"] for a in applied] == ["split", "bonus"]
    assert all(a["points"] == 1 for a in applied)


def test_every_quoted_field_moves_together():
    raw = {"date": "2024-01-10", "open": 90.0, "high": 100.0, "low": 80.0,
           "close": 95.0, "change": -5.0, "trading_volume": 1000.0, "trading_value": 95000.0}
    (adjusted,), _ = adjust_history([raw], "ALKB")
    for field in ("open", "high", "low", "close", "change"):
        assert adjusted[field] == pytest.approx(raw[field] / 205, rel=1e-6)
    # Volume and turnover are quoted in shares and sums, not per share: left as printed.
    assert adjusted["trading_volume"] == 1000.0
    assert adjusted["trading_value"] == 95000.0
    assert raw["close"] == 95.0  # the caller's list is never mutated


def test_series_that_starts_after_the_event_is_untouched():
    """KASUP only resumed trading in 2025 — nothing to restate, and nothing to explain."""
    points, applied = adjust_history(
        [point("2025-11-03", 0.03), point("2026-02-02", 0.25)], "KASUP")
    assert [p["close"] for p in points] == [0.03, 0.25]
    assert applied == []


def test_ticker_without_actions_passes_through():
    points, applied = adjust_history([point("2020-01-02", 12.5)], "IPTB")
    assert points[0]["close"] == 12.5
    assert applied == []
    assert actions_for("IPTB") == ()


def test_dateless_point_is_left_raw():
    """A point that cannot be placed either side of the event stays as the feed sent it."""
    points, applied = adjust_history(
        [{"date": None, "close": 1495.0}, point("2025-04-03", 1495.0)], "ALSM")
    assert points[0]["close"] == 1495.0
    assert points[1]["close"] == pytest.approx(1495.0 / 3, rel=1e-6)
    assert all(a["points"] == 1 for a in applied)


def test_isin_resolves_when_the_feed_omits_the_ticker():
    assert resolve_ticker(None, "uz7045320007") == "ALSM"
    assert resolve_ticker("", "UZ7044760005") == "ALKB"
    assert resolve_ticker(None, "UZ7000000000") is None
    points, applied = adjust_history([point("2021-01-05", 10.0)], None, "UZ7038380000")
    assert points[0]["close"] == pytest.approx(0.5)  # 10-for-1, then one free share per share
    assert [a["kind"] for a in applied] == ["split", "bonus"]


def test_verified_current_par_replaces_stale_aloqabank_registry_value():
    assert current_par("ALKB", 100_000) == 1.0
    assert current_par("alkbp", 121) == 1.0


def test_current_par_preserves_other_valid_registry_values():
    assert current_par("SQBN", 19) == 19.0
    assert current_par("SQBN", 0) is None


@pytest.mark.parametrize("ticker,expected", [
    ("ALSM", 3.0), ("ALSMP", 3.0),      # 2× redenomination then 1.5× out of own funds
    ("ALKB", 205.0), ("ALKBP", 205.0),  # 121× then 84 free shares per 121 held
    ("CBSK", 20.0), ("KASU", 100.0), ("KASUP", 100.0),
    # Free shares out of the issuer's own profit, per share held: Hamkorbank 2 then 1,
    # the commodity exchange 4, Uzmetkombinat 10, Uzbektelecom 2, the rest 1.
    ("HMKB", 6.0), ("HMKBP", 6.0), ("URTS", 5.0), ("UZMK", 11.0), ("UZMKP", 11.0), ("UZTL", 3.0), ("UZTLP", 3.0),
    ("TRSB", 2.0), ("TRSBP", 2.0), ("AGMKP", 4.0), ("KFSK", 2.0), ("KFSKP", 2.0), ("UNVB", 2.0),
])
def test_cumulative_ratio_matches_the_registered_share_counts(ticker, expected):
    cumulative = 1.0
    for action in CORPORATE_ACTIONS[ticker]:
        cumulative *= action.ratio
    assert cumulative == pytest.approx(expected, rel=1e-9)


@pytest.mark.parametrize("ticker,before,after", [
    # The last trade on the old share count and the first on the new one, as printed.
    ("HMKB", ("2023-08-11", 162.0), ("2023-08-22", 58.0)), ("HMKBP", ("2023-08-11", 150.0), ("2023-08-22", 58.0)),
    ("HMKB", ("2024-02-07", 61.0), ("2024-02-15", 32.23)), ("HMKBP", ("2024-02-07", 58.79), ("2024-02-15", 30.71)),
    ("URTS", ("2024-11-18", 15399.0), ("2024-11-26", 3175.0)), ("UZTL", ("2026-04-20", 5760.0), ("2026-04-21", 2880.0)),
    ("UZTLP", ("2026-04-20", 5000.0), ("2026-04-21", 2439.99)), ("CBSK", ("2025-05-21", 3.57), ("2025-05-28", 2.14)),
    ("TRSB", ("2026-08-24", 16500.0), ("2026-08-25", 9789.0)), ("AGMKP", ("2021-11-26", 15000.0), ("2021-11-29", 9701.0)), ("AGMKP", ("2022-02-17", 19000.0), ("2022-02-25", 11510.0)),
    ("KFSK", ("2023-09-15", 209.0), ("2023-09-18", 169.5)), ("UZMK", ("2022-04-21", 76544.0), ("2022-04-22", 15002.0)),
    ("UZMKP", ("2022-04-20", 36039.62), ("2022-04-22", 4800.0))])
def test_a_free_issue_is_not_read_as_a_crash(ticker, before, after):
    """Hamkorbank's February 2024 issue halved the quote and stood in the stored series as a
    49% loss. The holder had twice the shares."""
    points, applied = adjust_history([point(*before), point(*after)], ticker)
    assert after[0] in [a["ex_date"] for a in applied]
    # No holder lost what the exchange cannot print in a day: its limit is a fifth.
    assert points[1]["close"] / points[0]["close"] > 0.8


@pytest.mark.parametrize("ticker", ["ALKB", "BRBN", "MCBA", "AGBA", "DORI", "UZAL", "PLST", "KFSK"])
def test_a_paid_issue_is_not_an_action(ticker):
    """Shares sold for money or property change what the company owns, so the price is left."""
    paid = {"ALKB": "2025-06", "BRBN": "2024-10", "MCBA": "2025-05", "AGBA": "2022-01", "DORI": "2024-10",
            "UZAL": "2025-04", "PLST": "2025-07", "KFSK": "2024-04"}[ticker]
    assert not [a for a in actions_for(ticker) if a.ex_date.startswith(paid)]


def test_every_action_is_found_by_its_isin():
    from corporate_actions import ISIN_TICKERS
    assert set(ISIN_TICKERS.values()) == set(CORPORATE_ACTIONS)


def test_actions_are_ordered_and_well_formed():
    for ticker, actions in CORPORATE_ACTIONS.items():
        dates = [a.ex_date for a in actions]
        assert dates == sorted(dates), ticker
        for action in actions:
            assert action.ratio > 1, ticker          # every event adds shares
            assert action.kind in {"split", "bonus"}, ticker
            assert action.source.startswith("https://"), ticker


class TestTheStoredDailyCloseSeries:
    """The same restatement, on the shape `catalog_quote_history` keeps.

    That store dates its sessions YYYYMMDD and names the price `close_price`, and
    it is what the market board's period changes, every sparkline and the Quick
    Compare peer lines are drawn from. It was NOT adjusted: a window spanning
    ALSM's 2025 recapitalisation reported a 40 % collapse to a holder who had in
    fact gained, and the sparkline drew the same cliff the price chart had already
    been taught to remove.
    """

    def test_a_stored_row_is_restated_like_a_chart_point(self):
        rows = [{"trade_date": "20250403", "close_price": 1495.0},
                {"trade_date": "20251007", "close_price": 897.0}]

        adjusted, applied = adjust_history(rows, "ALSM", date_key="trade_date",
                                           price_fields=("close_price",))

        assert adjusted[0]["close_price"] == pytest.approx(1495.0 / 3, rel=1e-6)
        assert adjusted[1]["close_price"] == 897.0
        assert [a["kind"] for a in applied] == ["split", "bonus"]

    def test_the_two_date_shapes_place_a_point_the_same_way(self):
        """A digit-only date must not compare as greater than every ISO one.

        «20250926» > «2025-04-03» as strings, so an unnormalised comparison finds
        no point before the event and silently rescales nothing — the failure mode
        with no symptom.
        """
        iso, _ = adjust_history([{"date": "2025-04-03", "close": 1495.0}], "ALSM")
        stored, _ = adjust_history([{"trade_date": "20250403", "close_price": 1495.0}],
                                    "ALSM", date_key="trade_date",
                                    price_fields=("close_price",))

        assert iso[0]["close"] == pytest.approx(stored[0]["close_price"], rel=1e-9)

    def test_a_security_with_no_action_comes_back_untouched(self):
        rows = [{"trade_date": "20240110", "close_price": 500.0}]

        adjusted, applied = adjust_history(rows, "IPTB", date_key="trade_date",
                                           price_fields=("close_price",))

        assert adjusted == rows and applied == []

    def test_the_isin_finds_the_action_when_the_ticker_is_absent(self):
        rows = [{"trade_date": "20250403", "close_price": 1495.0}]

        adjusted, applied = adjust_history(rows, None, "UZ7045320007",
                                           date_key="trade_date",
                                           price_fields=("close_price",))

        assert adjusted[0]["close_price"] == pytest.approx(1495.0 / 3, rel=1e-6)
        assert len(applied) == 2
