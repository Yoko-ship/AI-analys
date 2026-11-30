import collectors.financials.cli as collectors_financials_cli
"""Bank history recovery must revisit known reports and expose partial coverage."""

import reports_catalog as subject_reports_catalog
import catalogue.evidence as catalogue_evidence
import catalogue.facts as catalogue_facts
import catalogue.filings as catalogue_filings
import catalogue.financial_store as catalogue_financial_store
import catalogue.history as catalogue_history
import catalogue.parsing as catalogue_parsing
import catalogue.refresh as catalogue_refresh
import catalogue.snapshots as catalogue_snapshots
import catalogue.sources as catalogue_sources
import catalogue.storage as catalogue_storage
import catalogue.sync as catalogue_sync
import server.company.financials as subject_server_company_financials
import pytest
from fastapi.testclient import TestClient


@pytest.fixture(autouse=True)
def toy_scale_amounts(monkeypatch):
    """These tests drive the loaders with toy amounts (1, 100, 1000). The
    plausibility floor that refuses real junk filings has its own tests
    (tests/test_filing_load_checks.py); here it would refuse the toys."""
    import catalogue.fields as catalogue_fields

    monkeypatch.setattr(catalogue_fields, "_MIN_PLAUSIBLE", 0)


import api
import collector_financials as cf
import collectors.financials.backfill as collectors_financials_backfill
import collectors.financials.cli as collectors_financials_cli
import collectors.financials.delivery as collectors_financials_delivery
import reports_catalog as rc
import catalogue.evidence as catalogue_evidence
import catalogue.facts as catalogue_facts
import catalogue.filings as catalogue_filings
import catalogue.financial_store as catalogue_financial_store
import catalogue.history as catalogue_history
import catalogue.parsing as catalogue_parsing
import catalogue.refresh as catalogue_refresh
import catalogue.snapshots as catalogue_snapshots
import catalogue.sources as catalogue_sources
import catalogue.storage as catalogue_storage
import catalogue.sync as catalogue_sync


@pytest.fixture
def catalog(monkeypatch, tmp_path):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "banks.db"))
    monkeypatch.setattr(catalogue_financial_store, "_maybe_seed_financials", lambda *args: None)
    monkeypatch.setattr(collectors_financials_backfill, "_bank_history_remote_attempt", lambda ticker: "")
    return catalogue_storage.get_catalog_conn


def filing(connect, ticker, org, year=2022, quarter=0, form="NSBU", bank=True):
    conn = connect()
    with conn:
        conn.execute("INSERT INTO catalog_companies (ticker, company_name, org_id) VALUES (?,?,?) "
                     "ON CONFLICT(ticker) DO NOTHING", (ticker, ticker, org))
        catalogue_filings._upsert_report(conn, ticker, report_form=form, period_type="quarter" if quarter else "annual",
                          year=year, quarter=quarter, title=None, published_at=f"{year + 1}-06-01",
                          pdf_url="https://openinfo.uz/report.pdf", excel_url=(
                              "https://new-api.openinfo.uz/api/v2/reports/export-excel/?org_type=bank"
                              if bank and form == "NSBU" else None),
                          excel_url_form1=None, openinfo_report_id=f"{year}{quarter}", object_id=None)
    conn.close()


def test_coverage_counts_missing_periods_and_fields_across_share_classes(catalog):
    filing(catalog, "BANK", "12", 2022)
    filing(catalog, "BANKP", "12", 2023)
    catalogue_financial_store.upsert_financials_cache("BANKP", "NSBU", 2022, 0, {
        "revenue": 100, "net_income": 0, "total_assets": 1000,
        "total_equity": 200, "total_liabilities": 800, "cash": 0,
        "gross_profit": 50, "operating_income": 0,
    })
    coverage = catalogue_history.get_financial_history_coverage()
    assert coverage["BANK"] == coverage["BANKP"]
    bank = coverage["BANK"]
    assert bank["status"] == "PARTIAL"
    assert bank["expected_periods"] == 2
    assert bank["parsed_periods"] == 1
    assert bank["complete_periods"] == 0
    assert bank["missing_periods"] == ["2023"]
    assert bank["missing_fields"]["2022"] == ["operating_expenses"]


