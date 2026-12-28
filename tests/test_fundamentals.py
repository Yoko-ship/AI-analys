"""Statement validation and ISSUER-level multiples (ТЗ v1.2 §7/§8).

The defects pinned here, all reproduced against the live caches first:

  * P/E and P/B divided ONE share class's capitalisation by the WHOLE issuer's
    profit. 17 issuers in the catalog list two classes, so no pair of them could
    agree — KFSK showed 203.6 against KFSKP's 0.19 off one profit.
  * impossible statements were published as numbers: 12 of 68 cached rows fail
    an internal-consistency check (TGPG reports gross profit above revenue AND a
    net loss five times revenue; ALKB's stored profit implies a 3 038 % return
    against its own published 6.54 %).
  * ROE was printed at 10 715.33 % (UTGA/UTGAP, 2023) and 179.26 % (UZMT, 2019)
    and sorted beside real ones.
  * a loss-maker got a negative P/E that sorted as if it were cheap.
  * total market capitalisation summed bonds and dormant listings into one
    headline "market" figure.
"""
from __future__ import annotations

from datetime import date

import pytest

import fundamentals


def stmt(**kw):
    base = {"year": 2025, "quarter": 0, "period_months": 12,
            "revenue": 1000.0, "gross_profit": 400.0, "net_income": 200.0,
            "total_liabilities": 500.0}
    base.update(kw)
    return base


def ratio(**kw):
    base = {"total_equity": 1000.0, "total_assets": 2000.0, "roe": 20.0,
            "roa": 10.0, "net_profit_margin": 20.0, "debt_to_equity": 0.5,
            "period": "2025"}
    base.update(kw)
    return base


def cls(ticker, cap=None, shares=None, preferred=False, name="Acme", price=None):
    # A coherent class by default: capitalisation IS price x shares, so the
    # share-count check passes and tests exercise what they mean to.
    if price is None and cap and shares:
        price = cap / shares
    return {"ticker": ticker, "name": name, "market_cap": cap, "last_price": price,
            "shares_outstanding": shares, "is_preferred": preferred, "type": "stock"}


# ---------------------------------------------------------------------------
# Periods
# ---------------------------------------------------------------------------

class TestPeriods:
    def test_cumulative_quarter_is_not_three_months(self):
        assert fundamentals.period_months({"year": 2026, "quarter": 2}) == 6
        assert fundamentals.period_months({"year": 2026, "quarter": 0}) == 12

    def test_annualise_makes_a_sort_comparable(self):
        assert fundamentals.annualise(300.0, 3) == pytest.approx(1200.0)
        assert fundamentals.annualise(600.0, 6) == pytest.approx(1200.0)
        assert fundamentals.annualise(1200.0, 12) == pytest.approx(1200.0)
        assert fundamentals.annualise(None, 3) is None
        assert fundamentals.annualise(300.0, 0) is None

    def test_parse_period(self):
        assert fundamentals.parse_period("2025") == (2025, 12)
        assert fundamentals.parse_period("2025A") == (2025, 12)
        assert fundamentals.parse_period("2026Q2") == (2026, 6)
        assert fundamentals.parse_period("nonsense") is None

    def test_comparable_period_is_the_latest_everyone_has(self):
        fins = {
            "A": {"year": 2025, "quarter": 0, "period_months": 12},
            "B": {"year": 2026, "quarter": 1, "period_months": 3,
                  "annual": {"year": 2025, "quarter": 0, "net_income": 1}},
        }
        assert fundamentals.comparable_period(fins) == (2025, 12)

    def test_no_shared_period_is_reported_as_none(self):
        fins = {"A": {"year": 2025, "quarter": 0}, "B": {"year": 2019, "quarter": 0}}
        assert fundamentals.comparable_period(fins) is None


# ---------------------------------------------------------------------------
# Statement validation
# ---------------------------------------------------------------------------

