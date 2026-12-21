"""The quarterly NSBU view reads every quarter the form store holds.

It read only the catalog_financials cache, which only the collector's
quarterly push fills: 58 of the 65 local issuers with a parsed quarterly form
had no cached quarter, and their quarterly tab was empty (CBSK, MXUS, KVTS,
UZMK). A quarter the cache lacks is now built from the stored form by the
mapping that fills the cache, so a cached and a stored quarter read the same.
"""
import json
from pathlib import Path

import pytest

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "openinfo" / "cbsk_2026q3_stored_form.json")
                     .read_text(encoding="utf-8"))
# CBSK's nine months to 2026-09-30, as its form 1 and form 2 state them (thousand UZS).
FILED = {"revenue": 74357988.0, "net_income": 33451374.0, "total_assets": 225240792.0,
         "total_equity": 185183885.97, "total_liabilities": 40056906.0}


@pytest.fixture
def catalogue(monkeypatch, tmp_path):
    import catalogue.storage as catalogue_storage
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.db"))
    conn = catalogue_storage.get_catalog_conn()
    with conn:
        conn.execute("INSERT INTO catalog_companies (ticker, company_name, org_id) VALUES ('CBSK', 'CBSK', '633')")
    conn.close()
    return tmp_path


def store(year=2026, quarter=3):
    from financial_columns import source_store
    form = FIXTURE["form"]
    return source_store.record_nsbu(
        ticker="CBSK", issuer_id="633", year=year, quarter=quarter, template=FIXTURE["template"],
        data={"ok": True, "income": form, "balance": form},
        urls={"excel_url": form["source_url"], "published_at": FIXTURE["published_at"]})


def cache(values, year=2026, quarter=3):
    from catalogue import financial_store
    financial_store.upsert_financials_cache("CBSK", "NSBU", year, quarter, values)


def quarters():
    from catalogue import snapshots
    return snapshots.get_financials_series_quarterly("CBSK", "NSBU")


def test_a_quarter_only_the_form_store_holds_is_read_from_it(catalogue):
    assert "2026Q3" not in quarters()
    store()
    period = quarters()["2026Q3"]
    assert {k: period.get(k) for k in FILED} == FILED
    assert "source_conflicts" not in period


def test_a_stored_quarter_reads_as_the_cache_would_hold_it(catalogue):
    # The same mapping fills both: the cached row the collector writes from
    # this workbook and the row built from the stored form are one row.
    from catalogue import parsing
    form = FIXTURE["form"]
    cache(parsing.compute_filing_values(form, form)["source_values"])
    cached = quarters()["2026Q3"]
    from catalogue import storage
    conn = storage.get_catalog_conn()
    with conn:
        conn.execute("DELETE FROM catalog_financials")
    conn.close()
    store()
    assert quarters()["2026Q3"] == cached


def test_a_cached_quarter_the_stored_form_contradicts_is_withheld_and_named(catalogue):
    store()
    cache({**FILED, "total_assets": FILED["total_assets"] * 100})
    period = quarters()["2026Q3"]
    assert period.get("total_assets") is None
    assert period["source_conflicts"] == ["total_assets"]
    assert period["net_income"] == FILED["net_income"]


def test_a_cached_quarter_the_stored_form_agrees_with_carries_no_conflict(catalogue):
    store()
    cache({**FILED, "total_assets": FILED["total_assets"] + 1.0})   # rounding
    period = quarters()["2026Q3"]
    assert "source_conflicts" not in period
    assert period["total_assets"] == FILED["total_assets"] + 1.0


def test_a_year_end_form_is_not_read_as_a_quarter(catalogue):
    # Annual and fourth-quarter forms share 31 December; Q4 comes from the
    # annual reader, as it did from the cache.
    store(year=2025, quarter=0)
    assert not [p for p in quarters() if p.startswith("2025")]


def test_the_quarterly_tab_shows_a_stored_quarter(catalogue, monkeypatch):
    import asyncio
    from server.company import financials
    store()
    data = asyncio.run(financials._financial_series("CBSK", "quarterly", "NSBU"))
    assert "2026Q3" in data["periods"]
    assert data["series"]["total_assets"]["values"]["2026Q3"] == FILED["total_assets"] * 1000