def test_ifrs_reports_do_not_count_nsbu_corrections_as_collected(catalog):
    filing(catalog, "IPTB", "17", 2022, form="MSFO")
    coverage = catalogue_history.get_financial_history_coverage("MSFO")["IPTB"]
    assert coverage["missing_periods"] == ["2022"]
    assert coverage["parsed_periods"] == 0


def test_bank_repair_rotates_issuers_and_reparses_known_history(catalog, monkeypatch):
    filing(catalog, "BANK", "12")
    filing(catalog, "BANKP", "12")
    filing(catalog, "OTHER", "13")
    filing(catalog, "INSURER", "14", bank=False)
    calls = []
    monkeypatch.setattr(catalogue_sync, "sync_company", lambda *args, **kw: {})
    monkeypatch.setattr(catalogue_history, "repair_statement_links", lambda *args: {"repaired": [], "unresolved": []})
    monkeypatch.setattr(collectors_financials_backfill, "backfill_company_quarter_history", lambda ticker, **kw: calls.append(("discover", ticker)) or 0)
    monkeypatch.setattr(collectors_financials_backfill, "backfill_financials", lambda year, *, tickers: calls.append(("annual", next(iter(tickers)))) or 0)
    monkeypatch.setattr(collectors_financials_backfill, "backfill_quarterly_financials", lambda year, *, tickers: calls.append(("quarter", next(iter(tickers)))) or 0)
    monkeypatch.setattr(collectors_financials_delivery, "_post", lambda *args: 0)
    monkeypatch.setattr(collectors_financials_delivery, "_stamp_step", lambda *args: None)
    assert collectors_financials_backfill.backfill_bank_financials(1) == 0
    assert calls == [("discover", "BANK"), ("annual", "BANK"), ("quarter", "BANK")]
    calls.clear()
    assert collectors_financials_backfill.backfill_bank_financials(1) == 0
    assert calls == [("discover", "OTHER"), ("annual", "OTHER"), ("quarter", "OTHER")]
    calls.clear()
    assert collectors_financials_backfill.backfill_bank_financials(10) == 0
    assert calls == []
    assert collectors_financials_backfill.backfill_bank_financials(1, force=True) == 0
    assert calls[1] == ("annual", "BANK")  # catalogue presence must not skip extraction


def test_failed_bank_is_marked_partial_and_does_not_starve_others(catalog, monkeypatch):
    filing(catalog, "BANK", "12")
    filing(catalog, "OTHER", "13")
    calls = []
    monkeypatch.setattr(catalogue_sync, "sync_company", lambda ticker, *args, **kw: calls.append(ticker) or {"errors": ["source unavailable"]})
    monkeypatch.setattr(collectors_financials_delivery, "_post", lambda *args: 0)
    monkeypatch.setattr(collectors_financials_delivery, "_stamp_step", lambda *args: None)
    assert collectors_financials_backfill.backfill_bank_financials(1) == 1
    assert collectors_financials_backfill.backfill_bank_financials(1) == 1
    assert calls == ["BANK", "OTHER"]
    assert {f["value_text"] for f in catalogue_facts.get_facts(dataset="bank_history") if f["field"] == "status"} == {"partial"}


