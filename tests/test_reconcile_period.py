"""Which openinfo filing the reconciler serves, and what period it calls it.

The regression this pins is seasonal and silent. Uzbek issuers file the first
quarter in late April and the *previous* year's annual in July, so for half the
year the newest-published filing is the oldest period on file. Selecting by
publication date therefore overwrote Q1 2026 with FY2025 every summer:

    Agrobank    FY2025 annual filed 13.07.2026   liabilities 89 822 254 380 тыс.
                2026 Q1 filed 23.04.2026         liabilities 97 442 300 703 тыс.

and the site served the annual under a row whose figures were meant to be current.
Two further defects fall out of the same place and are pinned here too: annuals
openinfo signs with a year-end that has not happened ("2026 Q4" on the board in
July 2026), and the two-column NSBU form 2, whose loss column was read as profit.
"""
from __future__ import annotations

import catalogue.periods as catalogue_periods

import datetime as dt

import pytest

import openinfo_reconcile as orc

TODAY = dt.date(2026, 7, 25)


# --------------------------------------------------------------------------- #
# period derivation
# --------------------------------------------------------------------------- #
class TestPeriodFromStamp:
    def test_a_clean_quarterly_stamp_is_taken_as_is(self) -> None:
        assert orc.period_year_quarter("2026-03-31", "quarter", today=TODAY,
                                       pub_date="2026-04-23T10:00:00") == (2026, 1)

    def test_a_clean_annual_stamp_is_taken_as_is(self) -> None:
        assert orc.period_year_quarter("2025-12-31", "annual", today=TODAY,
                                       pub_date="2026-07-13T14:49:44") == (2025, 0)

    def test_filing_day_without_explicit_quarter_is_unresolved(self) -> None:
        assert orc.period_year_quarter("2026-04-27", "quarter", today=TODAY,
                                       pub_date="2026-05-13T14:33:04") == (None, None)

    def test_future_annual_is_unresolved_without_document_evidence(self) -> None:
        assert orc.period_year_quarter("2026-12-31", "annual", today=TODAY,
                                       pub_date="2026-06-29T16:08:22") == (None, None)

    def test_annual_filing_day_does_not_supply_a_fiscal_year(self) -> None:
        assert orc.period_year_quarter("2025-06-26", "annual", today=TODAY,
                                       pub_date="2025-06-26T14:16:37") == (None, None)

    def test_a_late_filed_annual_keeps_its_own_older_year(self) -> None:
        # Filing late is normal and says nothing about the period — only a stamp
        # LATER than the filing can be wrong.
        assert orc.period_year_quarter("2023-12-31", "annual", today=TODAY,
                                       pub_date="2026-07-24T00:00:00") == (2023, 0)

    def test_no_stamp_is_no_period(self) -> None:
        assert orc.period_year_quarter(None, "annual", today=TODAY) == (None, None)
        assert orc.period_year_quarter("", "quarter", today=TODAY) == (None, None)

    def test_future_annual_without_publication_is_unresolved(self) -> None:
        assert orc.period_year_quarter("2026-12-31", "annual", today=TODAY,
                                       pub_date=None) == (None, None)

    @pytest.mark.parametrize(("stamp", "expected"), [
        ("2026-01-15", (None, None)), ("2026-03-31", (2026, 1)),
        ("2026-04-01", (None, None)), ("2026-06-30", (2026, 2)),
        ("2026-09-30", (2026, 3)), ("2026-12-31", (2026, 4)),
    ])
    def test_only_an_exact_quarter_end_identifies_an_unlabelled_quarter(self, stamp, expected) -> None:
        # A year-end publication permits every completed quarter in this year.
        assert orc.period_year_quarter(stamp, "quarter", today=dt.date(2027, 6, 1),
                                       pub_date="2026-12-31T00:00:00") == expected


