"""Which balance-sheet line the xlsx parse reads for cash and obligations.

The board's figures come from the structured-JSON reconciler, but this parse is
not a dead second opinion: prod re-derives a stale row from the report Excel in
the background on every market load, so a disagreement here surfaces later as a
figure that changes on its own. Both selectors must name the same two lines —
the «Денежные средства, всего» roll-up and the published obligations subtotal —
and the cases below are the ones where a naive read picks another.
"""
from __future__ import annotations

import pytest

import reports_catalog as rc
import catalogue.parsing as catalogue_parsing
import catalogue.parsing as catalogue_parsing


def test_commercial_period_expenses_use_filed_signed_current_column():
    def values(current):
        data = {'sheets': [{'table_rows': [{'label': 'Расходы периода, всего (стр.050+060+070+080)',
                                          'numeric_values': [40, 0, 900, 0, current]}]}]}
        return catalogue_parsing.compute_financial_ratios(data, None)['source_values']
    assert values(300)['operating_expenses'] == -300
    assert values(0)['operating_expenses'] == 0


def _sheet(rows: list[tuple[str, list]]) -> dict:
    return {"sheets": [{"table_rows": [{"label": label, "numeric_values": nums}
                                       for label, nums in rows]}]}


# Cells as the parser hands them over: [line code, opening balance, period end].
def _row(code: str, label: str, end: float, begin: float = 0.0) -> tuple[str, list]:
    return (label, [float(code), begin, end])


def test_ocbk_q3_2026_partial_workbook_keeps_assets_without_an_invented_profit():
    balance = [
        ("1. Кассовая наличность", [0, 1_097_358_330]),
        ("14. Итого активов", [0, 14_620_710_893]),
        ("25. Итого обязательств", [0, 0]),
        ("30. Итого собственного капитала", [0, 0]),
        ("31. Итого обязательств и собственного капитала", [0, 0]),
    ]
    income = [("л. Итого процентных доходов", [0]), ("11. ЧИСТАЯ ПРИБЫЛЬ (УБЫТКИ)", [0])]
    workbook = _sheet(balance + income)
    values = catalogue_parsing.compute_filing_values(workbook, workbook)["source_values"]
    assert values["total_assets"] == 14_620_710_893
    assert values["net_income"] is None
    income[0] = ("л. Итого процентных доходов", [734_332_115])
    workbook = _sheet(balance + income)
    assert catalogue_parsing.compute_filing_values(workbook, workbook)["source_values"]["net_income"] == 0