def test_infb_rejected_undated_annual_does_not_abort_verified_history(catalog, monkeypatch, capsys):
    filing(catalog, 'INFB', '25')
    reason='NSBU annual bank/24: Annual statement does not match the approval or fiscal year-end'
    monkeypatch.setattr(catalogue_sync,'sync_company',lambda *a,**kw:{'org_id':'25','errors':[reason]})
    monkeypatch.setattr(catalogue_history,'repair_statement_links',lambda *a:{'repaired':[],'unresolved':[]})
    calls=[]
    monkeypatch.setattr(collectors_financials_backfill,'backfill_company_quarter_history',lambda ticker,**kw:calls.append(('discover',ticker)) or 0)
    monkeypatch.setattr(collectors_financials_backfill,'backfill_financials',lambda year,*,tickers:calls.append(('annual',next(iter(tickers)))) or 0)
    monkeypatch.setattr(collectors_financials_backfill,'backfill_quarterly_financials',lambda year,*,tickers:calls.append(('quarter',next(iter(tickers)))) or 0)
    monkeypatch.setattr(collectors_financials_delivery,'_post',lambda *a:0)
    monkeypatch.setattr(collectors_financials_delivery,'_stamp_step',lambda *a:None)
    assert collectors_financials_backfill.backfill_bank_financials(force=True,ticker='INFB')==1
    assert calls==[('discover','INFB'),('annual','INFB'),('quarter','INFB')]
    from collection_ops.model import parse_receipts
    receipts=parse_receipts(capsys.readouterr().out.splitlines())
    assert any(r['ok'] is False and r['reason']==reason and r['stage']=='bank_history/INFB/catalog' for r in receipts)
    assert {f['value_text'] for f in catalogue_facts.get_facts(dataset='bank_history') if f['field']=='status'}=={'partial'}


def test_empty_failed_harvest_is_not_a_success(monkeypatch):
    monkeypatch.setattr(catalogue_history, "harvest_historical_quarters", lambda *a, **kw: {"rows": [], "errors": ["download failed"]})
    assert collectors_financials_backfill.backfill_company_quarter_history("BANK") == 1


def test_discovery_failure_is_not_silently_an_empty_feed(monkeypatch):
    def failed(*args, **kwargs):
        raise RuntimeError("HTTP 503")
    monkeypatch.setattr(catalogue_sources, "_json_get", failed)
    with pytest.raises(RuntimeError, match="issuer 27, page 1"):
        catalogue_history.unified_quarterly_records(object(), 27)


def test_quarterly_conflict_explains_both_missing_quarters():
    gaps = []
    _, series = subject_server_company_financials.derive_quarterly_series({
        "2025Q1": {"revenue": 1143, "net_income": 24},
        "2025Q2": {"revenue": 2491, "net_income": 49},
        "2025Q3": {"revenue": 3876, "net_income": 90},
    }, {"2025": {"revenue": 3564, "net_income": 160}}, issues=gaps)
    assert "2025Q3" not in series["net_profit"]
    assert "2025Q4" not in series["net_profit"]
    assert any(g["period"] == "2025Q3" and g["code"] == "INCONSISTENT_CUMULATIVE_INCOME" for g in gaps)
    assert any(g["period"] == "2025Q4" and g["code"] == "MISSING_COMPARATIVE_INPUT" for g in gaps)


def test_br_bn_published_zero_is_not_a_missing_income_line():
    def parsed(label):
        return {"sheets": [{"table_rows": [{"label": label, "numeric_values": [0.0]}]}]}
    assert catalogue_parsing.compute_financial_ratios(parsed("6. ЧИСТЫЙ ДОХОД ДО ОПЕРАЦИОННЫХ РАСХОДОВ"), None)["source_values"]["gross_profit"] == 0.0
    assert catalogue_parsing.compute_financial_ratios(parsed("9. ЧИСТАЯ ПРИБЫЛЬ ДО УПЛАТЫ НАЛОГОВ"), None)["source_values"]["operating_income"] == 0.0
    assert catalogue_parsing._row_value([]) is None
    assert catalogue_parsing.compute_financial_ratios(parsed("е. Итого беспроцентных доходов"), None)["source_values"]["noninterest_income"] == 0.0