def test_a_conflict_is_noted_on_the_quarterly_tab(catalogue):
    import asyncio
    from server.company import financials
    store()
    cache({**FILED, "total_assets": FILED["total_assets"] * 100})
    data = asyncio.run(financials._financial_series("CBSK", "quarterly", "NSBU"))
    assert {"period": "2026Q3", "code": "SOURCES_DISAGREE", "fields": ["total_assets"]} in data["data_gaps"]
    assert "2026Q3" not in (data["series"].get("total_assets") or {}).get("values", {})


def passport(period="2026Q3", field="total_assets"):
    from catalogue import evidence
    return evidence.get_financial_value_passport("CBSK", period, field, "NSBU")


@pytest.mark.parametrize(("field", "line", "value"), [
    ("total_assets", "400", 225240792.0), ("total_equity", "480", 185183885.97),
    ("total_liabilities", "770", 40056906.0), ("net_revenue", "010", 74357988.0),
    ("net_profit", "270", 33451374.0),
    # Cash is the settlement account (стр.340, nought here) where the
    # breakdown is filled in, not the «всего» roll-up (catalogue.parsing._extract_cash).
    ("cash", "340", 0.0)])
def test_a_stored_quarter_names_the_filing_line_it_was_read_from(catalogue, field, line, value):
    # The quarter is shown from the stored form, so its passport is that form's
    # line, not «no parsed filing value».
    store()
    result = passport(field=field)
    assert result["status"] == "SOURCED"
    source = result["source"]
    assert source["raw_value"] == pytest.approx(value)
    assert source["excel_url"] == FIXTURE["form"]["source_url"]
    assert source["sheet"] and source["row"] and source["raw_label"]
    assert source["line"] == line
    assert (source["period_year"], source["period_quarter"], source["stated_period"]) == (2026, 3, "2026Q3")
    assert source["normalized_value"] == pytest.approx(value * 1000)


def test_a_value_no_single_line_states_names_its_filing(catalogue, monkeypatch):
    from catalogue import financial_store
    real = financial_store.cache_row
    monkeypatch.setattr(financial_store, "cache_row", lambda values: {**real(values), "total_liabilities": 1.0})
    store()
    result = passport(field="total_liabilities")
    assert result["status"] == "NO_SOURCE_PASSPORT"
    assert result["filing_links"] == [{"url": FIXTURE["form"]["source_url"], "period": "2026Q3"}]
    assert "several lines" not in result["reason"]


def test_every_quarter_the_series_serves_has_a_passport(catalogue):
    store()
    for period, fields in quarters().items():
        for field in ("total_assets", "total_equity", "total_liabilities", "net_revenue", "net_profit"):
            assert passport(period, field)["status"] != "NO_DATA", (period, field)


def test_a_quarter_neither_source_holds_has_no_passport(catalogue):
    store()
    assert passport("2026Q2")["status"] == "NO_DATA"


def test_a_stored_quarter_passport_speaks_as_a_cached_one(catalogue):
    # Review 21.12.2026: it read «valid» where a cached passport reads
    # «validated», named the issuer id as its perimeter, and sent empty
    # provenance keys the panel drew as rows of dashes.
    store()
    source = passport()["source"]
    assert source["state"] == "validated"
    assert source["perimeter"] == "separate"
    assert not [key for key, value in source.items() if value is None]


def test_a_stored_quarter_passport_names_when_the_platform_received_its_filing(catalogue):
    # The register knows the workbook (it lists the filing before any parse);
    # its receipt time and PDF are the same filing's, its state is not taken.
    import provenance
    provenance.init()
    conn = provenance._conn()
    with conn:
        conn.execute("INSERT INTO source_reports (org_id, report_form, period_type, period_year, period_quarter, "
                     "pdf_url, excel_url, state, discovered_at) VALUES ('633','NSBU','quarter',2026,3,?,?, "
                     "'discovered','2026-10-25T08:00:00+00:00')",
                     ("https://openinfo.uz/ru/reports/to_pdf18989/", FIXTURE["form"]["source_url"]))
    conn.close()
    store()
    source = passport()["source"]
    assert source["received_at"] == "2026-10-25T08:00:00+00:00"
    assert source["pdf_url"].endswith("to_pdf18989/")
    assert source["state"] == "validated"
    assert "file_hash" not in source