class TestValidation:
    def test_a_sound_statement_passes(self):
        got = fundamentals.validate_statement(stmt(), ratio())
        assert got["valid"] is True and got["reasons"] == []

    def test_gross_profit_above_revenue_is_rejected(self):
        got = fundamentals.validate_statement(stmt(gross_profit=-1500.0), ratio())
        assert got["valid"] is False
        assert "gross_gt_revenue" in got["fields"]["gross_profit"]

    def test_net_income_far_above_revenue_is_rejected(self):
        got = fundamentals.validate_statement(stmt(net_income=-3250.0), ratio())
        assert "net_gt_revenue" in got["fields"]["net_income"]

    def test_negative_equity_is_rejected(self):
        got = fundamentals.validate_statement(stmt(), ratio(total_equity=-5.0))
        assert "equity_not_positive" in got["fields"]["total_equity"]

    def test_profit_inconsistent_with_equity_and_published_roe(self):
        """ALKB: a stored profit implying 3 038 % against a reported 6.54 %."""
        got = fundamentals.validate_statement(
            stmt(net_income=30_000.0), ratio(total_equity=1000.0, roe=6.54))
        assert got["valid"] is False
        assert "net_vs_equity_roe" in got["fields"]["net_income"]

    def test_that_check_does_not_fire_across_periods(self):
        """A Q1 profit against an annual ROE differs by four for a healthy issuer."""
        got = fundamentals.validate_statement(
            stmt(year=2026, quarter=1, period_months=3, net_income=50.0),
            ratio(period="2021", roe=25.48))
        assert "net_vs_equity_roe" not in got["fields"].get("net_income", [])

    def test_liabilities_vs_assets_only_within_one_period(self):
        same = fundamentals.validate_statement(
            stmt(total_liabilities=9_000.0), ratio(total_assets=2000.0, period="2025"))
        assert "liab_gt_assets" in same["fields"].get("total_liabilities", [])
        cross = fundamentals.validate_statement(
            stmt(total_liabilities=9_000.0), ratio(total_assets=2000.0, period="2019"))
        assert "total_liabilities" not in cross["fields"]

    def test_missing_statement_is_its_own_status(self):
        got = fundamentals.validate_statement(None, ratio())
        assert got["status"] == fundamentals.STATUS_NO_FINANCIALS

    def test_every_reason_names_the_line_it_came_from(self):
        got = fundamentals.validate_statement(stmt(gross_profit=-1500.0), ratio())
        assert got["findings"] == [{"field": "gross_profit", "code": "gross_gt_revenue",
                                    "reason": "валовая прибыль больше выручки"}]


class TestPeriodAgainstAnnual:
    """The rule that took thirteen of eighty-six rows off the board.

    An interim scaled to twelve months must land near the issuer's own annual —
    it is how a units error in one filing is caught. But the comparison only
    means something between two adjacent years of a business earning a material
    margin, and without those gates it was flagging ordinary recoveries.
    """

    def _interim(self, annual_year=2025, annual_net=1000.0, annual_revenue=1000.0,
                 net_income=50.0, revenue=500.0):
        return fundamentals.validate_statement(
            stmt(year=2026, quarter=2, period_months=6,
                 revenue=revenue, net_income=net_income, gross_profit=None,
                 annual={"year": annual_year, "quarter": 0, "period_months": 12,
                         "revenue": annual_revenue, "net_income": annual_net}),
            ratio(period="2021", roe=None))

    def test_a_tenfold_gap_against_last_year_is_rejected(self):
        got = self._interim()
        assert "period_vs_annual" in got["fields"]["net_income"]

    def test_a_stale_annual_is_not_a_benchmark(self):
        """KSCM's newest annual is 2020; its 2026 half-year is another company."""
        got = self._interim(annual_year=2020)
        assert got["valid"] is True

    def test_a_hairline_base_margin_is_not_a_units_error(self):
        """GRBK earned 0.7 kopeks per soum of 2025 revenue: a real recovery off
        that base multiplies past the limit with every figure correct."""
        got = self._interim(annual_net=2.0)
        assert got["valid"] is True

    def test_a_hairline_current_margin_is_not_one_either(self):
        """UZAS the other way round: this year's profit collapsed to nothing."""
        got = self._interim(net_income=0.5)
        assert got["valid"] is True

    def test_the_parse_error_it_exists_for_still_fails(self):
        """UQEQ: a half-year revenue 400x the annual, profit 3 613x — both sides
        material, the years adjacent, and the numbers impossible."""
        got = self._interim(annual_net=21.6, annual_revenue=249.6,
                            net_income=39_015.0, revenue=98_015.0)
        assert "period_vs_annual" in got["fields"]["net_income"]

    def test_an_unmeasurable_margin_keeps_the_guard(self):
        """No revenue line to judge thinness by: the check is not dropped."""
        got = self._interim(revenue=None, annual_revenue=None)
        assert "period_vs_annual" in got["fields"]["net_income"]


# ---------------------------------------------------------------------------
# Issuers
# ---------------------------------------------------------------------------