def test_fresh_collector_reads_remote_rotation_checkpoint(catalog, monkeypatch):
    filing(catalog, "BANK", "12")
    monkeypatch.setattr(collectors_financials_backfill, "_bank_history_remote_attempt", lambda ticker: "2099-01-01T00:00:00+00:00")
    monkeypatch.setattr(catalogue_sync, "sync_company", lambda *args, **kw: pytest.fail("already repaired on production"))
    assert collectors_financials_backfill.backfill_bank_financials() == 0


@pytest.mark.parametrize("prior_status,force,expected", [("ok", False, []), ("partial", False, ["BANK"]), ("ok", True, ["BANK"])])
def test_complete_bank_history_is_not_recollected_unless_publication_failed_or_forced(catalog, monkeypatch, capsys, prior_status, force, expected):
    from types import SimpleNamespace
    from financial_ingestion import history_reuse
    filing(catalog, "BANK", "12")
    catalogue_facts.upsert_facts([
        {"entity_id": "12", "dataset": "bank_history", "field": "last_attempt", "value": "2000-01-01", "source": "collector"},
        {"entity_id": "12", "dataset": "bank_history", "field": "status", "value": prior_status, "source": "collector"},
    ])
    monkeypatch.setattr(history_reuse, "verified_history", lambda tickers: SimpleNamespace(complete_issuers={"BANK"}))
    calls = []
    monkeypatch.setattr(catalogue_sync, "sync_company", lambda ticker, *a, **k: calls.append(ticker) or {"errors": ["stop after selection"]})
    monkeypatch.setattr(collectors_financials_delivery, "_post", lambda *a, **k: 0)
    monkeypatch.setattr(collectors_financials_delivery, "_stamp_step", lambda *a, **k: None)
    collectors_financials_backfill.backfill_bank_financials(force=force)
    assert calls == expected
    if not expected:
        from collection_ops.model import outcome, parse_receipts
        receipts = parse_receipts(capsys.readouterr().out.splitlines())
        result = outcome({"invocation": "verified-history", "result": "success", "exit_code": 0, "receipts": receipts})
        assert result["status"] == "no_change"
        assert "1 issuers have verified history" in result["reason"]


def test_ifrs_api_distinguishes_an_unparsed_report_from_no_publication(catalog, monkeypatch, authenticated_reader):
    filing(catalog, "IPTB", "17", 2022, form="MSFO")
    monkeypatch.setattr(catalogue_filings, 'get_company_index', lambda ticker: {"org_id": "17"})
    body = TestClient(api.app).get("/api/company/IPTB/financials?form=MSFO").json()
    assert body["series"] == {}
    assert body["periods"] == []
    assert body["availability"] == "NO_PARSED_FINANCIALS"
    assert body["reports_available"] is True
    assert {"period": "2022", "code": "REPORT_NOT_PARSED"} in body["data_gaps"]


def test_history_fetch_bypasses_snapshot_cache_and_downloads_combined_book_once(monkeypatch):
    url = "https://example.org/bank.xlsx"
    monkeypatch.setattr(catalogue_filings, "get_report_urls", lambda *args: {
        "excel_url": url, "excel_url_form1": url,
    })
    monkeypatch.setattr(catalogue_sources, "_make_session", object)
    monkeypatch.setattr(catalogue_sources, "parse_excel_report_document", lambda *args: pytest.fail("history must read the current source"))
    calls = []
    parsed = {"ok": True, "sheets": []}
    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached", lambda session, url: calls.append(url) or parsed)
    data = catalogue_sources.fetch_report_excel_data("BRBN", "NSBU", 2024, 0, use_snapshot_cache=False)
    assert calls == [url]
    assert data["income"] is parsed and data["balance"] is parsed


