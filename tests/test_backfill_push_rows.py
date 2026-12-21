"""Every financials push sends the same row: the backfills too.

The latest-filing push sends ``collectors.financials.settings.KEYS``, the
filed-balance block among them; the backfills sent only the money fields, so
the deployment never received an older year's block, and with it the stated
passive total (funding_end) the balance is held to: CBSK 2021, typed a
hundred times over, could only be withheld where the collector itself parsed
it. All of them now build the row with one function. No push is made here:
``_post`` is stubbed.
"""
import json
from pathlib import Path

import pytest

FORM = json.loads((Path(__file__).parent / "fixtures" / "openinfo" / "cbsk_2026q3_stored_form.json")
                  .read_text(encoding="utf-8"))["form"]


@pytest.fixture
def pushed(monkeypatch):
    import securities_catalog
    from catalogue import filings, financial_store, history, refresh, sources
    from collectors.financials import backfill, delivery

    sent = []
    monkeypatch.setattr(delivery, "_post", lambda path, payload: sent.append((path, payload)) or 0)
    monkeypatch.setattr(securities_catalog, "get_securities_map", lambda: {"CBSK": {}})

    class Board:  # the deployment's board is never read here
        def raise_for_status(self):
            pass

        def json(self):
            return []
    monkeypatch.setattr(backfill, "collector_get", lambda *args, **kwargs: Board())
    monkeypatch.setattr(backfill, "_ensure_catalogued", lambda ticker: None)
    monkeypatch.setattr(backfill.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(filings, "get_company_reports", lambda ticker: [
        {"report_form": "NSBU", "year": 2025, "quarter": 0}, {"report_form": "NSBU", "year": 2026, "quarter": 3}])
    monkeypatch.setattr(sources, "fetch_report_excel_data",
                        lambda *args, **kwargs: {"ok": True, "income": FORM, "balance": FORM})
    monkeypatch.setattr(history, "parse_catalogued_report", lambda *args: parsed())
    monkeypatch.setattr(refresh, "_register_parse", lambda *args: None)
    monkeypatch.setattr(financial_store, "upsert_financials_cache", lambda *args: None)
    monkeypatch.setattr(financial_store, "upsert_ratio_cache", lambda *args: None)
    return sent


def parsed():
    from catalogue import parsing
    return parsing.compute_filing_values(FORM, FORM)["source_values"]


def rows(sent):
    return [row for path, payload in sent if path == "/api/admin/financials" for row in payload["rows"]]


@pytest.mark.parametrize("run", ["backfill_financials", "backfill_quarterly_financials", "backfill_current_section"])
def test_a_backfilled_row_carries_the_balance_block(pushed, run):
    from collectors.financials import backfill
    getattr(backfill, run)(**({} if run == "backfill_current_section" else {"tickers": {"CBSK"}}))
    sent = rows(pushed)
    assert sent
    for row in sent:
        assert row["balance"]["funding_end"] == pytest.approx(225240792.0)
        assert row["balance"]["assets_end"] == pytest.approx(225240792.0)


def test_every_push_builds_its_row_with_one_function():
    from collectors.financials import settings
    values = parsed()
    row = settings.push_row("CBSK", 2026, 3, values)
    assert set(row) == {"ticker", "year", "quarter", *settings.KEYS}
    assert row["balance"] == values["balance"]
    assert (row["ticker"], row["year"], row["quarter"]) == ("CBSK", 2026, 3)
