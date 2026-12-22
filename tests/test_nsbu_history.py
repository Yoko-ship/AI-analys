"""The full NSBU sweep resumes source-backed periods and repairs share aliases."""
import pytest

import reports_catalog as rc
import catalogue.filings as catalogue_filings
import catalogue.financial_store as catalogue_financial_store
import catalogue.history as catalogue_history
import catalogue.parsing as catalogue_parsing
import catalogue.refresh as catalogue_refresh
import catalogue.sources as catalogue_sources
import catalogue.storage as catalogue_storage
from financial_ingestion import nsbu_history as history

_HARVEST = catalogue_history.harvest_historical_quarters


@pytest.fixture(autouse=True)
def toy_scale_amounts(monkeypatch):
    """These tests drive the loaders with toy amounts (1, 100, 1000). The
    plausibility floor that refuses real junk filings has its own tests
    (tests/test_filing_load_checks.py); here it would refuse the toys."""
    import catalogue.fields as catalogue_fields

    monkeypatch.setattr(catalogue_fields, "_MIN_PLAUSIBLE", 0)


@pytest.fixture
def catalog(tmp_path, monkeypatch):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.db"))
    monkeypatch.setattr(history, "implementation_digest", lambda: "parser-v1")
    monkeypatch.setattr(catalogue_history, "harvest_historical_quarters", lambda ticker, **kw: {"added": 0, "errors": []})
    c = catalogue_storage.get_catalog_conn()
    with c:
        for ticker in ("UZIR", "UZIRP"):
            c.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES(?,?,?)",
                      (ticker, "Coal", "42"))
    c.close()
    values = {field: 100.0 for field in history._REQUIRED}
    values["operating_expenses"] = 0.0
    monkeypatch.setattr(catalogue_parsing, "compute_financial_ratios", lambda *a: {"source_values": dict(values), "metrics": {"ROA": 1.0}})
    calls = []
    def fetch(ticker, form, year, quarter, **kwargs):
        assert kwargs == {"use_snapshot_cache": False}
        calls.append((ticker, year, quarter))
        return {"ok": True, "income": {}, "balance": {}}
    monkeypatch.setattr(catalogue_sources, "fetch_report_excel_data", fetch)
    monkeypatch.setattr(catalogue_refresh, "_register_parse", lambda *a: 42)
    return calls, values


def report(ticker="UZIR", year=2018, quarter=3, url="https://openinfo.uz/42.xlsx", record="42", form="NSBU", published="2018-11-01"):
    c = catalogue_storage.get_catalog_conn()
    with c:
        catalogue_filings._upsert_report(c, ticker, report_form=form, period_type="quarter" if quarter else "annual",
                          year=year, quarter=quarter, title="Report", published_at=published,
                          pdf_url=None, excel_url=url, excel_url_form1=url, openinfo_report_id=record, object_id=None)
    c.close()


def test_all_periods_and_aliases_resume_and_msfo_is_untouched(catalog):
    from financial_ingestion.history_reuse import verified_history
    assert not verified_history().complete_issuers
    report()
    report(quarter=0)
    report(form="MSFO")
    catalogue_financial_store.upsert_financials_cache("UZIRP", "NSBU", 2018, 3, {"revenue": 1})
    result = history.run(["uzirp"])
    assert result["complete"] == 2
    assert result["processed"] == 2
    assert history.run()["skipped"] == 2
    c = catalogue_storage.get_catalog_conn()
    assert c.execute("SELECT count(*) FROM catalog_financials WHERE form='NSBU'").fetchone()[0] == 4
    assert c.execute("SELECT revenue FROM catalog_financials WHERE ticker='UZIRP' AND quarter=3").fetchone()[0] == 100
    assert c.execute("SELECT count(*) FROM catalog_financials WHERE form='MSFO'").fetchone()[0] == 0
    c.close()


def test_changed_url_record_parser_and_lost_cache_require_retry(catalog, monkeypatch):
    from financial_ingestion.history_reuse import verified_history
    report()
    assert history.run()["complete"] == 1
    assert verified_history(["UZIR"]).complete_issuers == {"UZIR", "UZIRP"}
    report(url="https://openinfo.uz/new.xlsx", record="43", published="2018-12-01")
    assert not verified_history(["UZIR"]).periods
    assert history.run()["processed"] == 1
    assert catalogue_filings.get_report_urls("UZIRP", "NSBU", 2018, 3)["excel_url"].endswith("new.xlsx")
    monkeypatch.setattr(history, "implementation_digest", lambda: "parser-v2")
    assert not verified_history(["UZIR"]).periods
    assert history.run()["processed"] == 1
    catalogue_financial_store.upsert_financials_cache("UZIRP", "NSBU", 2018, 3, {"revenue": 1})
    assert not verified_history(["UZIR"]).complete_issuers
    assert history.run()["processed"] == 1
    assert history.run(force=True)["processed"] == 1