def test_history_fetch_preserves_separate_statement_links(monkeypatch):
    monkeypatch.setattr(catalogue_filings, "get_report_urls", lambda *args: {
        "excel_url": "income.xlsx", "excel_url_form1": "balance.xlsx",
    })
    monkeypatch.setattr(catalogue_sources, "_make_session", object)
    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached", lambda session, url: {"ok": True, "url": url})
    data = catalogue_sources.fetch_report_excel_data("BANK", "NSBU", 2024, 0, use_snapshot_cache=False)
    assert data["income"]["url"] == "income.xlsx"
    assert data["balance"]["url"] == "balance.xlsx"


def test_history_missing_excel_has_actionable_failure(monkeypatch):
    monkeypatch.setattr(catalogue_filings, "get_report_urls", lambda *args: {"pdf_url": "report.pdf"})
    data = catalogue_sources.fetch_report_excel_data("BANK", "NSBU", 2015, 0, use_snapshot_cache=False)
    assert not data["ok"]
    assert "No Excel document" in data["error"]


@pytest.mark.parametrize("due_only", [False, True])
def test_scheduled_bank_history_respects_rotation_but_manual_repair_can_force(monkeypatch, due_only):
    import sys
    args = ["collector_financials.py", "--bank-history-only", "--bank-history-limit", "3"]
    if due_only:
        args.append("--bank-history-due-only")
    monkeypatch.setattr(sys, "argv", args)
    monkeypatch.setattr(collectors_financials_cli, "preflight", lambda *args, **kwargs: None)
    calls = []
    monkeypatch.setattr(collectors_financials_backfill, "backfill_bank_financials", lambda *args, **kwargs: calls.append((args, kwargs)) or 0)
    assert collectors_financials_cli.main() == 0
    assert calls == [((3,), {"force": not due_only, "ticker": None})]


def test_vps_history_worker_persists_catalog_and_does_not_duplicate_stateless_run():
    import ast
    import textwrap
    from pathlib import Path
    workflow = Path(".github/workflows/ci.yml").read_text()
    start = workflow.index("          def worker(")
    end = workflow.index("          for name, content in units.items():", start)
    source = textwrap.dedent(workflow[start:end])
    ast.parse(source)
    namespace = {}
    exec(compile(source, "VPS workers", "exec"), namespace)
    units = namespace["units"]
    history = units["/etc/systemd/system/uzstock-bank-history.service"]
    assert "-v uzstock_data:/app/data" in history
    assert "--bank-history-due-only --bank-history-limit 3" in history
    assert "--cpus 0.50" in history
    collector = units["/etc/systemd/system/uzstock-collector.service"]
    assert "BANK_HISTORY_BATCH=0" in collector
    assert "-v uzstock_data:/app/data" in collector
    assert "OnCalendar=*-*-* 02:00:00" in units["/etc/systemd/system/uzstock-bank-history.timer"]
    assert workflow.count("uzstock-bank-history.timer uzstock-financial-ingestion.timer uzstock-news-collector.timer") == 2


def test_explicit_cumulative_fourth_quarter_can_supply_a_missing_full_year(catalog):
    filing(catalog, "BANK", "12", 2019, 4)
    catalogue_financial_store.upsert_financials_cache("BANK", "NSBU", 2019, 4, {"revenue": 200, "net_income": 30})
    assert catalogue_snapshots.get_financials_series("BANK")["2019"]["revenue"] == 200
    assert catalogue_snapshots.get_financials_series_quarterly("BANK")["2019Q4"]["revenue"] == 200
    conn = catalog()
    assert conn.execute("SELECT COUNT(*) FROM catalog_financials WHERE quarter=0").fetchone()[0] == 0
    conn.close()


def test_q4_does_not_fill_holes_in_a_separately_filed_annual(catalog):
    filing(catalog, "BANK", "12", 2019, 4)
    filing(catalog, "BANKP", "12", 2019)
    catalogue_financial_store.upsert_financials_cache("BANK", "NSBU", 2019, 4, {"revenue": 200, "net_income": 30})
    catalogue_financial_store.upsert_financials_cache("BANKP", "NSBU", 2019, 0, {"net_income": 40})
    annual = catalogue_snapshots.get_financials_series("BANK")["2019"]
    assert "revenue" not in annual
    assert annual["net_income"] == 40
    assert catalogue_evidence.get_financial_value_passport("BANK", "2019", "net_revenue")["status"] == "NO_DATA"