class TestPeriodFromQuarterNo:
    def test_a_late_half_year_stamped_inside_q3_is_still_the_half_year(self) -> None:
        # Qizilqumsement: the Excel header says "Период квартала: 2", the JSON
        # says quarter_no=5, and the stamp 2026-07-27 alone reads as Q3 because
        # the filing (2026-10-09) came after Q3 had closed.
        assert orc.period_year_quarter("2026-07-27", "quarter", today=dt.date(2026, 10, 12),
                                       pub_date="2026-10-09T16:32:28",
                                       quarter_no="5") == (2026, 2)

    def test_a_q3_refiling_stamped_on_the_first_day_of_q4_is_q3(self) -> None:
        # Qizilqumsement refiled 9M 2024 on 2025-03-06, stamped 2024-10-01.
        assert orc.period_year_quarter("2024-10-01", "quarter", today=TODAY,
                                       pub_date="2025-03-06T00:00:00",
                                       quarter_no="7") == (2024, 3)

    def test_q4_stamp_in_new_year_does_not_guess_previous_year(self) -> None:
        assert orc.period_year_quarter("2021-02-02", "quarter", today=TODAY,
                                       pub_date="2021-02-02T00:00:00",
                                       quarter_no="10") == (None, None)

    @pytest.mark.parametrize(("quarter_no", "expected"), [
        ("2", (2026, 1)), ("5", (2026, 2)), (7, (2026, 3)), ("10", (2026, 4)),
    ])
    def test_every_known_code_names_its_quarter(self, quarter_no, expected) -> None:
        assert orc.period_year_quarter("2026-12-31", "quarter", today=dt.date(2027, 6, 1),
                                       pub_date="2027-01-20T00:00:00",
                                       quarter_no=quarter_no) == expected

    def test_unknown_code_and_non_period_end_are_unresolved(self) -> None:
        assert orc.period_year_quarter("2026-04-27", "quarter", today=TODAY,
                                       pub_date="2026-05-13T14:33:04",
                                       quarter_no="99") == (None, None)

    def test_an_annual_ignores_the_code(self) -> None:
        assert orc.period_year_quarter("2025-12-31", "annual", today=TODAY,
                                       pub_date="2026-07-13T14:49:44",
                                       quarter_no="5") == (2025, 0)


class TestPeriodRank:
    def test_an_annual_outranks_its_own_fourth_quarter(self) -> None:
        assert orc.period_rank(2025, 0) > orc.period_rank(2025, 4)

    def test_any_quarter_of_the_next_year_outranks_an_annual(self) -> None:
        # The whole bug in one assertion.
        assert orc.period_rank(2026, 1) > orc.period_rank(2025, 0)

    def test_it_matches_the_read_paths_sql_ranking(self) -> None:
        import reports_catalog as rc
        import catalogue.periods as catalogue_periods

        for year, quarter in ((2025, 0), (2025, 1), (2025, 4), (2026, 1), (2026, 3)):
            period = str(year) if not quarter else f"{year}Q{quarter}"
            y, k = catalogue_periods._period_key(period)
            assert orc.period_rank(year, quarter) == y * 10 + k

    def test_an_underivable_period_ranks_below_everything(self) -> None:
        assert orc.period_rank(None, None) < orc.period_rank(1990, 1)


class TestPeriodMonths:
    @pytest.mark.parametrize(("quarter", "months"), [(0, 12), (1, 3), (2, 6), (3, 9), (4, 12)])
    def test_quarters_are_cumulative_from_january(self, quarter, months) -> None:
        assert orc.period_months(2026, quarter) == months