class TestCashLine:
    def test_the_roll_up_wins_over_the_settlement_account(self) -> None:
        # CBSK 2026 Q3: the money is in the till (5000); 5100 is at nought.
        balance = _sheet([
            _row("320", "Денежные средства, всего (стр.330+340+350+360), в том числе:",
                 5_159_180.0, 190_894.0),
            _row("330", "Денежные средства в кассе (5000)", 5_154_302.0, 185_325.0),
            _row("340", "Денежные средства на расчетном счете (5100)", 0.0),
            _row("350", "Денежные средства в иностранной валюте (5200)", 0.0),
            _row("360", "Прочие денежные средства и эквиваленты (5500, 5600, 5700)",
                 4_878.0, 5_569.0),
        ])
        out = catalogue_parsing.compute_financial_ratios(None, balance)
        assert out["source_values"]["cash"] == 5_159_180.0

    def test_the_insurance_roll_up_is_read_by_its_wording(self) -> None:
        balance = _sheet([
            _row("410", "Денежные средства, всего (стр. 420+430+440+450), в том числе:",
                 51_775_633.0),
            _row("430", "Денежные средства на расчетном счете (5100)", 34_405_159.0),
        ])
        assert catalogue_parsing.compute_financial_ratios(None, balance)["source_values"]["cash"] == 51_775_633.0

    def test_a_bilingual_roll_up_is_read_too(self) -> None:
        balance = _sheet([
            _row("320", "Пул маблаглари, жами (сатр.330+340+350+360), шу жумладан: "
                        "Денежные средства, всего (стр.330+340+350+360), в том числе:", 900.0),
            _row("340", "хисоблашиш счётидаги пул маблаглари (5100) "
                        "Денежные средства на расчетном счете (5100)", 100.0),
        ])
        assert catalogue_parsing.compute_financial_ratios(None, balance)["source_values"]["cash"] == 900.0

    def test_an_unfilled_roll_up_is_rebuilt_from_its_accounts(self) -> None:
        # Openinfo jsc report 19239 (2026 Q3): accounts filled, total left at 0.
        balance = _sheet([
            _row("320", "Денежные средства, всего (стр.330+340+350+360), в том числе:",
                 0.0, 1_370_014.0),
            _row("330", "Денежные средства в кассе (5000)", 43.0, 7.0),
            _row("340", "Денежные средства на расчетном счете (5100)", 598_064.0, 45_707.0),
            _row("350", "Денежные средства в иностранной валюте (5200)", 139_147.0),
            _row("360", "Прочие денежные средства и эквиваленты (5500, 5600, 5700)",
                 1_059_431.0, 1_324_300.0),
        ])
        assert catalogue_parsing.compute_financial_ratios(None, balance)["source_values"]["cash"] == 1_796_685.0

    def test_no_cash_at_the_reporting_date_reads_zero(self) -> None:
        # Not the opening balance beside it: that is a sum the issuer no longer has.
        balance = _sheet([
            _row("320", "Денежные средства, всего (стр.330+340+350+360)", 0.0, 27_377_071.98),
            _row("340", "Денежные средства на расчетном счете (5100)", 0.0, 27_377_071.98),
        ])
        assert catalogue_parsing.compute_financial_ratios(None, balance)["source_values"]["cash"] == 0.0

    def test_a_roll_up_with_no_breakdown_at_all_stands(self) -> None:
        # AGMK 2026 Q2: 688 238 787 in cash and not one account under it filled in.
        balance = _sheet([
            _row("320", "Денежные средства, всего (стр.330+340+350+360)", 688_238_787.0),
            _row("330", "Денежные средства в кассе (5000)", 0.0),
            _row("340", "Денежные средства на расчетном счете (5100)", 0.0),
            _row("350", "Денежные средства в иностранной валюте (5200)", 0.0),
            _row("360", "Денежные средства и эквиваленты (5500, 5800, 5700)", 0.0),
        ])
        out = catalogue_parsing.compute_financial_ratios(None, balance)
        assert out["source_values"]["cash"] == 688_238_787.0

    def test_a_bank_form_falls_back_to_its_own_cash_line(self) -> None:
        balance = _sheet([("Кассовая наличность и другие платежные документы",
                           [2_611_622_842.0, 2_455_155_322.0])])
        out = catalogue_parsing.compute_financial_ratios(None, balance)
        assert out["source_values"]["cash"] == 2_455_155_322.0