class TestIssuerGrouping:
    def test_share_classes_of_one_issuer_group_together(self):
        rows = [cls("AGBA", name="Agrobank"), cls("AGBAP", name="Agrobank", preferred=True)]
        groups = fundamentals.group_by_issuer(rows)
        assert len(groups) == 1
        assert sorted(c["ticker"] for c in next(iter(groups.values()))) == ["AGBA", "AGBAP"]

    def test_legal_form_and_apostrophes_do_not_split_an_issuer(self):
        a = fundamentals.issuer_key({"ticker": "UPOS", "name": "O‘zbekiston pochtasi AJ"})
        b = fundamentals.issuer_key({"ticker": "UPOSP", "name": "O'zbekiston Pochtasi"})
        assert a == b

    def test_a_preferred_class_rejoins_its_ordinary_when_the_names_disagree(self):
        """17 of 32 pairs were stranded: UZTLP alone divided the WHOLE company's
        profit into the preferred float and printed P/E 0,12×."""
        rows = [cls("UZTL", name="O'zbektelekom AK"),
                cls("UZTLP", name="Uzbektelecom privileged", preferred=True)]
        groups = fundamentals.group_by_issuer(rows)
        assert len(groups) == 1
        assert sorted(c["ticker"] for c in next(iter(groups.values()))) == ["UZTL", "UZTLP"]

    def test_a_ticker_ending_in_p_is_not_a_preferred_class(self):
        """The BNGP trap: BNGP is ORDINARY and its preferred is BNGPP. Only the
        source's own flag may join two classes — never the shape of a ticker."""
        rows = [cls("BNG", name="Something else"),
                cls("BNGP", name="Buxoroneftgazparmalash")]
        groups = fundamentals.group_by_issuer(rows)
        assert len(groups) == 2

    def test_an_orphan_preferred_keeps_its_own_group(self):
        rows = [cls("UZINP", name="Uzbekinvest", preferred=True)]
        groups = fundamentals.group_by_issuer(rows)
        assert [c["ticker"] for c in next(iter(groups.values()))] == ["UZINP"]

    def test_bonds_never_enter_an_issuer_group(self):
        rows = [cls("X", name="Acme"), {**cls("XB1", name="Acme"), "type": "bond"}]
        groups = fundamentals.group_by_issuer(rows)
        assert [c["ticker"] for c in next(iter(groups.values()))] == ["X"]


class TestIssuerCapitalisation:
    def test_capitalisation_is_the_sum_over_classes(self):
        got = fundamentals.market_cap_issuer([cls("A", cap=100.0), cls("AP", cap=25.0)])
        assert got["value"] == pytest.approx(125.0) and got["status"] == "ok"

    def test_a_missing_class_makes_the_sum_null_not_partial(self):
        got = fundamentals.market_cap_issuer([cls("A", cap=100.0), cls("AP", cap=None)])
        assert got["value"] is None
        assert got["status"] == "incomplete" and got["missing_classes"] == ["AP"]


# ---------------------------------------------------------------------------
# Multiples — the invariant of §8
# ---------------------------------------------------------------------------