# --------------------------------------------------------------------------- #
# form reading
# --------------------------------------------------------------------------- #
class TestProfitAndLossSign:
    """NSBU form 2 (jsc/insurance) has a "прибыль" column and an "убыток" column,
    both holding unsigned magnitudes. Reading "the first non-zero, keeping its
    stored sign" published every loss as a profit of the same size.

    The pair that carries the REPORTING period is value3/value4 — see
    ``pl_value`` and tests/test_prior_period.py for the chronology that settles
    it. value1/value2 is the prior-year comparative."""

    def test_a_profit_sits_in_the_profit_column(self) -> None:
        assert orc.pl_value({"value3": "527145.00", "value4": "0.00"}) == 527145.0

    def test_a_loss_sits_in_the_loss_column_and_is_negative(self) -> None:
        # Qizilqumsement Q1 2026: a 64.2 bn loss, served as a 64.2 bn profit.
        assert orc.pl_value({"value3": "0.00", "value4": "64238084.00"}) == -64238084.0

    def test_a_zero_line_is_zero_not_missing(self) -> None:
        assert orc.pl_value({"value3": "0.00", "value4": "0.00"}) == 0.0

    def test_an_absent_row_is_missing(self) -> None:
        assert orc.pl_value(None) is None

    def test_the_prior_year_columns_are_never_read_as_this_period(self) -> None:
        # value1/value2 is the comparative pair — reading it as the reporting
        # period is exactly the year-stale board this replaced.
        assert orc.pl_value({"value3": "0.00", "value4": "0.00",
                             "value1": "999.00", "value2": "0.00"}) == 0.0

    def test_a_single_column_form_keeps_its_own_sign(self) -> None:
        # Banks and microfinance organisations publish one signed column.
        assert orc.pl_value({"value": "-275224.94"}) == -275224.94
        assert orc.pl_value({"value": "35928852.00"}) == 35928852.0


# --------------------------------------------------------------------------- #
# which balance-sheet line each figure comes from
# --------------------------------------------------------------------------- #
def _bal(tnum: str, title: str, end: str, begin: str = "0.00") -> dict:
    return {"tnum": tnum, "title": title, "value1": begin, "value2": end}


def _jsc_balance(rows: list[dict]) -> dict:
    return {"org_type": "jsc", "reporting_year": "2026-06-30",
            "financial_results_report": [], "balance_sheet_report": rows}