class TestObligationsLine:
    def test_the_published_subtotal_beats_re_adding_the_parts(self) -> None:
        balance = _sheet([
            _row("490", "Долгосрочные обязательства, всего (стр.500+520)", 0.0, 9_000_000.0),
            _row("600", "Текущие обязательства, всего (стр.610+630)", 21_324_562.0),
            _row("770", "ИТОГО ПО II РАЗДЕЛУ (стр. 490+600)", 21_324_562.0),
        ])
        out = catalogue_parsing.compute_financial_ratios(None, balance)
        assert out["source_values"]["total_liabilities"] == 21_324_562.0

    def test_the_insurance_subtotal_is_found_through_its_spacing(self) -> None:
        balance = _sheet([
            _row("730", "Долгосрочные обязательства, всего (стр. 740 + 750)", 588_919.95),
            _row("930", "Текущие обязательства, всего (стр. 940+950)", 55_560_337.20),
            _row("1190", "Итого по разделу III (стр. 730 + 930)", 56_149_257.14),
        ])
        out = catalogue_parsing.compute_financial_ratios(None, balance)
        assert out["source_values"]["total_liabilities"] == 56_149_257.14

    def test_insurance_reserves_are_added_to_ordinary_liabilities(self) -> None:
        balance = _sheet([
            _row("490", "Всего по активу баланса (стр.130+480)", 346_556_015.4),
            _row("570", "Итого по разделу I (стр.500+510+520-530+540+550+560)", 146_745_491.4),
            _row("580", "Страховые резервы, всего (стр.590+600+610+620+630+640+650+660)", 301_088_114.6),
            _row("670", "Доля перестраховщиков в страховых резервах, Всего(стр.680+690+700+710)", 171_910_842.4),
            _row("720", "Итого по разделу II (стр.580-670)", 129_177_272.2),
            _row("1190", "Итого по разделу III (стр.730+930)", 70_633_251.8),
        ])

        out = catalogue_parsing.compute_financial_ratios(None, balance)
        source = out["source_values"]

        assert source["gross_insurance_reserves"] == pytest.approx(301_088_114.6)
        assert source["reinsurer_share_in_reserves"] == pytest.approx(171_910_842.4)
        assert source["net_insurance_reserves"] == pytest.approx(129_177_272.2)
        assert source["other_liabilities"] == pytest.approx(70_633_251.8)
        assert source["total_liabilities"] == pytest.approx(199_810_524.0)
        assert source["total_equity"] == pytest.approx(146_745_491.4)
        assert source["balance"]["assets_end"] == pytest.approx(346_556_015.4)

    def test_the_asset_side_subtotal_is_not_mistaken_for_it(self) -> None:
        balance = _sheet([
            _row("390", "ИТОГО ПО РАЗДЕЛУ II (стр. 140+190+200+210+320+370+380)",
                 4_570_266_623.0),
            _row("490", "Долгосрочные обязательства, всего (стр.500+520)", 5_468_406_669.0),
            _row("600", "Текущие обязательства, всего (стр.610+630)", 2_896_064_498.0),
            _row("770", "ИТОГО ПО II РАЗДЕЛУ (стр. 490+600)", 8_364_471_166.0),
        ])
        out = catalogue_parsing.compute_financial_ratios(None, balance)
        assert out["source_values"]["total_liabilities"] == 8_364_471_166.0

    def test_a_form_stating_its_total_outright_still_wins(self) -> None:
        balance = _sheet([("Итого обязательств", [97_442_300_703.0, 104_560_786_862.0])])
        out = catalogue_parsing.compute_financial_ratios(None, balance)
        assert out["source_values"]["total_liabilities"] == 104_560_786_862.0

    def test_without_any_total_the_parts_are_added_up(self) -> None:
        balance = _sheet([
            _row("490", "Долгосрочные обязательства, всего (стр.500+520)", 1000.0),
            _row("600", "Текущие обязательства, всего (стр.610+630)", 250.0),
        ])
        out = catalogue_parsing.compute_financial_ratios(None, balance)
        assert out["source_values"]["total_liabilities"] == 1250.0


class TestTheRowReaderItself:
    """`strict_period` is what keeps a real zero from becoming last year's figure."""

    @pytest.mark.parametrize(("cells", "expected"), [
        ([340.0, 663_180.0, 560_655.0], 560_655.0),   # ordinary code | begin | end
        ([340.0, 663_180.0, 0.0], 0.0),               # emptied by the reporting date
        ([663_180.0, 560_655.0], 560_655.0),          # no line-code cell
    ])
    def test_strict_reads_the_reporting_column_only(self, cells, expected) -> None:
        assert catalogue_parsing._row_value(cells, strict_period=True) == expected

    def test_a_total_may_still_fall_back_to_the_opening_column(self) -> None:
        # Filings that leave the whole period-end column empty: a subtotal of zero
        # beside a non-zero opening is an unfilled cell, not a company with no debt.
        assert catalogue_parsing._row_value([770.0, 1000.0, 0.0]) == 1000.0

    def test_a_flow_of_nought_this_year_is_nought_not_last_years_flow(self) -> None:
        # Form №2: code | prior income | prior expense | current income | current
        # expense. MXUS FY2024 filed revenue 0 beside FY2023's 208 319.8, and the
        # fallback published 208 319.8 as 2024 revenue.
        assert catalogue_parsing._row_value([10.0, 208_319.8, 0.0, 0.0, 0.0]) == 0.0
        assert catalogue_parsing._row_value([10.0, 208_319.8, 0.0, 150.0, 0.0]) == 150.0
        assert catalogue_parsing._row_value([100.0, 0.0, 500.0, 0.0, 120.0]) == -120.0