def test_q4_fallback_requires_a_document_and_does_not_apply_to_ifrs(catalog):
    filing(catalog, "BANK", "12", 2020, 4, form="MSFO")
    catalogue_financial_store.upsert_financials_cache("BANK", "NSBU", 2019, 4, {"revenue": 200})
    catalogue_financial_store.upsert_financials_cache("BANK", "MSFO", 2020, 4, {"revenue": 300})
    assert catalogue_snapshots.get_financials_series("BANK") == {}
    assert catalogue_snapshots.get_financials_series("BANK", "MSFO") == {}


def test_q4_under_review_is_not_published_as_an_annual(catalog):
    import data_quality
    filing(catalog, "BANK", "12", 2019, 4)
    catalogue_financial_store.upsert_financials_cache("BANK", "NSBU", 2019, 4, {"revenue": 200})
    data_quality.set_publication_hold("BANK", "NSBU", 2019, 4, True, "unit review", "test")
    assert catalogue_snapshots.get_financials_series("BANK") == {}


def test_full_year_fallback_keeps_the_actual_q4_source_passport(catalog):
    import provenance
    filing(catalog, "BANK", "12", 2019, 4)
    report_id = provenance.upsert_report("12", "NSBU", "quarter", 2019, 4,
                                         excel_url="https://example.org/2019q4.xlsx")
    provenance.record_figures(report_id, [{"field": "revenue", "value": 200, "unit_scale": 1000}])
    provenance.set_state(report_id, "validated")
    catalogue_financial_store.upsert_financials_cache("BANK", "NSBU", 2019, 4, {"revenue": 200}, report_id)
    passport = catalogue_evidence.get_financial_value_passport("BANK", "2019", "net_revenue")
    assert passport["status"] == "SOURCED"
    assert passport["source"]["stated_period"] == "2019Q4"
    assert passport["source"]["period_quarter"] == 4
    assert passport["source"]["excel_url"] == "https://example.org/2019q4.xlsx"


def test_known_quarter_without_workbook_link_is_recovered_then_skipped(catalog, monkeypatch):
    filing(catalog, "BANK", "12", 2023, 1)
    conn = catalog()
    with conn:
        conn.execute("UPDATE catalog_reports SET excel_url=NULL, excel_url_form1=NULL, published_at='2023-04-26'")
    conn.close()
    url = "https://example.org/2023q1.xlsx"
    monkeypatch.setattr(catalogue_history, "unified_quarterly_records", lambda *args: [{
        "accounting_id": "20231", "pdf_id": "123", "pub_date": "2023-04-26",
        "excel_url": url, "title": "Bank Q1",
    }])
    calls = []
    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached", lambda *args: calls.append(args[-1]) or {"ok": True, "reporting_date": "2023-03-31"})
    monkeypatch.setattr(catalogue_parsing, "compute_financial_ratios", lambda *args: {"source_values": {"revenue": 1000}})
    monkeypatch.setattr(catalogue_refresh, "_register_parse", lambda *args: None)
    first = catalogue_history.harvest_historical_quarters("BANK", session=object(), pace=0)
    assert first["added"] == 1
    assert catalogue_filings.get_report_urls("BANK", "NSBU", 2023, 1)["excel_url"] == url
    assert calls == [url]
    again = catalogue_history.harvest_historical_quarters("BANK", session=object(), pace=0)
    assert again["added"] == 0 and again["skipped"] == 1
    assert calls == [url]