class TestWhichLineTheBoardServes:
    """«Наличность в кассе» is the «Денежные средства, всего» roll-up and «Общие
    обязательства» the published subtotal — both found by their wording, never by
    the line number, so the jsc form (стр.320) and the insurance one (стр.410)
    read alike."""

    def test_cash_is_the_roll_up_not_the_settlement_account(self) -> None:
        # CBSK 2026 Q3: 5 159 180 in cash altogether, nearly all of it in the till
        # (5000), with the settlement account (5100) at nought. The board served
        # that nought as the company's cash.
        m = orc.extract_metrics(_jsc_balance([
            _bal("320", "Денежные средства, всего (стр.330+340+350+360), в том числе:",
                 "5159180.00", "190894.00"),
            _bal("330", "Денежные средства в кассе (5000)", "5154302.00", "185325.00"),
            _bal("340", "Денежные средства на расчетном счете (5100)", "0.00"),
            _bal("350", "Денежные средства а иностранной валюте (5200)", "0.00"),
            _bal("360", "Денежные средства и эквиваленты (5500, 5800, 5700)",
                 "4878.00", "5569.00"),
        ]))
        assert m["cash"] == 5_159_180.0

    def test_fx_and_equivalents_count_as_cash(self) -> None:
        # MIQE 2026 Q3: every sum of it in equivalents, the settlement account empty.
        m = orc.extract_metrics(_jsc_balance([
            _bal("320", "Денежные средства, всего (стр.330+340+350+360), в том числе:",
                 "225385.00", "2962020.00"),
            _bal("330", "Денежные средства в кассе (5000)", "0.00"),
            _bal("340", "Денежные средства на расчетном счете (5100)", "0.00", "18300.00"),
            _bal("350", "Денежные средства а иностранной валюте (5200)", "0.00"),
            _bal("360", "Денежные средства и эквиваленты (5500, 5800, 5700)",
                 "225385.00", "2943720.00"),
        ]))
        assert m["cash"] == 225_385.0

    def test_the_insurance_roll_up_is_read_by_its_wording(self) -> None:
        # Same line on the insurance form under another number (стр.410).
        detail = _jsc_balance([
            _bal("410", "Денежные средства, всего (стр. 420+430+440+450), в том числе:",
                 "51775633.00"),
            _bal("430", "Денежные средства на расчетном счете (5100)", "34405159.00"),
        ])
        detail["org_type"] = "insurance"
        assert orc.extract_metrics(detail)["cash"] == 51_775_633.0

    def test_an_unfilled_roll_up_is_rebuilt_from_its_accounts(self) -> None:
        # Openinfo jsc report 19239 (2026 Q3): the issuer filled every account and
        # left «Денежные средства, всего» at nought for the period end. The
        # opening 1 370 014 beside it is a sum the company no longer reports.
        m = orc.extract_metrics(_jsc_balance([
            _bal("320", "Денежные средства, всего (стр.330+340+350+360), в том числе:",
                 "0.00", "1370014.00"),
            _bal("330", "Денежные средства в кассе (5000)", "43.00", "7.00"),
            _bal("340", "Денежные средства на расчетном счете (5100)", "598064.00", "45707.00"),
            _bal("350", "Денежные средства в иностранной валюте (5200)", "139147.00"),
            _bal("360", "Прочие денежные средства и эквиваленты (5500, 5600, 5700)",
                 "1059431.00", "1324300.00"),
        ]))
        assert m["cash"] == 1_796_685.0

    def test_a_roll_up_with_no_breakdown_at_all_stands(self) -> None:
        # AGMK 2026 Q2: 688 238 787 in cash and not one account under it filled in.
        m = orc.extract_metrics(_jsc_balance([
            _bal("320", "Денежные средства, всего (стр.330+340+350+360), в том числе:",
                 "688238787.00"),
            _bal("330", "Денежные средства в кассе (5000)", "0.00"),
            _bal("340", "Денежные средства на расчетном счете (5100)", "0.00"),
            _bal("350", "Денежные средства в иностранной валюте (5200)", "0.00"),
            _bal("360", "Денежные средства и эквиваленты (5500, 5800, 5700)", "0.00"),
        ]))
        assert m["cash"] == 688_238_787.0

    def test_a_company_with_no_cash_at_all_reads_zero(self) -> None:
        # A roll-up and every account at nought for the period end is a real
        # position; the opening balance beside it must not stand in.
        m = orc.extract_metrics(_jsc_balance([
            _bal("320", "Денежные средства, всего (стр.330+340+350+360)", "0.00", "27377071.98"),
            _bal("340", "Денежные средства на расчетном счете (5100)", "0.00", "27377071.98"),
            _bal("600", "Текущие обязательства, всего (стр.610+630)", "1.00", "1.00"),
        ]))
        assert m["cash"] == 0.0

    def test_liabilities_come_from_the_published_subtotal(self) -> None:
        # BIOK 2026 Q2: стр.490 ends at 0 after a 9 000 000 repayment, so re-adding
        # the parts (with the opening balance standing in for the zero) put 42%
        # more debt on the board than the issuer's own subtotal states. Assets
        # 147 193 844 − equity 125 869 282 = 21 324 562 confirms the subtotal.
        m = orc.extract_metrics(_jsc_balance([
            _bal("490", "Долгосрочные обязательства, всего (стр.500+520)", "0.00", "9000000.00"),
            _bal("600", "Текущие обязательства, всего (стр.610+630)", "21324562.00"),
            _bal("770", "ИТОГО ПО II РАЗДЕЛУ (стр. 490+600)", "21324562.00"),
        ]))
        assert m["total_liabilities"] == 21_324_562.0

    def test_the_insurance_subtotal_is_found_through_its_spacing(self) -> None:
        # Alskom: «Итого по разделу III (стр. 730 + 930)» — same line, spaced out,
        # and numbered differently from the jsc form.
        detail = _jsc_balance([
            _bal("730", "Долгосрочные обязательства, всего (стр. 740 + 750)", "588919.95"),
            _bal("930", "Текущие обязательства, всего (стр. 940+950)", "55560337.20"),
            _bal("1190", "Итого по разделу III (стр. 730 + 930)", "56149257.14"),
        ])
        detail["org_type"] = "insurance"
        metrics = orc.extract_metrics(detail)
        assert metrics["other_liabilities"] == 56_149_257.14
        # This abbreviated fixture has no reserve section, so it cannot state
        # the insurer's complete liabilities.
        assert metrics["total_liabilities"] is None

    def test_the_asset_side_subtotal_is_never_mistaken_for_it(self) -> None:
        # Both forms print «ИТОГО ПО РАЗДЕЛУ II» on the asset side too, which is
        # why the subtotal is matched on the line numbers it sums, not its wording.
        m = orc.extract_metrics(_jsc_balance([
            _bal("390", "ИТОГО ПО РАЗДЕЛУ II (стр. 140+190+200+210+320+370+380)", "4570266623.00"),
            _bal("490", "Долгосрочные обязательства, всего (стр.500+520)", "5468406669.00"),
            _bal("600", "Текущие обязательства, всего (стр.610+630)", "2896064498.00"),
            _bal("770", "ИТОГО ПО II РАЗДЕЛУ (стр. 490+600)", "8364471166.00"),
        ]))
        assert m["total_liabilities"] == 8_364_471_166.0

    def test_without_a_subtotal_the_parts_are_added_up(self) -> None:
        m = orc.extract_metrics(_jsc_balance([
            _bal("490", "Долгосрочные обязательства, всего (стр.500+520)", "1000.00"),
            _bal("600", "Текущие обязательства, всего (стр.610+630)", "250.00"),
        ]))
        assert m["total_liabilities"] == 1250.0

    def test_a_bank_keeps_its_own_two_lines(self) -> None:
        # The bank form has no settlement-account line and no «разделы» at all.
        detail = {"org_type": "bank", "reporting_year": "2026-06-30",
                  "financial_results_report": [],
                  "balance_sheet_report": [
                      {"title": "Кассовая наличность и другие платежные документы",
                       "value1": "2611622842.00", "value2": "2455155322.00"},
                      {"title": "Итого обязательств",
                       "value1": "97442300703.00", "value2": "104560786862.00"},
                  ]}
        m = orc.extract_metrics(detail)
        assert m["cash"] == 2_455_155_322.0
        assert m["total_liabilities"] == 104_560_786_862.0

    def test_a_filing_that_only_filled_the_opening_column_still_reads(self) -> None:
        # Some quarter forms leave the whole value2 column at zero and carry the
        # period end in value1. The column is chosen once for the statement, so
        # this still reads — what it must not do is choose per row.
        m = orc.extract_metrics(_jsc_balance([
            _bal("320", "Денежные средства, всего (стр.330+340+350+360)", "0.00", "123.00"),
            _bal("340", "Денежные средства на расчетном счете (5100)", "0.00", "123.00"),
            _bal("490", "Долгосрочные обязательства, всего (стр.500)", "0.00", "400.00"),
            _bal("600", "Текущие обязательства, всего (стр.610)", "0.00", "600.00"),
            _bal("770", "ИТОГО ПО II РАЗДЕЛУ (стр. 490+600)", "0.00", "1000.00"),
        ]))
        assert (m["cash"], m["total_liabilities"]) == (123.0, 1000.0)