def test_english_legacy_bank_income_statement_maps_all_profit_tiers() -> None:
    """Aloqabank 2015 and other early OpenInfo bank reports use English labels."""
    income = _sheet([
        _row("1", "Total Interest Income", 150_770_999.0),
        _row("6", "Net Income Before Operating Expenses", 106_034_769.0),
        _row("7", "Total Operating Expenses", 68_366_162.0),
        _row("9", "Net Profit Before Taxes and Other Adjustments", 37_427_706.0),
    ])
    values = catalogue_parsing.compute_financial_ratios(income, None)["source_values"]
    assert values["revenue"] == 150_770_999.0
    assert values["gross_profit"] == 106_034_769.0
    assert values["operating_income"] == 37_427_706.0
    assert values["operating_expenses"] == 68_366_162.0


@pytest.mark.parametrize("include_source_cells", [True, False])
def test_commercial_expenses_use_current_pair_with_the_structured_source_sign(include_source_cells):
    cells = [40.0, 0.0, 129_286_873.0, 0.0, 161_900_000.0]
    row = {"label": "Расходы периода, всего (стр.050+060+070+080)", "numeric_values": cells}
    if include_source_cells:
        row["source_cells"] = [row["label"], *cells]
    parsed = {"sheets": [{"table_rows": [row]}]}
    assert catalogue_parsing.compute_financial_ratios(parsed, None)["source_values"]["operating_expenses"] == -161_900_000.0


@pytest.mark.parametrize(("income", "expense", "expected"), [
    (0, 0, 0.0),
    (None, 25, -25.0),
    (4, 25, -21.0),
    (None, None, None),
])
def test_current_expense_pair_preserves_zeros_and_empty_cell_positions(income, expense, expected):
    label = "Расходы периода, всего"
    row = {"label": label, "source_cells": [label, 40, 0, 999, income, expense],
           "numeric_values": [40, 0, 999, *[v for v in (income, expense) if v is not None]]}
    parsed = {"sheets": [{"table_rows": [row]}]}
    assert catalogue_parsing.compute_financial_ratios(parsed, None)["source_values"]["operating_expenses"] == expected


def test_legacy_current_zero_expenses_do_not_borrow_the_prior_year():
    parsed = _sheet([("Расходы периода, всего", [40, 0, 999, 0, 0])])
    assert catalogue_parsing.compute_financial_ratios(parsed, None)["source_values"]["operating_expenses"] == 0


def test_incomplete_legacy_expense_columns_remain_missing():
    parsed = _sheet([("Расходы периода, всего", [40, 0, 999])])
    assert catalogue_parsing.compute_financial_ratios(parsed, None)["source_values"]["operating_expenses"] is None


class TestPdfCashLine:
    """The last-resort PDF reader names the same cash line as the other two."""

    @staticmethod
    def _parse(monkeypatch, table: list[list[str]]) -> dict:
        import contextlib
        import sys
        import types

        import collectors.openinfo.pdf as pdf_reader

        page = types.SimpleNamespace(extract_tables=lambda: [table])
        fake = types.SimpleNamespace(
            open=lambda _buf: contextlib.nullcontext(types.SimpleNamespace(pages=[page])))
        monkeypatch.setitem(sys.modules, "pdfplumber", fake)
        response = types.SimpleNamespace(content=b"%PDF", raise_for_status=lambda: None)
        session = types.SimpleNamespace(get=lambda *_a, **_k: response)
        return pdf_reader.parse_nsbu_pdf_financials(session, "https://openinfo.uz/x.pdf")

    def test_the_roll_up_wins_over_the_settlement_account(self, monkeypatch) -> None:
        out = self._parse(monkeypatch, [
            ["Денежные средства, всего (стр.330+340+350+360), в том числе:", "320",
             "190 894", "5 159 180"],
            ["Денежные средства в кассе (5000)", "330", "185 325", "5 154 302"],
            ["Денежные средства на расчетном счете (5100)", "340", "94 987", "12 000"],
        ])
        assert out["cash"] == 5_159_180.0