class TestMultiples:
    def _issuer(self, **kw):
        classes = [cls("A", cap=800.0, shares=100.0), cls("AP", cap=200.0, shares=25.0)]
        # roe=None by default: these tests vary net income on purpose, and the
        # profit-vs-published-ROE cross-check would reject the fixture instead of
        # letting the multiple under test be computed.
        rat = {"roe": None}
        rat.update(kw.pop("rat", {}))
        return fundamentals.issuer_multiples(classes, stmt(**kw.pop("fin", {})),
                                             ratio(**rat), kw.pop("earn", None))

    def test_pe_divides_the_issuer_capitalisation(self):
        got = self._issuer()
        # (800 + 200) / 200 = 5, not 800/200 and not 200/200.
        assert got["pe"]["value"] == pytest.approx(5.0)
        assert got["market_cap_issuer"]["value"] == pytest.approx(1000.0)

    def test_both_classes_receive_the_same_multiples(self):
        classes = [cls("A", cap=800.0, shares=100.0), cls("AP", cap=200.0, shares=25.0)]
        a = fundamentals.issuer_multiples(classes, stmt(), ratio())
        b = fundamentals.issuer_multiples(list(reversed(classes)), stmt(), ratio())
        for field in ("pe", "pb", "roe", "roa"):
            assert a[field]["value"] == b[field]["value"]

    def test_a_loss_says_loss_rather_than_a_negative_multiple(self):
        got = self._issuer(fin={"net_income": -50.0, "revenue": 1000.0})
        assert got["pe"]["value"] is None
        assert got["pe"]["status"] == fundamentals.STATUS_LOSS
        assert got["pe"]["computed"] == pytest.approx(-20.0)

    def test_zero_profit_does_not_interrupt_the_other_multiples(self):
        got = self._issuer(fin={"net_income": 0.0})
        assert got["pe"]["value"] is None
        assert got["pe"]["status"] == fundamentals.STATUS_LOSS
        assert got["pe"].get("computed") is None
        assert got["pb"]["value"] == 1.0
        assert got["ps"]["value"] == 1.0
        assert got["net_margin"]["value"] == 0.0

    def test_partial_comparatives_do_not_mix_ttm_profit_and_annual_sales(self):
        got = self._issuer(fin={
            "year": 2026, "quarter": 2, "period_months": 6,
            "net_income": 120.0, "revenue": 600.0, "gross_profit": 250.0,
            "prior": {"year": 2025, "quarter": 2, "net_income": 40.0},
            "annual": {"year": 2025, "net_income": 100.0, "revenue": 900.0},
        })
        assert got["pe"]["value"] == pytest.approx(1000 / 180)
        assert got["ps"]["value"] == pytest.approx(1000 / 900)
        assert got["ps"]["base_period"] == "2025A"
        # Margin can use the complete annual, not TTM profit / annual sales.
        assert got["net_margin"]["value"] == pytest.approx(100 / 900 * 100)
        assert got["net_margin"]["base_period"] == "2025A"
        assert got["checks"]["results"]["v12_ps_pe_margin"] is None

    def test_bank_margin_requires_all_income_components_from_one_period(self):
        got = self._issuer(fin={
            "org_type": "bank", "year": 2026, "quarter": 2, "period_months": 6,
            "net_income": 120.0, "revenue": 600.0, "noninterest_income": 100.0,
            "gross_profit": None,
            "prior": {"year": 2025, "quarter": 2, "net_income": 40.0, "revenue": 300.0},
            "annual": {"year": 2025, "net_income": 100.0, "revenue": 900.0,
                       "noninterest_income": 200.0},
        })
        assert got["net_margin"]["value"] == pytest.approx(100 / 1100 * 100)
        assert got["net_margin"]["base_period"] == "2025A"

    def test_margin_uses_current_period_when_no_complete_common_annual_exists(self):
        got = self._issuer(fin={
            "year": 2026, "quarter": 2, "period_months": 6,
            "net_income": 120.0, "revenue": 600.0, "gross_profit": 250.0,
            "annual": {"year": 2025, "net_income": 100.0},
        })
        assert got["pe"]["base_period"] == "2025A"
        assert got["pe"].get("estimate") is None
        assert got["ps"]["base_period"] == "6М2026"
        assert got["ps"]["estimate"] is True
        assert got["net_margin"]["value"] == 20
        assert got["net_margin"]["base_period"] == "6М2026"
        assert got["net_margin"]["estimate"] is True

    def test_pe_outside_the_range_is_published_with_the_check_flag(self):
        """V15 (ТЗ мультипликаторов): out of range the value is SHOWN, flagged
        «проверить» — hiding it is how KFSK's real P/B 73,86 became a dash."""
        got = self._issuer(fin={"net_income": 1.0})       # P/E = 1000
        assert got["pe"]["value"] == pytest.approx(1000.0)
        assert got["pe"]["status"] == fundamentals.STATUS_OUT_OF_RANGE
        assert got["pe"]["check"] is True

    def test_an_indicator_only_roe_cannot_prove_the_period_return(self):
        """UTGA/UTGAP published 10 715.33 % (2023); UZMT 179.26 % (2019).

        Without a statement the feed cannot prove the numerator, averaging
        method or annualisation. Do not substitute it for the shared return.
        """
        classes = [cls("A", cap=800.0, shares=100.0)]
        got = fundamentals.issuer_multiples(classes, None, ratio(roe=10715.33))
        assert got["roe"]["value"] is None
        assert got["roe"]["status"] == fundamentals.STATUS_NO_FINANCIALS

    def test_a_wildly_published_roe_also_invalidates_the_statement(self):
        """When both exist and disagree by 500x, the ROW is what is in doubt."""
        got = self._issuer(rat={"roe": 10715.33})
        assert got["roe"]["value"] is None
        assert got["roe"]["status"] == fundamentals.STATUS_UNVERIFIED

    def test_a_broken_income_statement_withholds_the_multiples_it_feeds(self):
        got = self._issuer(fin={"gross_profit": -5000.0})
        for field in ("pe", "roe", "roa", "net_margin"):
            assert got[field]["value"] is None
            assert got[field]["status"] == fundamentals.STATUS_UNVERIFIED
            assert got[field]["computed"] is not None
            assert got[field]["reasons"] == ["валовая прибыль больше выручки"]

    def test_validation_keeps_the_computed_negative_pe_visible(self):
        got = self._issuer(fin={"gross_profit": -5000.0, "net_income": -20.0})
        assert got["pe"]["value"] is None
        assert got["pe"]["status"] == fundamentals.STATUS_UNVERIFIED
        assert got["pe"]["computed"] == pytest.approx(-50.0)

    def test_and_leaves_alone_the_ones_it_does_not(self):
        """Book value is built from equity. A P&L that cannot be true says
        nothing about it, and blanking it too was thirteen rows of silence."""
        got = self._issuer(fin={"gross_profit": -5000.0})
        assert got["pb"]["status"] == fundamentals.STATUS_OK
        assert got["pb"]["value"] == pytest.approx(1.0)
        # Капитал/Активы reads only the balance — it stands too.
        assert got["equity_assets"]["status"] == fundamentals.STATUS_OK
        assert got["equity_assets"]["value"] == pytest.approx(50.0)

    def test_a_balance_line_failure_leaves_the_earnings_multiples_standing(self):
        """Долг/Капитал is gone from the storefront (ТЗ мультипликаторов, лист
        06); a liabilities line that cannot be true is still recorded on the
        row's validation, but no served multiple reads it anymore."""
        got = self._issuer(fin={"total_liabilities": 9000.0}, rat={"roe": 20.0})
        assert "liab_gt_assets" in got["validation"]["fields"]["total_liabilities"]
        assert "debt_to_equity" not in got
        assert got["pe"]["value"] == pytest.approx(5.0)
        assert got["roe"]["status"] == fundamentals.STATUS_OK

    def test_negative_equity_withholds_book_value_and_leverage_only(self):
        got = self._issuer(rat={"total_equity": -5.0})
        for field in ("pb", "roe"):
            assert got[field]["status"] == fundamentals.STATUS_NEGATIVE_EQUITY
        # Capital/assets would otherwise emit a made-up negative ratio from a
        # statement the validation has rejected.
        assert got["equity_assets"]["status"] == fundamentals.STATUS_UNVERIFIED
        assert got["pe"]["value"] == pytest.approx(5.0)

    def test_a_capitalisation_that_contradicts_the_price_suppresses_multiples(self):
        """The units error ТЗ §8 saw: a cap a thousand times price x shares."""
        classes = [cls("A", cap=800_000.0, shares=100.0, price=8.0),
                   cls("AP", cap=200.0, shares=25.0, price=8.0)]
        got = fundamentals.issuer_multiples(classes, stmt(), ratio(roe=None))
        assert got["shares_check"]["consistent"] is False
        assert got["shares_check"]["findings"][0]["looks_like_thousands"] is True
        assert got["pe"]["status"] == fundamentals.STATUS_INCONSISTENT
        assert got["pb"]["status"] == fundamentals.STATUS_INCONSISTENT

    def test_classes_of_different_size_are_not_an_error(self):
        """One class holding four times the shares of another is ordinary."""
        classes = [cls("A", cap=800.0, shares=100.0), cls("AP", cap=200.0, shares=25.0)]
        got = fundamentals.issuer_multiples(classes, stmt(), ratio(roe=None))
        assert got["shares_check"]["consistent"] is True
        assert got["pe"]["value"] is not None

    def test_book_value_per_share_uses_every_share_the_issuer_issued(self):
        classes = [cls("A", cap=800.0, shares=100.0), cls("AP", cap=200.0, shares=25.0)]
        got = fundamentals.bvps_issuer(classes, equity=1000.0)
        assert got["value"] == pytest.approx(1000.0 / 125.0)
        assert got["shares_outstanding"] == pytest.approx(125.0)

    def test_book_value_is_null_when_a_class_has_no_share_count(self):
        got = fundamentals.bvps_issuer([cls("A", cap=800.0, shares=None)], equity=1000.0)
        assert got["value"] is None and got["status"] == "no_share_count"

    def test_the_annual_row_names_its_own_period(self):
        got = self._issuer()
        assert got["pe"]["value"] == pytest.approx(5.0)
        assert got["pe"]["base_period"] == "2025A"

    # -- ТЗ мультипликаторов 2026-08-10 ---------------------------------------

    def test_ttm_is_assembled_per_rule_v1(self):
        """TTM = годовая величина + YTD текущего года − YTD прошлого года."""
        got = self._issuer(fin={
            "year": 2026, "quarter": 2, "period_months": 6,
            "net_income": 120.0, "revenue": 600.0, "gross_profit": 250.0,
            "prior": {"year": 2025, "quarter": 2, "period_months": 6, "is_ytd": True,
                      "net_income": 40.0, "revenue": 300.0},
            "annual": {"year": 2025, "quarter": 0, "period_months": 12,
                       "net_income": 100.0, "revenue": 900.0, "gross_profit": 380.0},
        })
        # NI_TTM = 100 + 120 − 40 = 180 → P/E = 1000 / 180.
        assert got["pe"]["value"] == pytest.approx(1000.0 / 180.0)
        # The label spells the whole formula: without the subtracted comparative
        # «2025A + 6М2026» was read as eighteen months of profit.
        assert got["pe"]["base_period"] == "2025A + 6М2026 − 6М2025"
        assert got["pe"].get("estimate") is None
        # P/S over the same TTM revenue: 900 + 600 − 300 = 1200.
        assert got["ps"]["value"] == pytest.approx(1000.0 / 1200.0)
        # Margin over ONE period: 180 / 1200 × 100 = 15 %.
        assert got["net_margin"]["value"] == pytest.approx(15.0)

    def test_a_loss_by_ttm_says_loss_even_when_the_year_was_profitable(self):
        """The UZHM/YGSY case: a profitable FY2025 followed by a losing half."""
        got = self._issuer(fin={
            "year": 2026, "quarter": 2, "period_months": 6,
            "net_income": -50.0, "revenue": 600.0,
            "prior": {"year": 2025, "quarter": 2, "period_months": 6, "is_ytd": True,
                      "net_income": 90.0, "revenue": 300.0},
            "annual": {"year": 2025, "quarter": 0, "period_months": 12,
                       "net_income": 100.0, "revenue": 900.0},
        })
        # NI_TTM = 100 − 50 − 90 = −40 → «убыток», not a number.
        assert got["pe"]["value"] is None
        assert got["pe"]["status"] == fundamentals.STATUS_LOSS

    def test_without_an_annual_the_interim_is_annualised_and_marked(self):
        got = self._issuer(fin={"year": 2026, "quarter": 2, "period_months": 6,
                                "net_income": 100.0, "revenue": 600.0,
                                "annual": None, "prior": None})
        # 6 мес × 2 (лист 10) — published as an estimate, never silently.
        assert got["pe"]["value"] == pytest.approx(1000.0 / 200.0)
        assert got["pe"]["estimate"] is True

    def test_the_filed_balance_beats_the_indicator_feed(self):
        """P/B divides by the LAST FILED balance; ROE/ROA average the period."""
        # Liabilities close the filed balance: 500 + 600 = 1100 (V2 holds).
        got = self._issuer(fin={"total_liabilities": 600.0,
                                "balance": {"equity_start": 300.0, "equity_end": 500.0,
                                            "assets_start": 900.0, "assets_end": 1100.0}})
        assert got["pb"]["value"] == pytest.approx(1000.0 / 500.0)
        assert got["pb"]["balance_source"] == "filing"
        # ROE = 200 / ((300+500)/2) × 100 = 50 %.
        assert got["roe"]["value"] == pytest.approx(50.0)
        assert got["roa"]["value"] == pytest.approx(200.0 / 1000.0 * 100.0)
        assert got["equity_assets"]["value"] == pytest.approx(500.0 / 1100.0 * 100.0)

    def test_a_zero_opening_balance_is_a_gap_not_a_period_mean(self):
        """The UZNF/TRSB/IPKY case: ROE and ROA came out at exactly 2,00×.

        The form leaves «на начало отчетного периода» as a literal 0 rather than
        empty. Averaged against the closing figure that halves the denominator.
        """
        got = self._issuer(fin={"total_liabilities": 600.0,
                                "balance": {"equity_start": 0.0, "equity_end": 500.0,
                                            "assets_start": 0.0, "assets_end": 1100.0}})
        # ROE = 200 / 500 = 40 %, not 200 / 250 = 80 %.
        assert got["roe"]["value"] == pytest.approx(40.0)
        assert got["roa"]["value"] == pytest.approx(200.0 / 1100.0 * 100.0)

    def test_a_negative_opening_balance_still_averages(self):
        """A capital deficit carried into the period IS filed data."""
        got = self._issuer(fin={"total_liabilities": 600.0,
                                "balance": {"equity_start": -100.0, "equity_end": 500.0,
                                            "assets_start": 900.0, "assets_end": 1100.0}})
        assert got["roe"]["value"] == pytest.approx(200.0 / 200.0 * 100.0)

    def test_a_statement_older_than_two_years_is_no_data(self):
        """V4 — the UZMT case: a 2019 balance must not price a 2026 P/B."""
        got = self._issuer(fin={"year": 2022, "quarter": 0})
        for field in ("pe", "pb", "ps", "roe", "roa", "net_margin", "equity_assets"):
            assert got[field]["value"] is None
            assert got[field]["status"] == fundamentals.STATUS_STALE

    def test_an_unrelated_stale_annual_does_not_hide_a_fresh_interim(self):
        """KSCM: a 2021 annual is context, not the base of a 2026 H1 estimate.

        With no FY2025 annual the interim is explicitly annualised.  It must be
        marked as an estimate, but must not be labelled ``stale_period`` merely
        because the old annual remains in the cache.
        """
        got = self._issuer(fin={"year": 2026, "quarter": 2, "period_months": 6,
                                "net_income": 100.0, "revenue": 600.0,
                                "annual": {"year": 2019, "quarter": 0,
                                           "period_months": 12, "net_income": 100.0},
                                "prior": None})
        assert got["pe"]["status"] != fundamentals.STATUS_STALE
        assert got["pe"]["base_period"] == "6М2026"
        assert got["pe"]["estimate"] is True

    def test_a_current_annual_lets_the_quarterly_through(self):
        """BNGP/UZMK file no annual for the year just gone but their last
        complete twelve months is inside the window — they still compute."""
        got = self._issuer(fin={"year": 2026, "quarter": 2, "period_months": 6,
                                "net_income": 100.0, "revenue": 600.0,
                                "annual": {"year": 2024, "quarter": 4,
                                           "period_months": 12, "net_income": 150.0},
                                "prior": None})
        assert got["pe"]["status"] != fundamentals.STATUS_STALE

    def test_an_issuer_that_never_filed_an_annual_answers_for_its_own_row(self):
        got = self._issuer(fin={"year": 2026, "quarter": 2, "period_months": 6,
                                "net_income": 100.0, "revenue": 600.0,
                                "annual": None, "prior": None})
        assert got["pe"]["status"] != fundamentals.STATUS_STALE

    def test_insurer_ps_uses_openinfo_net_insurance_revenue(self):
        """Insurance form line 060 is a real sales denominator, unlike a bank."""
        got = self._issuer(fin={"org_type": "insurance", "revenue": 400.0})
        assert got["ps"]["value"] == pytest.approx(1000.0 / 400.0)
        assert got["ps"]["status"] == fundamentals.STATUS_OK
        assert "строка 060" in got["ps"]["note"]

    def test_a_bank_margin_divides_by_total_income(self):
        """Лист 05: для банков знаменатель — процентные + беспроцентные доходы."""
        got = self._issuer(fin={"org_type": "bank", "gross_profit": None,
                                "revenue": 500.0, "noninterest_income": 300.0,
                                "net_income": 200.0})
        assert got["net_margin"]["value"] == pytest.approx(200.0 / 800.0 * 100.0)
        assert got["net_margin"]["denominator"] == "total_income"
        # ...and a bank shows no P/S at all.
        assert got["ps"]["status"] == fundamentals.STATUS_NOT_APPLICABLE
        assert "P/B, ROE" in got["ps"]["note"]

    def test_an_investment_fund_with_zero_revenue_has_no_ps(self):
        classes = [cls("UZNF", cap=1000.0, shares=100.0)]
        classes[0]["name"] = "O'zbekiston Respublikasi Milliy Investitsiya jamg'armasi"

        got = fundamentals.issuer_multiples(
            classes,
            stmt(revenue=0.0, net_income=100.0),
            ratio(roe=None),
        )

        assert got["ps"]["status"] == fundamentals.STATUS_NOT_APPLICABLE
        assert "инвестиционного фонда" in got["ps"]["note"]

    def test_old_equity_cannot_borrow_a_newer_indicator_period(self):
        """UZNGP's 2020 capital was incorrectly labelled as a 2024 balance."""
        got = fundamentals.issuer_multiples(
            [cls("UZNGP", cap=1000.0, shares=100.0)],
            stmt(year=2024, quarter=0, revenue=None, net_income=None),
            ratio(
                total_equity=5000.0,
                total_assets=0.0,
                period="2024",
                periods={"total_equity": "2020", "total_assets": "2024"},
                roe=7.32,
                roa=5.26,
            ),
            today=date(2026, 9, 22),
        )

        assert got["balance_period"] == "2020"
        for metric in ("pb", "bvps", "roe", "roa", "equity_assets"):
            assert got[metric]["status"] == fundamentals.STATUS_STALE

    def test_a_broken_balance_identity_withholds_the_balance_side(self):
        """V2: капитал + обязательства = активы, допуск 1 %."""
        got = self._issuer(fin={"total_liabilities": 400.0,
                                "balance": {"equity_start": None, "equity_end": 500.0,
                                            "assets_start": None, "assets_end": 1100.0}})
        # 500 + 400 = 900 ≠ 1100 → the filed balance cannot be true.
        assert got["pb"]["status"] == fundamentals.STATUS_UNVERIFIED
        assert got["equity_assets"]["status"] == fundamentals.STATUS_UNVERIFIED
        # The P&L side stands: P/E is untouched by a broken balance.
        assert got["pe"]["value"] == pytest.approx(5.0)

    @pytest.mark.parametrize("assets, stands", [(908.0, True), (900.0, True), (892.0, True), (912.0, False)])
    def test_a_balance_within_one_percent_is_shown_without_a_word(self, assets, stands):
        # ORGS files 6.10 against 6.09, NGQS 72.2 against 72.7 (ТЗ аудитора §5.1).
        got = self._issuer(fin={"total_liabilities": 400.0,
                                "balance": {"equity_start": None, "equity_end": 500.0, "assets_start": None, "assets_end": assets}})
        assert (got["pb"]["status"] != fundamentals.STATUS_UNVERIFIED) is stands

    def test_a_balance_that_moved_is_not_an_arithmetic_error(self):
        """The ТЗ builds P/B on END capital and ROE on the period AVERAGE, so
        читая тождества буквально they fail for every issuer that grew. 45 of 95
        rows carried such a flag; all of them cleared on one denominator."""
        got = self._issuer(fin={"total_liabilities": 600.0,
                                "balance": {"equity_start": 300.0, "equity_end": 500.0,
                                            "assets_start": 900.0, "assets_end": 1100.0}})
        # P/B = 1000/500 = 2,0 on the close; ROE = 200/400 = 50 % on the mean.
        # 2,0 × 50/100 = 1,0 ≠ 2,0 read literally — and yet nothing is wrong.
        assert got["pb"]["value"] == pytest.approx(2.0)
        assert got["roe"]["value"] == pytest.approx(50.0)
        assert got["checks"]["flags"] == []

    def test_the_regression_identities_flag_but_never_hide(self):
        got = self._issuer(fin={"total_liabilities": 1000.0,
                                "balance": {"equity_start": 1000.0, "equity_end": 1000.0,
                                            "assets_start": 2000.0, "assets_end": 2000.0}})
        # pe=5, roe=20 → pe×roe/100 = 1.0 = pb; roe×ea/100 = 10 = roa.
        checks = got["checks"]["results"]
        assert checks["v11_pe_roe_pb"] is True
        assert checks["v14_roe_ea_roa"] is True
        assert got["checks"]["flags"] == []


# ---------------------------------------------------------------------------
# Market capitalisation
# ---------------------------------------------------------------------------

class TestMarketCapitalisation:
    def test_bonds_and_dormant_listings_are_excluded_and_reported(self):
        board = [
            {"ticker": "A", "market_cap": 100.0, "type": "stock"},
            {"ticker": "B", "market_cap": 50.0, "type": "bond"},
            {"ticker": "C", "market_cap": 30.0, "type": "stock", "inactive": True},
        ]
        got = fundamentals.market_capitalisation(board)
        assert got["value"] == pytest.approx(100.0)
        assert got["instruments"] == 1
        assert got["excluded"]["bonds"]["amount"] == pytest.approx(50.0)
        assert got["excluded"]["inactive_listings"]["amount"] == pytest.approx(30.0)

    def test_absent_capitalisation_is_not_counted_as_zero(self):
        board = [{"ticker": "A", "market_cap": None, "type": "stock"}]
        got = fundamentals.market_capitalisation(board)
        assert got["value"] == 0.0 and got["instruments"] == 0