# --------------------------------------------------------------------------- #
# report selection
# --------------------------------------------------------------------------- #
def _jsc_detail(reporting_year: str, revenue: float, net: float,
                liabilities: float = 1000.0, cash: float = 50.0, ticker: str = "AAA") -> dict:
    """A jsc quarter/annual detail carrying one revenue and one net-profit line.

    The balance sheet keeps the shape the form actually has: cash split into the
    roll-up (стр.320) and the settlement account under it (стр.340), obligations
    split into the two parts and the subtotal that sums them (стр.770). `cash` is
    the settlement account, with 7 more in FX under the roll-up when it is not
    nought; `liabilities` is the subtotal the board serves.
    """
    def pair(value: float) -> dict:
        # value3/value4 is the reporting period; value1/value2 the comparative.
        return ({"value3": f"{value:.2f}", "value4": "0.00"} if value >= 0
                else {"value3": "0.00", "value4": f"{-value:.2f}"})

    def bal(tnum: str, title: str, end: float, begin: float = 0.0) -> dict:
        return {"tnum": tnum, "title": title,
                "value1": f"{begin:.2f}", "value2": f"{end:.2f}"}

    return {
        "org_type": "jsc",
        "reporting_year": reporting_year,
        "organization_ticket_name": ticker,
        "financial_results_report": [
            {"tnum": "010", "title": "Чистая выручка от реализации продукции", **pair(revenue)},
            {"tnum": "270", "title": "Чистая прибыль (убыток) отчетного периода", **pair(net)},
        ],
        "balance_sheet_report": [
            bal("320", "Денежные средства, всего (стр.330+340+350+360), в том числе:",
                cash + (7.0 if cash else 0.0)),
            bal("330", "Денежные средства в кассе (5000)", 0.0),
            bal("340", "Денежные средства на расчетном счете (5100)", cash),
            bal("350", "Денежные средства а иностранной валюте (5200)",
                7.0 if cash else 0.0),
            bal("490", "Долгосрочные обязательства, всего (стр.500+520+530)", 0.0),
            bal("600", "Текущие обязательства, всего (стр.610+630+640)", liabilities),
            bal("770", "ИТОГО ПО II РАЗДЕЛУ (стр. 490+600)", liabilities),
        ],
    }