def test_daily_refresh_reuses_verified_history_even_after_cache_ttl(catalog, monkeypatch):
    report()
    assert history.run()["complete"] == 1
    c = catalogue_storage.get_catalog_conn()
    with c:
        c.execute("UPDATE catalog_financials SET updated_at='2000-01-01 00:00:00'")
    c.close()
    monkeypatch.setattr(catalogue_sources, "fetch_report_excel_data", lambda *a, **k: pytest.fail("already verified"))
    result = catalogue_refresh.refresh_financials_cache(tickers=["UZIR"], ttl_days=0,
                                                       sync_missing=False, reuse_verified=True)
    assert result["processed"] == 0
    assert result["reused"] == 1
    # The scheduled full collector must opt into reuse too; it still publishes
    # saved rows later, so skipping a parse does not skip a failed upload retry.
    from collectors.financials import refresh
    monkeypatch.setattr(refresh.catalogue_sync, "sync_all", lambda: {})
    monkeypatch.setattr(catalogue_refresh, "refresh_financials_from_pdf", lambda: {})
    refresh.refresh_local()


def test_partial_and_failed_periods_retry_without_stopping_other_periods(catalog, monkeypatch):
    report(quarter=1)
    report(quarter=2)
    calls, values = catalog
    values["cash"] = None
    original = catalogue_sources.fetch_report_excel_data
    def fetch(ticker, form, year, quarter, **kw):
        if quarter == 1:
            raise RuntimeError("temporary upstream failure")
        return original(ticker, form, year, quarter, **kw)
    monkeypatch.setattr(catalogue_sources, "fetch_report_excel_data", fetch)
    first = history.run()
    assert first["processed"] == 2 and first["partial"] == 1
    assert len(first["errors"]) == 1
    from financial_ingestion.history_reuse import verified_history
    assert not verified_history().periods
    assert not verified_history().complete_issuers
    assert history.run()["processed"] == 2


def test_changed_mapping_during_download_cannot_publish(catalog, monkeypatch):
    report()
    def fetch(*args, **kwargs):
        report(record="new-record")
        return {"ok": True, "income": {}, "balance": {}}
    monkeypatch.setattr(catalogue_sources, "fetch_report_excel_data", fetch)
    result = history.run()
    assert "mapping changed" in result["errors"][0]["error"]
    c = catalogue_storage.get_catalog_conn()
    assert c.execute("SELECT count(*) FROM catalog_financials").fetchone()[0] == 0
    c.close()


def test_budget_future_periods_and_discovery_failure(catalog, monkeypatch):
    report(quarter=1)
    report(quarter=2)
    report(year=2099)
    def fail(*a, **kw):
        assert kw["limit"] == 1000
        raise RuntimeError("feed unavailable")
    monkeypatch.setattr(catalogue_history, "harvest_historical_quarters", fail)
    first = history.run(max_periods=1)
    assert first["processed"] == 1 and first["stopped_by_budget"]
    assert first["errors"][0]["stage"] == "discovery"
    second = history.run()
    assert second["processed"] == 1 and second["skipped"] == 1
    with pytest.raises(ValueError, match="Unknown"):
        history.run(["MISSING"])


def test_incomplete_parse_preserves_published_fields_and_nonfinite_is_rejected(catalog):
    report()
    catalogue_financial_store.upsert_financials_cache("UZIRP", "NSBU", 2018, 3, {"cash": 10, "revenue": 20})
    calls, values = catalog
    values["cash"] = None
    result = history.run()
    assert "erase existing fields: cash" in result["errors"][0]["error"]
    c = catalogue_storage.get_catalog_conn()
    row = c.execute("SELECT cash,revenue FROM catalog_financials WHERE ticker='UZIRP'").fetchone()
    assert (row["cash"], row["revenue"]) == (10, 20)
    c.close()
    values["cash"] = float("nan")
    assert "Invalid financial value: cash" in history.run()["errors"][0]["error"]


def test_new_alias_invalidates_completed_checkpoint(catalog):
    report()
    history.run()
    c = catalogue_storage.get_catalog_conn()
    with c:
        c.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES('UZIR2','Coal','42')")
    c.close()
    assert history.run()["processed"] == 1
    c = catalogue_storage.get_catalog_conn()
    assert c.execute("SELECT revenue FROM catalog_financials WHERE ticker='UZIR2'").fetchone()[0] == 100
    c.close()