def test_missing_annual_link_is_recovered_by_exact_id_without_guessing_a_year(catalog, monkeypatch):
    filing(catalog, "BANK", "12", 2015)
    conn = catalog()
    with conn:
        conn.execute("UPDATE catalog_reports SET excel_url=NULL, excel_url_form1=NULL")
    conn.close()
    monkeypatch.setattr(catalogue_snapshots, "_unified_statement_records", lambda *args: [
        {"period_type": "quarter", "accounting_id": "20150", "pub_date": "2016-07-01",
         "excel_url": "https://example.org/wrong-quarter.xlsx", "pdf_id": "9"},
        {"period_type": "annual", "accounting_id": "20150", "pub_date": "2016-07-01",
         "excel_url": "https://example.org/right-annual.xlsx", "pdf_id": "10"},
        {"period_type": "annual", "accounting_id": "unknown", "pub_date": "2014-07-01",
         "excel_url": "https://example.org/unknown-year.xlsx", "pdf_id": "11"},
    ])
    result = catalogue_history.repair_statement_links("BANK")
    assert result == {"repaired": [{"year": 2015, "quarter": 0}], "unresolved": []}
    assert catalogue_filings.get_report_urls("BANK", "NSBU", 2015, 0)["excel_url"] == "https://example.org/right-annual.xlsx"
    assert len(catalogue_filings.get_company_reports("BANK")) == 1


def test_newly_discovered_statement_gets_a_source_passport_on_its_first_parse(catalog):
    filing(catalog, "BANK", "12", 2019, 4)
    values = {"revenue": 200, "net_income": 30}
    report_id = catalogue_refresh._register_parse("BANK", "NSBU", 2019, 4, {"ok": True}, values)
    assert report_id is not None
    catalogue_financial_store.upsert_financials_cache("BANK", "NSBU", 2019, 4, values, report_id)
    passport = catalogue_evidence.get_financial_value_passport("BANK", "2019", "net_revenue")
    assert passport["status"] == "SOURCED"
    assert passport["source"]["report_id"] == report_id
    assert passport["source"]["stated_period"] == "2019Q4"


def test_a_late_q1_filed_after_the_q2_is_downloaded_and_an_older_q2_revision_is_not_kept(catalog, monkeypatch):
    # AGMKP filed its Q1 2023 on 2023-07-05, after the Q2 held (2023-07-31 in
    # its own row). Guessed from the publication date it read as an older Q2
    # revision and was never downloaded, leaving 2023Q1 empty.
    filing(catalog, "BANK", "12", 2023, 2)
    conn = catalog()
    with conn:
        conn.execute("UPDATE catalog_reports SET published_at='2023-07-31'")
    conn.close()
    headers = {"q1": ("Период квартала:", 1, "2023-03-31"), "old-q2": ("Период квартала:", 2, "2023-06-30")}
    monkeypatch.setattr(catalogue_history, "unified_quarterly_records", lambda *args: [
        {"accounting_id": "14398", "pdf_id": "1", "pub_date": "2023-07-05", "excel_url": "q1", "title": "Q1"},
        {"accounting_id": "14390", "pdf_id": "2", "pub_date": "2023-07-20", "excel_url": "old-q2", "title": "Q2"},
    ])

    def parse(session, url):
        label, quarter, stated = headers[url]
        return {"ok": True, "reporting_date": stated,
                "sheets": [{"table_rows": [{"label": label, "numeric_values": [quarter]}]}]}

    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached", parse)
    monkeypatch.setattr(catalogue_parsing, "compute_financial_ratios", lambda *args: {"source_values": {"revenue": 1000}})
    monkeypatch.setattr(catalogue_refresh, "_register_parse", lambda *args: None)
    result = catalogue_history.harvest_historical_quarters("BANK", session=object(), pace=0)
    assert [(r["year"], r["quarter"]) for r in result["rows"]] == [(2023, 1)]
    assert result["skipped"] == 1
    assert catalogue_filings.get_report_urls("BANK", "NSBU", 2023, 1)["excel_url"] == "q1"
    assert catalogue_filings.get_report_urls("BANK", "NSBU", 2023, 2)["excel_url"] != "old-q2"