@pytest.fixture()
def openinfo(monkeypatch):
    """A stub issuer whose filings the test declares, with fetches counted."""
    state = {"candidates": [], "details": {}, "fetched": []}

    def _candidates(_arg):
        return sorted(state["candidates"], key=lambda c: c["pub_date"], reverse=True)

    def _fetch(cand):
        state["fetched"].append(cand["object_id"])
        return state["details"][cand["object_id"]]

    monkeypatch.setattr(orc, "org_id_for", lambda _t: None)
    monkeypatch.setattr(orc, "list_candidates", _candidates)
    monkeypatch.setattr(orc, "fetch_detail", _fetch)

    def add(object_id, period_type, pub_date, reporting_year, revenue=1000.0, net=100.0,
            **balance):
        state["candidates"].append({
            "object_id": object_id, "org_type": "jsc", "period_type": period_type,
            "pub_date": pub_date, "organization": 1,
        })
        state["details"][object_id] = _jsc_detail(reporting_year, revenue, net, **balance)

    state["add"] = add
    return state


class TestTheSummerOverwrite:
    """The reported defect: the annual filed in July is not the latest period."""

    def test_a_july_annual_does_not_beat_an_april_quarter(self, openinfo) -> None:
        openinfo["add"](1, "annual", "2026-07-13T14:49:44", "2025-12-31", revenue=17_518.0)
        openinfo["add"](2, "quarter", "2026-04-23T10:00:00", "2026-03-31", revenue=5_530.0)

        best, annual, meta = orc.select_reports("AAA", today=TODAY)

        assert (meta["year"], meta["quarter"]) == (2026, 1)
        assert best["metrics"]["revenue"] == 5_530.0
        assert (annual["meta"]["year"], annual["meta"]["quarter"]) == (2025, 0)
        assert annual["metrics"]["revenue"] == 17_518.0

    def test_the_annual_still_wins_when_it_is_the_latest_period(self, openinfo) -> None:
        openinfo["add"](1, "annual", "2026-07-13T00:00:00", "2025-12-31", revenue=17_518.0)
        openinfo["add"](2, "quarter", "2025-10-30T00:00:00", "2025-09-30", revenue=4_000.0)

        best, annual, meta = orc.select_reports("AAA", today=TODAY)

        assert (meta["year"], meta["quarter"]) == (2025, 0)
        assert best["metrics"]["revenue"] == 17_518.0
        # No companion: the row already IS a complete year.
        assert annual is None

    def test_a_future_stamped_annual_never_produces_a_future_quarter(self, openinfo) -> None:
        # Qizilqumsement / O'zQEQ, which sat at "2026 Q4" on a July 2026 board.
        openinfo["add"](1, "annual", "2026-06-29T16:08:22", "2026-12-31", revenue=1_538.0)
        openinfo["add"](2, "quarter", "2026-05-13T14:33:04", "2026-04-27", revenue=275.0)

        openinfo["details"][2]["quarter_no"] = "2"

        best, annual, meta = orc.select_reports("AAA", today=TODAY)

        assert (meta["year"], meta["quarter"]) == (2026, 1)
        assert annual is None
        assert best["metrics"]["revenue"] == 275.0

    def test_publication_date_only_breaks_ties_within_one_period(self, openinfo) -> None:
        # A restated/audited refiling of the same quarter — the later one wins.
        openinfo["add"](1, "quarter", "2026-06-01T00:00:00", "2026-03-31", revenue=999.0)
        openinfo["add"](2, "quarter", "2026-04-23T00:00:00", "2026-03-31", revenue=111.0)

        best, _annual, meta = orc.select_reports("AAA", today=TODAY)

        assert (meta["year"], meta["quarter"]) == (2026, 1)
        assert best["metrics"]["revenue"] == 999.0

    def test_an_empty_placeholder_is_skipped_for_the_period_below_it(self, openinfo) -> None:
        openinfo["add"](1, "quarter", "2026-07-20T00:00:00", "2026-06-30",
                        revenue=0.0, net=0.0, liabilities=0.0, cash=0.0)
        openinfo["add"](2, "quarter", "2026-04-23T00:00:00", "2026-03-31", revenue=5_530.0)

        best, _annual, meta = orc.select_reports("AAA", today=TODAY)

        assert (meta["year"], meta["quarter"]) == (2026, 1)
        assert best["metrics"]["revenue"] == 5_530.0

    def test_older_filings_are_not_fetched_once_they_cannot_win(self, openinfo) -> None:
        # An undated January filing can use Q1. Read it before skipping older
        # candidates whose publication periods cannot improve either result.
        openinfo["add"](1, "annual", "2026-07-13T00:00:00", "2025-12-31")
        openinfo["add"](2, "quarter", "2026-04-23T00:00:00", "2026-03-31")
        openinfo["add"](3, "quarter", "2026-01-30T00:00:00", "2025-12-31")
        openinfo["add"](4, "quarter", "2025-10-30T00:00:00", "2025-09-30")

        orc.select_reports("AAA", today=TODAY)

        assert openinfo["fetched"] == [1, 2, 3]

    def test_a_report_without_period_uses_its_publication_quarter(self, openinfo) -> None:
        openinfo["add"](1, "quarter", "2026-07-20T00:00:00", "", revenue=999.0)
        openinfo["add"](2, "quarter", "2026-04-23T00:00:00", "2026-03-31", revenue=5_530.0)

        best, _annual, meta = orc.select_reports("AAA", today=TODAY)

        assert (meta["year"], meta["quarter"]) == (2026, 3)
        assert best["metrics"]["revenue"] == 999.0
        assert meta["period_source"] == "publication_date"

    def test_no_candidates_is_reported_not_guessed(self, openinfo) -> None:
        best, annual, meta = orc.select_reports("AAA", today=TODAY)

        assert best is None and annual is None
        assert meta["error"] == "no candidates"