def test_discovery_cannot_publish_before_validation(catalog, monkeypatch):
    monkeypatch.setattr(catalogue_history, "unified_quarterly_records", lambda *a: [{
        "accounting_id": "42", "pdf_id": "123", "pub_date": "2018-11-01",
        "excel_url": "https://openinfo.uz/42.xlsx", "title": "Q3",
    }])
    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached", lambda *a: {"ok": True, "reporting_date": "2018-09-30"})
    monkeypatch.setattr(catalogue_parsing, "compute_financial_ratios", lambda *a: {"source_values": {"revenue": 1}})
    monkeypatch.setattr(catalogue_refresh, "_register_parse", lambda *a: pytest.fail("discovery published provenance"))
    catalogue_financial_store.upsert_financials_cache("UZIR", "NSBU", 2018, 3, {"revenue": 100, "cash": 10})
    found = _HARVEST("UZIR", session=object(), pace=0, publish=False)
    assert found["added"] == 1
    c = catalogue_storage.get_catalog_conn()
    row = c.execute("SELECT revenue,cash FROM catalog_financials WHERE ticker='UZIR'").fetchone()
    assert (row["revenue"], row["cash"]) == (100, 10)
    c.close()
    assert catalogue_filings.get_report_urls("UZIR", "NSBU", 2018, 3)["excel_url"].endswith("42.xlsx")


def test_runner_discovery_is_catalog_only(catalog, monkeypatch):
    calls = []
    monkeypatch.setattr(catalogue_history, "harvest_historical_quarters", lambda *a, **kw: calls.append(kw) or {})
    history.run()
    assert calls == [{"limit": 1000, "publish": False}]


def test_bank_optional_fields_do_not_invalidate_successful_checkpoint(catalog):
    report()
    _, values = catalog
    values["noninterest_income"] = 20.0
    catalogue_financial_store.upsert_financials_cache("UZIR", "NSBU", 2018, 3, {"current_assets": 50})
    assert history.run()["complete"] == 1
    assert history.run()["skipped"] == 1


def test_a_half_year_disclosed_over_a_year_late_keeps_its_stated_year():
    # UQEQ disclosed its 2021 half-year on 2022-09-14; the publication date
    # alone filed it as 2022Q2 and broke that year's cumulative revenue chain.
    from datetime import datetime
    from io import BytesIO
    import pandas as pd
    import catalogue.periods as catalogue_periods
    from collectors.openinfo.workbooks import _parse_excel_workbook

    buf = BytesIO()
    pd.DataFrame([["Период квартала:", 2], ["Дата отчетности:", "2021-07-29"],
                  ["Дата раскрытия эмитентом:", "2022-09-14"],
                  ["Чистая выручка от реализации продукции", 10, 66216368, 111441498]]
                 ).to_excel(buf, header=False, index=False)
    parsed = _parse_excel_workbook(buf.getvalue())
    pub = datetime(2022, 9, 14, 10, 58, 39)

    assert parsed["reporting_date"] == "2021-07-29"
    quarter = catalogue_periods._stated_quarter(parsed)
    stated = catalogue_periods._stated_reporting_date(parsed)
    assert catalogue_periods._quarter_period_from_publication(quarter, pub, stated) == (2021, 2)
    # A stamp later than the publication (the filing day) cannot move the year on.
    later = datetime(2023, 1, 5).date()
    assert catalogue_periods._quarter_period_from_publication(quarter, pub, later) == (None, None)
    # A stamp on the quarter's last day is that quarter, not the year before
    # (UQEQ's 9M 2021 says 2021-09-30; its 2023 half-year, 2023-06-30).
    assert catalogue_periods._quarter_period_from_publication(
        3, datetime(2021, 10, 31), datetime(2021, 9, 30).date()) == (2021, 3)
    assert catalogue_periods._quarter_period_from_publication(
        2, datetime(2023, 8, 4), datetime(2023, 6, 30).date()) == (2023, 2)
    assert catalogue_periods._quarter_period_from_publication(
        4, datetime(2024, 3, 1), datetime(2023, 12, 31).date()) == (2023, 4)
    assert catalogue_periods._quarter_period_from_publication(quarter, pub) == (None, None)


def test_history_reads_structured_period_when_workbook_header_is_missing(catalog, monkeypatch):
    from financial_ingestion import quarterly_comparative
    monkeypatch.setattr(catalogue_history, "unified_quarterly_records", lambda *a: [{
        "accounting_id": "11260", "pdf_id": "16009", "pub_date": "2022-09-14T10:58:39",
        "excel_url": "https://openinfo.uz/11260.xlsx", "title": "Quarterly report", "org_type": "jsc",
    }])
    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached", lambda *a: {"ok": True})
    calls = []
    def recover(ticker, org, record, *, publish=False):
        calls.append((record["accounting_id"], publish))
        return {"ticker": ticker, "year": 2021, "quarter": 2, "revenue": 111441498}
    monkeypatch.setattr(quarterly_comparative, "discover_record", recover)
    found = _HARVEST("UZIR", session=object(), pace=0, publish=False)
    assert calls == [("11260", False)]
    assert [(r["year"], r["quarter"]) for r in found["rows"]] == [(2021, 2)]


