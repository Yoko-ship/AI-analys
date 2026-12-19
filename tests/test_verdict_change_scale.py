"""The verdict words a change by its size (ТЗ v2 19.12.2026, section 8).

ALSM's profit fell 67-fold and the verdict said «упала более чем на пятую
часть»: one threshold, one phrase. The scale is ±5% «почти не изменилась»,
5–20% «снизилась/выросла», 20–50% «заметно», 50–80% «сильно», beyond 80%
«резко» stated as «в N раз».
"""
from datetime import date

import pytest

import financial_analysis.sector_report as financial_analysis_sector_report
import financial_analysis.sector_vocabulary as vocab

PROFIT = ("прибыль", "foyda", "profit")


@pytest.mark.parametrize("previous, current, ru", [
    (100, 96, "прибыль почти не изменилась"),
    (100, 104, "прибыль почти не изменилась"),
    (100, 90, "прибыль снизилась"),
    (100, 115, "прибыль выросла"),
    (100, 66, "прибыль заметно снизилась"),
    (100, 130, "прибыль заметно выросла"),
    (100, 38, "прибыль сильно снизилась"),
    (100, 175, "прибыль сильно выросла"),
    (100, 25, "прибыль сильно снизилась"),        # −75%: still «сильно»
    (100, 20, "прибыль упала в 5 раз"),            # −80%: «в N раз»
    (6700, 100, "прибыль упала в 67 раз"),         # ALSM
    (100, 15, "прибыль упала в 6,7 раза"),
    (100, 190, "прибыль выросла в 1,9 раза"),      # +90%
    (100, 300, "прибыль выросла в 3 раза"),
    (100_000, 100, "прибыль упала более чем в 100 раз"),
])
def test_the_change_is_worded_by_its_size(previous, current, ru):
    assert vocab.scaled_change(current, previous, PROFIT, "ru") == ru


def test_uzbek_and_english_follow_the_same_scale():
    assert vocab.scaled_change(100, 6700, PROFIT, "uz") == "foyda 67 baravar kamaydi"
    assert vocab.scaled_change(100, 6700, PROFIT, "en") == "profit fell 67-fold"
    assert vocab.scaled_change(38, 100, PROFIT, "en") == "profit fell sharply"
    assert vocab.scaled_change(66, 100, PROFIT, "uz") == "foyda sezilarli kamaydi"


def _bank(previous_profit, current_profit, lang="ru"):
    current = {
        "total_assets": 1000, "total_equity": 100, "total_liabilities": 900, "cash": 50,
        "loan_portfolio": 700, "customer_funds": 600, "loan_reserves": 30,
        "interest_income": 100, "interest_expenses": 60, "net_income": current_profit,
        "operating_expenses": 30, "net_revenue_before_operating_expenses": 45,
    }
    data = {
        "organization_type": "bank", "standard": "nsbu", "scope": "separate",
        "period": "2026Q2", "period_basis": "cumulative_ytd", "previous_comparable_period": "2025Q2",
        "current_values": current,
        "previous_values": {"interest_income": 100, "interest_expenses": 50, "net_income": previous_profit},
        "opening_values": {"total_assets": 900, "total_equity": 110, "total_liabilities": 790,
                           "loan_portfolio": 650, "customer_funds": 580, "loan_reserves": 20, "cash": 60},
        "source": {"document_id": "filing-1", "url": "https://example.org/filing.pdf"},
        "quality": {"data_quality": []},
    }
    issuer = {"id": "BANK", "ticker": "BANK", "name": "Bank", "special_legal_type": "bank"}
    return financial_analysis_sector_report.make_report(data, issuer, lang, date(2026, 8, 30))


def test_a_67_fold_fall_is_called_one_in_the_verdict_and_the_risks():
    report = _bank(67, 1)
    assert report["verdict"]["status"] == "attention"
    assert report["verdict"]["reason"] == "прибыль упала в 67 раз"
    assert "Чистая прибыль упала в 67 раз" in report["text"]
    assert "пятую часть" not in report["text"]


def test_a_quarter_fall_is_noticeable_not_a_fifth():
    report = _bank(20, 14)
    assert report["verdict"]["reason"] == "прибыль заметно снизилась"
    assert "Чистая прибыль заметно снизилась" in report["text"]