class TestReconciledRow:
    def test_the_row_carries_its_period_length_and_annual_companion(self, openinfo, monkeypatch) -> None:
        monkeypatch.setattr(orc, "NO_SOURCE", set())
        monkeypatch.setattr(orc, "MANUAL_SKIP", set())
        openinfo["add"](1, "annual", "2026-07-13T00:00:00", "2025-12-31", net=400.0)
        openinfo["add"](2, "quarter", "2026-04-23T00:00:00", "2026-03-31", net=100.0)

        row, _meta = orc.reconcile_ticker("AAA", today=TODAY)

        assert (row["year"], row["quarter"]) == (2026, 1)
        assert row["period_months"] == 3 and row["is_ytd"] is True
        assert row["net_income_thousand"] == 100.0
        assert row["net_income_full"] == 100_000.0
        assert row["annual"]["year"] == 2025 and row["annual"]["period_months"] == 12
        assert row["annual"]["net_income_thousand"] == 400.0

    def test_both_periods_are_pushed(self, openinfo, monkeypatch) -> None:
        # mode=replace clears the ticker first, so a period missing from this list
        # stops being served — including the 12-month figure ratios divide by.
        monkeypatch.setattr(orc, "NO_SOURCE", set())
        monkeypatch.setattr(orc, "MANUAL_SKIP", set())
        openinfo["add"](1, "annual", "2026-07-13T00:00:00", "2025-12-31", net=400.0)
        openinfo["add"](2, "quarter", "2026-04-23T00:00:00", "2026-03-31", net=100.0)

        row, _meta = orc.reconcile_ticker("AAA", today=TODAY)
        pushed = orc.admin_push_rows(row)

        assert [(r["year"], r["quarter"]) for r in pushed] == [(2026, 1), (2025, 0)]
        assert [r["net_income"] for r in pushed] == [100.0, 400.0]

    def test_an_annual_row_pushes_one_period(self, openinfo, monkeypatch) -> None:
        monkeypatch.setattr(orc, "NO_SOURCE", set())
        monkeypatch.setattr(orc, "MANUAL_SKIP", set())
        openinfo["add"](1, "annual", "2026-07-13T00:00:00", "2025-12-31", net=400.0)

        row, _meta = orc.reconcile_ticker("AAA", today=TODAY)

        assert row["annual"] is None
        assert len(orc.admin_push_rows(row)) == 1