def test_history_does_not_use_publication_to_hide_a_failed_source_read(catalog, monkeypatch):
    from financial_ingestion import quarterly_comparative
    monkeypatch.setattr(catalogue_history, "unified_quarterly_records", lambda *a: [{
        "accounting_id": "11260", "pdf_id": "16009", "pub_date": "2022-09-14T10:58:39",
        "excel_url": "https://openinfo.uz/11260.xlsx", "title": "Quarterly report", "org_type": "jsc",
    }])
    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached", lambda *a: {"ok": True})
    def unresolved(*args, **kwargs):
        raise ValueError("Structured statement could not be read")
    monkeypatch.setattr(quarterly_comparative, "discover_record", unresolved)
    found = _HARVEST("UZIR", session=object(), pace=0, publish=False)
    assert found["added"] == 0
    assert found["errors"]
    assert catalogue_filings.get_company_reports("UZIR") == []


@pytest.mark.parametrize("reported_exists", [False, True])
def test_history_uses_and_stores_publication_basis_after_reading_undated_original(catalog, monkeypatch, reported_exists):
    import openinfo_reconcile as oi
    if reported_exists:
        report(year=2022, quarter=3, record="verified", published="2022-09-01")
    monkeypatch.setattr(catalogue_history, "unified_quarterly_records", lambda *a: [{
        "accounting_id": "11260", "pdf_id": "16009", "pub_date": "2022-09-14T10:58:39",
        "excel_url": "https://openinfo.uz/11260.xlsx", "title": "Quarterly report", "org_type": "jsc",
    }])
    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached", lambda *a: {"ok": True})
    monkeypatch.setattr(oi, "fetch_detail", lambda *a: {"id": 11260, "org_type": "jsc", "reporting_year": None})
    monkeypatch.setattr(oi, "extract_metrics", lambda *a: {"revenue": 111441498})
    found = _HARVEST("UZIR", session=object(), pace=0, publish=False)
    assert not found["errors"]
    if reported_exists:
        assert found["rows"] == []
        assert catalogue_filings.get_company_reports("UZIR")[0]["openinfo_report_id"] == "verified"
        return
    assert [(r["year"], r["quarter"], r["period_source"]) for r in found["rows"]] == [(2022, 3, "publication_date")]
    reports = catalogue_filings.get_company_reports("UZIR")
    assert reports[0]["period_source"] == "publication_date"


def test_a_stated_date_on_the_last_working_day_stays_in_its_quarter():
    # The fleet dry run: banks stamp Q1 as 2025-03-28 and Q4 as 2024-12-27,
    # and catalog rows from the structured feed carry no publication date.
    from datetime import date, datetime
    import catalogue.periods as catalogue_periods
    period = catalogue_periods._quarter_period_from_publication
    assert period(1, datetime(2025, 4, 29), date(2025, 3, 28)) == (2025, 1)
    assert period(4, datetime(2025, 1, 15), date(2024, 12, 27)) == (2024, 4)
    assert period(1, None, date(2023, 3, 31)) == (2023, 1)
    assert period(2, None, date(2023, 6, 30)) == (2023, 2)
    # The genuinely late ones still move: AGMKP's Q1 2022 filed in May 2023,
    # BFMT's 2022 quarters all filed on 2024-11-20.
    assert period(1, datetime(2023, 5, 12), date(2022, 3, 31)) == (2022, 1)
    assert period(1, datetime(2024, 11, 20), date(2022, 3, 31)) == (2022, 1)
    assert period(4, datetime(2024, 11, 20), date(2022, 12, 31)) == (2022, 4)


def test_a_parser_change_reopens_the_stored_periods(tmp_path, monkeypatch):
    # The parse runs in catalogue.parsing and the modules it calls, not in the
    # reports_catalog facade; a fix there must re-parse what an older parser
    # stored, or its figures stay on the board marked complete.
    import types
    import catalogue.parsing as catalogue_parsing
    import financial_analysis.balance_subtotals as balance_subtotals
    import nsbu_cash
    assert {catalogue_parsing, balance_subtotals, nsbu_cash} <= set(history._PARSE_MODULES)
    parser = tmp_path / "parser.py"
    parser.write_text("v1")
    monkeypatch.setattr(history, "_PARSE_MODULES", (types.SimpleNamespace(__file__=str(parser)),))
    before = history.implementation_digest()
    parser.write_text("v2")
    assert history.implementation_digest() != before