class TestFieldProvenance:
    """Every figure in a reconciled row comes from ONE filing, which is why
    ``field_periods`` is empty for these rows rather than unfilled. The moment a
    row is assembled from more than one report, the period of the borrowed field
    has to travel with it — that is what field_periods is for, and this pins the
    invariant so a future merge cannot land silently."""

    def test_a_reconciled_row_declares_no_borrowed_periods(self, openinfo, monkeypatch) -> None:
        monkeypatch.setattr(orc, "NO_SOURCE", set())
        monkeypatch.setattr(orc, "MANUAL_SKIP", set())
        openinfo["add"](1, "quarter", "2026-04-23T00:00:00", "2026-03-31")

        row, _meta = orc.reconcile_ticker("AAA", today=TODAY)
        pushed = orc.admin_push_rows(row)[0]

        assert not pushed.get("field_periods")

    def test_the_companion_is_a_separate_row_not_a_merge(self, openinfo, monkeypatch) -> None:
        # The annual travels as its own period row. Folding its figures into the
        # quarter's row instead would be exactly the silent cross-period mix that
        # field_periods exists to prevent.
        monkeypatch.setattr(orc, "NO_SOURCE", set())
        monkeypatch.setattr(orc, "MANUAL_SKIP", set())
        openinfo["add"](1, "annual", "2026-07-13T00:00:00", "2025-12-31", revenue=17_518.0)
        openinfo["add"](2, "quarter", "2026-04-23T00:00:00", "2026-03-31", revenue=5_530.0)

        row, _meta = orc.reconcile_ticker("AAA", today=TODAY)

        assert row["revenue_thousand"] == 5_530.0
        assert row["annual"]["revenue_thousand"] == 17_518.0
        assert all(not r.get("field_periods") for r in orc.admin_push_rows(row))


def test_one_issuers_tickers_share_its_report_list_and_details(monkeypatch, tmp_path):
    import openinfo_id_cache
    import openinfo_reconcile as orc
    monkeypatch.setenv("OPENINFO_CACHE", "1")
    monkeypatch.setattr(openinfo_id_cache, "_state_dir", lambda: tmp_path)
    monkeypatch.setattr(orc, "_REPORT_DETAILS", openinfo_id_cache.IdCache("report-details"))
    calls = []

    def getj(url, params=None):
        calls.append(url)
        if url == orc.UNIFIED_REPORTS_URL:
            return {"results": [{"report_type": "NSBU", "pub_date": "2026-07-31T10:00:00",
                                 "organization_id": 44,
                                 "properties": {"report_type": "quarter", "org_type": "bank"},
                                 "report_link": "https://openinfo.uz/reports/bank/quarter/5985"}]}
        return {"reporting_year": "2026-06-30", "organization_ticket_name": "SQBN"}
    monkeypatch.setattr(orc, "_getj", getj)
    monkeypatch.setattr(orc, "org_id_for", lambda ticker: 44)
    orc.reconcile_all(["SQBN", "SQBNP", "SQB2"])
    assert calls.count(orc.UNIFIED_REPORTS_URL) == 1        # one list for the issuer
    assert calls.count(f"{orc.API_BASE}/reports/bank/quarter/5985/") == 1
    calls.clear()
    orc.reconcile_all(["SQBN"])                              # the next run
    assert calls == [orc.UNIFIED_REPORTS_URL]                # list read again, detail kept
