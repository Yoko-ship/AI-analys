"""Restart, evidence and publication invariants for the durable PDF pipeline."""


from copy import deepcopy
import hashlib
import io
import json

import pytest
from reportlab.pdfgen import canvas

import ifrs_financials
import reports_catalog as rc
import catalogue.evidence as catalogue_evidence
import catalogue.filings as catalogue_filings
import catalogue.financial_store as catalogue_financial_store
import catalogue.periods as catalogue_periods
import catalogue.snapshots as catalogue_snapshots
import catalogue.storage as catalogue_storage
from financial_ingestion import documents, extract, publication, store, validation, worker


@pytest.fixture
def setup(tmp_path, monkeypatch):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.db"))
    monkeypatch.setenv("FINANCIAL_ARTIFACT_DIR", str(tmp_path / "originals"))
    monkeypatch.setattr(catalogue_financial_store, "_maybe_seed_financials", lambda *a: None)
    stream = io.BytesIO()
    pdf = canvas.Canvas(stream)
    pdf.drawString(20, 20, "Synthetic test document, not a real filing")
    pdf.save()
    content = stream.getvalue()
    entry = deepcopy(ifrs_financials.reviews()[0])
    entry.update(page_count=1, sha256=hashlib.sha256(content).hexdigest())
    for figure in entry["figures"].values():
        figure["page"] = 1
    monkeypatch.setattr(ifrs_financials, "reviews", lambda: [entry])
    monkeypatch.setattr(extract, "review_entries", lambda: ifrs_financials.reviews())
    c = catalogue_storage.get_catalog_conn()
    with c:
        for ticker, org in (("BRBN", "23"), ("BRBNP", "23"), ("OCBK", "99")):
            c.execute("INSERT INTO catalog_companies (ticker,company_name,org_id) VALUES (?,?,?)", (ticker, "Test bank", org))
        catalogue_filings._upsert_report(c, "BRBN", report_form="MSFO", period_type="annual", year=2024,
                          quarter=0, title="Test", published_at="2025-01-01", pdf_url=entry["pdf_url"],
                          excel_url=None, excel_url_form1=None, openinfo_report_id="test-1", object_id=None)
    c.close()
    return entry, content


def stage(setup):
    documents.discover(ticker="BRBN", processor=extract.processor_version())
    result = worker.run(max_jobs=4, fetch=lambda _: setup[1])
    assert all(r["ok"] for r in result["outcomes"])
    return result


def candidates():
    c = store.connect()
    try:
        return [dict(r) for r in c.execute("SELECT * FROM ingest_candidates").fetchall()]
    finally:
        c.close()


def test_shadow_never_publishes_and_marks_approved_unpublished(setup):
    result = stage(setup)
    assert result["processed"] == 2
    assert result["coverage"]["approved_unpublished"] == 1
    assert result["coverage"]["status"] == "PARTIAL"
    assert catalogue_snapshots.get_financials_series("BRBN", "MSFO") == {}
    assert publication.snapshots("BRBN") == []


def test_atomic_publication_reader_units_passport_and_issuer_binding(setup):
    stage(setup)
    # A parsed row, read from its filing (report 1).
    catalogue_financial_store.upsert_financials_cache("BRBN", "NSBU", 2024, 0, {"revenue": 99}, 1)
    result = publication.publish("brbn", actor="test-reviewer")
    assert result["published"] == 1
    assert catalogue_snapshots.get_financials_series("BRBNP", "MSFO")["2024"]["total_assets"] == 31_596_795_000
    assert catalogue_snapshots.get_financials_series("BRBN", "NSBU")["2024"]["revenue"] == 99
    passport = catalogue_evidence.get_financial_value_passport("BRBNP", "2024", "net_profit", "MSFO")
    assert passport["source"]["normalized_value"] == -1_367_921_000_000
    assert passport["source"]["file_hash"] == setup[0]["sha256"]
    assert documents.issuer_artifact("BRBNP", setup[0]["sha256"]) == setup[1]
    assert documents.issuer_artifact("OCBK", setup[0]["sha256"]) is None
    assert publication.publish("BRBN", actor="test-reviewer") == result
    assert store.status("23")["status"] == "PROCESSED"


def test_discovery_and_processing_are_idempotent(setup):
    stage(setup)
    for _ in range(3):
        documents.discover(ticker="BRBNP", processor=extract.processor_version())
        assert worker.run(max_jobs=4, fetch=lambda _: setup[1])["processed"] == 0
    assert len(candidates()) == 1


@pytest.mark.parametrize("published", [False, True])
@pytest.mark.parametrize("parser_label", [False, True])
def test_parser_upgrade_reuses_identical_candidate_without_reopening_publication(setup, monkeypatch, published, parser_label):
    if parser_label:
        from_review = validation.from_review
        def labeled(entry):
            payload = from_review(entry)
            payload.setdefault('extraction', {})['parser'] = extract.PARSER_VERSION
            return payload
        monkeypatch.setattr(validation, 'from_review', labeled)
    original_digest = store.digest
    def legacy_digest(value):
        if isinstance(value, list) and len(value) == 2 and isinstance(value[1], dict) and "classification" in value[1]:
            return original_digest([value[0], extract.processor_version(), value[1]])
        return original_digest(value)
    with monkeypatch.context() as legacy:
        legacy.setattr(store, "digest", legacy_digest)
        stage(setup)
    original = candidates()[0]
    if published:
        publication.publish("BRBN", actor="test-reviewer")
    before = publication.series("BRBN")
    monkeypatch.setattr(extract, "PARSER_VERSION", extract.PARSER_VERSION + "-upgrade")
    documents.discover(ticker="BRBN", processor=extract.processor_version())
    result = worker.run(max_jobs=4, fetch=lambda _: setup[1])
    assert all(row["ok"] for row in result["outcomes"])
    assert candidates() == [original]
    assert store.status("23")["approved_unpublished"] == (0 if published else 1)
    assert publication.series("BRBN") == before
    from financial_ingestion.bulk_report import build_report
    report = build_report(["BRBN"])
    source = report["issuers"][0]["sources"][0]
    assert source["no_current_candidates"] is False
    assert source["candidates"][0]["current_processor"] is True
    assert publication.publish("BRBN", actor="test-reviewer")["published"] == 1


def test_reviewing_unchanged_payload_reuses_candidate(setup):
    stage(setup)
    original = candidates()[0]
    reviewed = publication.propose(original["id"], json.loads(original["payload_json"]),
                                   actor="reviewer", reason="Confirmed original extraction")
    assert reviewed == original["id"]
    assert candidates() == [original]
    assert store.status("23")["sources"] == 1


def test_expired_worker_cannot_commit_after_reclaim(setup):
    documents.discover(ticker="BRBN", processor=extract.processor_version())
    old = store.claim(lease_seconds=-1)
    replacement = store.claim()
    assert replacement["id"] == old["id"]
    assert replacement["lease_token"] != old["lease_token"]
    with pytest.raises(ValueError, match="no longer owns"):
        documents.fetch_job(old, extract.processor_version(), fetch=lambda _: setup[1])
    assert store.status("23")["jobs"] == {"RUNNING": 1}
    documents.fetch_job(replacement, extract.processor_version(), fetch=lambda _: setup[1])
    assert store.status("23")["jobs"]["SUCCEEDED"] == 1


def test_failures_back_off_and_stop_after_three_attempts(setup):
    documents.discover(ticker="BRBN", processor=extract.processor_version())
    for attempt in range(1, 4):
        job = store.claim()
        assert job["attempts"] == attempt
        store.fail(job, RuntimeError("upstream unavailable"))
        assert store.claim() is None
        with store.transaction() as c:
            c.execute("UPDATE ingest_jobs SET available_at=0")
    assert store.claim() is None
    assert store.status("23")["jobs"] == {"FAILED": 1}
    assert store.status("23")["status"] == "PARTIAL"


def test_replacement_retains_original_and_does_not_change_publication(setup):
    stage(setup)
    publication.publish("BRBN", actor="reviewer")
    with store.transaction() as c:
        c.execute("UPDATE ingest_sources SET checked_at=1")
    documents.discover(ticker="BRBN", processor=extract.processor_version())
    changed = setup[1] + b"\n% replacement version\n"
    worker.run(max_jobs=4, fetch=lambda _: changed)
    assert store.status("23")["stale_publications"] == 1
    assert documents.read_artifact(setup[0]["sha256"]) == setup[1]
    assert documents.read_artifact(hashlib.sha256(changed).hexdigest()) == changed
    assert publication.passport("BRBN", "2024", "net_profit")["source"]["file_hash"] == setup[0]["sha256"]
    with pytest.raises(ValueError, match="No current"):
        publication.publish("BRBN", actor="reviewer", replace=True)


def test_ledger_revision_requeues_extraction_without_redownload(setup):
    stage(setup)
    setup[0]["period_evidence"] += " Reviewed again."
    documents.discover(ticker="BRBN", processor=extract.processor_version())
    result = worker.run(max_jobs=4, fetch=lambda _: pytest.fail("must reuse archive"))
    assert result["processed"] == 1
    assert len(candidates()) == 2


def test_unreviewed_document_is_visible_not_successfully_complete(setup, monkeypatch):
    monkeypatch.setattr(ifrs_financials, "reviews", lambda: [])
    stage(setup)
    assert store.status("23")["jobs"]["NEEDS_REVIEW"] == 1
    assert store.status("23")["unreviewed_sources"] == 1
    assert store.status("23")["status"] == "PARTIAL"
    with pytest.raises(ValueError, match="Validation failed"):
        publication.approve(candidates()[0]["id"], actor="reviewer", reason="checked")


def test_review_correction_is_immutable_and_requires_separate_approval(setup, monkeypatch):
    monkeypatch.setattr(ifrs_financials, "reviews", lambda: [])
    stage(setup)
    original = candidates()[0]
    payload = validation.from_review(setup[0])
    corrected = publication.propose(original["id"], payload, actor="reviewer", reason="Read exact statement columns")
    assert len(candidates()) == 2
    assert next(r for r in candidates() if r["id"] == original["id"])["payload_json"] == original["payload_json"]
    with pytest.raises(ValueError, match="No current"):
        publication.publish("BRBN", actor="publisher")
    publication.approve(corrected, actor="reviewer", reason="Checked page and units")
    publication.publish("BRBN", actor="publisher", candidate_ids=[corrected])
    assert store.status("23")["unreviewed_sources"] == 0


def test_first_migration_cannot_hide_existing_ifrs_years(setup):
    stage(setup)
    catalogue_financial_store.upsert_financials_cache("BRBN", "MSFO", 2023, 0, {"net_income": 42})
    with pytest.raises(ValueError, match="every legacy"):
        publication.publish("BRBN", actor="reviewer")
    assert publication.snapshots("BRBN") == []
    assert catalogue_snapshots.get_financials_series("BRBN", "MSFO")["2023"]["net_income"] == 42


def test_transaction_rolls_back_all_heads_if_second_write_fails(setup, monkeypatch):
    stage(setup)
    original = candidates()[0]
    payload = json.loads(original["payload_json"])
    payload["classification"].update(period_start="2023-01-01", period_end="2023-12-31", document_year=2023)
    for f in payload["figures"].values():
        f["column_year"] = 2023
    other = publication.propose(original["id"], payload, actor="reviewer", reason="test second period")
    publication.approve(other, actor="reviewer", reason="test")
    event = store.event
    calls = []
    def fail_second(c, entity_id, action, **kw):
        calls.append(action)
        if len(calls) == 2:
            raise RuntimeError("simulated storage failure")
        event(c, entity_id, action, **kw)
    monkeypatch.setattr(store, "event", fail_second)
    with pytest.raises(RuntimeError, match="simulated"):
        publication.publish("BRBN", actor="publisher")
    assert publication.snapshots("BRBN") == []
    c = store.connect()
    assert c.execute("SELECT COUNT(*) FROM ingest_snapshots").fetchone()[0] == 0
    c.close()


def test_replacement_is_explicit_and_rollback_restores_prior_snapshot(setup):
    stage(setup)
    first = publication.publish("BRBN", actor="publisher")["snapshots"][0]
    original = candidates()[0]
    payload = json.loads(original["payload_json"])
    payload["figures"]["net_income"]["raw_value"] = "-100"
    other = publication.propose(original["id"], payload, actor="reviewer", reason="test revision")
    publication.approve(other, actor="reviewer", reason="test revision")
    with pytest.raises(ValueError, match="Conflicting"):
        publication.publish("BRBN", actor="publisher", replace=True)
    with pytest.raises(ValueError, match="explicit revision"):
        publication.publish("BRBN", actor="publisher", candidate_ids=[other])
    publication.publish("BRBN", actor="publisher", replace=True, candidate_ids=[other])
    assert publication.series("BRBN")["2024"]["net_income"] == -100000
    publication.rollback(first, actor="publisher", reason="Revert test correction")
    assert publication.series("BRBN")["2024"]["net_income"] == -1_367_921_000


@pytest.mark.parametrize("change,code", [
    ({"unit_scale": None}, "UNIT_UNRESOLVED"),
    ({"scope": None}, "SCOPE_UNRESOLVED"),
    ({"period_end": "2023-12-31"}, "DOCUMENT_PERIOD_MISMATCH"),
    ({"period_end": None}, "PERIOD_UNRESOLVED"),
    ({"issuer_evidence": None}, "ISSUER_EVIDENCE_MISSING"),
])
def test_validator_blocks_ambiguous_metadata(setup, change, code):
    payload = validation.from_review(setup[0])
    payload["classification"].update(change)
    assert code in validation.validate(payload, page_count=1)["errors"]


def test_partial_separate_accounts_and_zero_are_valid_not_fabricated(setup):
    payload = validation.from_review(setup[0])
    payload["classification"]["scope"] = "separate"
    payload["figures"] = {"net_income": {"raw_value": "0", "raw_label": "Profit", "page": 1, "column_year": 2024}}
    check = validation.validate(payload, page_count=1)
    assert check["valid"]
    assert check["normalized_uzs"] == {"net_income": "0"}
    assert "PARTIAL_BALANCE" in check["warnings"]


def test_balance_mismatch_and_expense_sign_are_blocked(setup):
    payload = validation.from_review(setup[0])
    payload["figures"]["total_assets"]["raw_value"] = "1"
    payload["figures"]["interest_expense"]["raw_value"] = "1"
    check = validation.validate(payload, page_count=1)
    assert "BALANCE_MISMATCH" in check["errors"]
    assert "EXPENSE_SIGN_INVALID:interest_expense" in check["errors"]


def test_comparative_column_keeps_its_own_year(setup):
    payload = validation.from_review(setup[0])
    payload["classification"].update(role="COMPARATIVE", document_year=2025)
    assert validation.validate(payload, page_count=1)["valid"]
    payload["classification"]["role"] = "PRIMARY"
    assert not validation.validate(payload, page_count=1)["valid"]


def test_archive_api_and_pipeline_status(setup, authenticated_reader):
    import api
    from fastapi.testclient import TestClient
    stage(setup)
    client = TestClient(api.app)
    path = "/api/company/BRBN/financials/documents/" + setup[0]["sha256"]
    assert client.get(path).status_code == 404
    publication.publish("BRBN", actor="publisher")
    response = client.get(path)
    assert response.status_code == 200 and response.content == setup[1]
    assert client.get(path.replace("BRBN", "OCBK")).status_code == 404
    result = client.get("/api/company/BRBN/financials?form=MSFO").json()
    assert result["ingestion"]["published_periods"] == 1
    assert result["series"]["interest_income"]["values"]["2024"] == 4_473_647_000_000


def test_partial_bank_ifrs_gap_requires_interest_not_industrial_revenue(setup, authenticated_reader):
    import api
    from fastapi.testclient import TestClient
    setup[0]["figures"].pop("interest_income")
    setup[0]["figures"].pop("interest_expense")
    c = catalogue_storage.get_catalog_conn()
    with c:
        catalogue_filings._upsert_report(c, "BRBN", report_form="NSBU", period_type="annual", year=2024,
                          quarter=0, title="Bank", published_at=None, pdf_url=None,
                          excel_url="https://new-api.openinfo.uz/export?org_type=bank", excel_url_form1=None,
                          openinfo_report_id="bank", object_id=None)
    c.close()
    stage(setup)
    publication.publish("BRBN", actor="publisher")
    result = TestClient(api.app).get("/api/company/BRBN/financials?form=MSFO").json()
    assert result["availability"] == "PARTIAL"
    assert result["data_gaps"] == [{"period": "2024", "code": "MISSING_FINANCIAL_FIELDS", "fields": ["interest_income"]}]


def test_publication_date_is_not_a_financial_year():
    for form in ("NSBU", "MSFO", "Audition"):
        assert catalogue_periods._extract_year({"report_type": form, "pub_date": "2026-01-30", "properties": {"report_type": "annual"}}) is None


@pytest.mark.parametrize("properties", [
    {"report_title": "Financial statements 2024 and 2023"},
    {"reporting_year": 2024, "year": 2023},
])
def test_ambiguous_year_metadata_requires_original_statement(properties):
    assert catalogue_periods._extract_year({"properties": properties}) is None


def test_unknown_period_source_upsert_does_not_duplicate_or_merge_pdfs(setup):
    c = catalogue_storage.get_catalog_conn()
    with c:
        for url in ("https://openinfo.uz/media/a.pdf", "https://openinfo.uz/media/b.pdf"):
            for _ in range(2):
                catalogue_filings._upsert_report(c, "BRBN", report_form="Audition", period_type="annual", year=None,
                                  quarter=0, title="Unknown date", published_at="2026-01-30", pdf_url=url,
                                  excel_url=None, excel_url_form1=None, openinfo_report_id=url, object_id=None)
    assert c.execute("SELECT COUNT(*) FROM catalog_reports WHERE report_form='Audition'").fetchone()[0] == 2
    c.close()


def test_changed_processor_never_labels_new_extraction_with_old_version(setup):
    documents.discover(ticker="BRBN", processor=extract.processor_version())
    worker.run(max_jobs=1, fetch=lambda _: setup[1])
    setup[0]["period_evidence"] += " Updated review."
    worker.run(max_jobs=4, fetch=lambda _: pytest.fail("No fetch needed"))
    assert candidates()[0]["processor"] == extract.processor_version()
    assert store.status("23")["jobs"]["SUPERSEDED"] == 1


def test_parser_upgrades_do_not_consume_worker_budget_or_reopen_completed_work(setup):
    stage(setup)
    with store.transaction() as c:
        source = c.execute('SELECT * FROM ingest_sources').fetchone()
        for number in range(12):
            store.enqueue(c, source['id'], 'EXTRACT', f'obsolete-{number}',
                          version_id=source['latest_version'])
    # All replacements deduplicate against the already completed current job.
    assert worker.run(max_jobs=1)['processed'] == 0
    assert store.status('23')['jobs']['SUPERSEDED'] == 12
    assert len(candidates()) == 1
    setup[0]['period_evidence'] += ' New review version.'
    result = worker.run(max_jobs=1)
    assert result['processed'] == 0  # Discovery explicitly schedules upgrades.
    documents.discover(ticker='BRBN', processor='obsolete-next')
    result = worker.run(max_jobs=1)
    assert result['processed'] == 1 and result['outcomes'][0]['ok']
    assert len(candidates()) == 2
    assert any(c['processor'] == extract.processor_version() for c in candidates())


def test_corrupt_archive_blocks_publication_and_download(setup, monkeypatch):
    stage(setup)
    monkeypatch.setattr(documents.Path, "read_bytes", lambda _: b"corrupted")
    with pytest.raises(ValueError, match="corrupt"):
        publication.publish("BRBN", actor="publisher")
    assert publication.snapshots("BRBN") == []


def test_all_checked_in_reviews_validate():
    entries = extract.review_entries()
    assert len(entries) == 145
    assert {e["year"] for e in entries if e["ticker"] == "BRBN"} == set(range(2015, 2026))
    assert {e["ticker"] for e in entries} == {
        "BRBN", "OCBK", "DRBK", "GRBK", "IPTB", "SQBN", "AGBA", "ALKB",
        "HMKB", "IPKY", "TNGB", "TNBN", "MCBA", "UNVB", "TRSB", "UZMT",
    }
    for entry in entries:
        check = validation.validate(validation.from_review(entry), page_count=entry["page_count"])
        assert check["valid"], (entry["ticker"], entry["year"], check)
        assert len(entry["figures"]) == (8 if entry["ticker"] == "UZMT" else 9)
    periods = [(e["ticker"], publication.period_key(validation.from_review(e)["classification"]))
               for e in entries]
    assert len(set(periods)) == len(periods)
    assert {p for ticker, p in periods if ticker == "TRSB" and "Q" in p} == {"2018Q2", "2019Q2"}
    assert {e["year"] for e in entries if e["ticker"] == "IPTB"} == set(range(2014, 2026))
    octobank = next(e for e in entries if e["ticker"] == "OCBK")
    assert len(octobank["figures"]) == 9
    assert octobank["figures"]["interest_income"]["calculation"] == "sum"
    assert len(octobank["figures"]["interest_income"]["components"]) == 2


def test_reviewed_mcba_original_resolves_misprinted_comparative():
    entry = next(e for e in extract.review_entries()
                 if e["ticker"] == "MCBA" and e["year"] == 2024)
    check = validation.validate(validation.from_review(entry), page_count=entry["page_count"])
    assert entry["role"] == "PRIMARY"
    assert check["valid"]
    assert check["warnings"] == []
    assert entry["source_kind"] == "issuer_website"
    assert check["normalized_uzs"]["interest_expense"] == "-2201645000000"
    assert check["normalized_uzs"]["operating_income"] == "-25175000000"
    assert check["normalized_uzs"]["net_income"] == "-961328000000"
    assert check["normalized_uzs"]["total_assets"] == "23851358000000"


def test_unknown_dates_remain_distinct_in_public_library(setup):
    base = {"report_form": "MSFO", "period_type": "annual", "year": None, "quarter": 0}
    assert catalogue_filings._report_key({**base, "pdf_url": "a"}) != catalogue_filings._report_key({**base, "pdf_url": "b"})


def test_vps_pdf_worker_is_persistent_bounded_and_shadow_only():
    import textwrap
    from pathlib import Path
    workflow = Path(".github/workflows/ci.yml").read_text()
    start = workflow.index("          def worker(")
    end = workflow.index("          for name, content in units.items():", start)
    namespace = {}
    exec(compile(textwrap.dedent(workflow[start:end]), "VPS workers", "exec"), namespace)
    service = namespace["units"]["/etc/systemd/system/uzstock-financial-ingestion.service"]
    for required in ("-v uzstock_data:/app/data", "--memory 3g", "--cpus 1.0", "--pids-limit 256",
                     "financial_ingestion.bulk --workers 2 --ocr", "ExecStopPost=", "TimeoutStartSec=24h",
                     "--report /app/data/bulk-financial-report.json", "OMP_THREAD_LIMIT=1"):
        assert required in service
    # A scheduled oneshot stays "activating" while the PDF worker runs.
    capture = workflow.index('systemctl show uzstock-financial-ingestion.service -p ActiveState --value')
    remember = workflow.index('active|activating) touch "$ingestion_resume"')
    stop = workflow.index('systemctl stop "$service"', capture)
    resume = workflow.index('systemctl start --no-block uzstock-financial-ingestion.service', stop)
    assert capture < remember < stop < workflow.index('systemctl daemon-reload', stop) < resume
    assert 'if [ -e "$ingestion_resume" ]; then' in workflow[stop:resume]
    assert workflow.index('rm -f "$ingestion_resume"', resume) > resume
    assert "worker publish" not in service
    assert workflow.count("uzstock-financial-ingestion.timer uzstock-news-collector.timer") == 2


def test_scope_selection_keeps_series_and_passports_in_same_perimeter(setup):
    stage(setup)
    primary = candidates()[0]
    publication.publish('BRBN', actor='reviewer')
    payload = json.loads(primary['payload_json'])
    payload['classification']['scope'] = 'separate'
    payload['figures']['cash']['raw_value'] = '100'
    separate = publication.propose(primary['id'], payload, actor='reviewer', reason='Independent entity statements')
    publication.approve(separate, actor='reviewer', reason='Checked separate scope')
    publication.publish('BRBN', actor='reviewer', candidate_ids=[separate])
    assert publication.scopes('BRBN') == ['consolidated', 'separate']
    assert publication.series('BRBN', scope='separate')['2024']['cash'] == 100000
    assert publication.series('BRBN')['2024']['cash'] != 100000
    assert publication.passport('BRBN','2024','cash',scope='separate')['source']['perimeter'] == 'separate'
    assert publication.passport('BRBN','2024','cash',scope='consolidated')['source']['normalized_value'] != 100000000


def test_unavailable_scope_never_falls_back_to_another_or_legacy(setup):
    stage(setup)
    publication.publish('BRBN', actor='reviewer')
    assert publication.series('BRBN',scope='separate') is None
    assert publication.passport('BRBN','2024','cash',scope='separate')['status'] == 'NO_DATA'
    with pytest.raises(ValueError, match='scope'):
        publication.series('BRBN',scope='combined')


def test_scope_api_scales_once_and_binds_passport_to_requested_view(setup, authenticated_reader):
    from fastapi.testclient import TestClient
    import api
    stage(setup)
    publication.publish('BRBN',actor='reviewer')
    client=TestClient(api.app)
    result=client.get('/api/company/BRBN/financials?form=MSFO&scope=consolidated').json()
    assert result['scope']=='consolidated'
    assert result['available_scopes']==['consolidated']
    expected=publication.passport('BRBN','2024','net_profit',scope='consolidated')['source']['normalized_value']
    assert result['series']['net_profit']['values']['2024']==expected
    empty=client.get('/api/company/BRBN/financials?form=MSFO&scope=separate').json()
    assert empty['periods']==[] and empty['series']=={}
    assert client.get('/api/company/BRBN/financials/passport?form=MSFO&scope=separate&period=2024&field=net_profit').json()['status']=='NO_DATA'
    assert client.get('/api/company/BRBN/financials?form=NSBU&scope=separate').status_code==422
    assert client.get('/api/company/BRBN/financials?form=MSFO&scope=combined').status_code==422


@pytest.mark.parametrize(("filed_org", "status", "accepted"), [
    (528, "approved", True), (528, "withdrawn", False), (396, "approved", False),
])
def test_utyk_large_original_requires_matching_approved_openinfo_listing(setup, monkeypatch, filed_org, status, accepted):
    url = "https://openinfo.uz/media/msfo/cec77c76-f2ad-4f77-bc42-676280aa691a.pdf"
    metadata = dict(id=3297, organization_id=filed_org, organization_name="O'ztemiryo'lkonteyner",
                    status=status, pdf_url=url, report_form="MSFO", period_type="annual", published_at="2026-07-07")
    with store.transaction() as conn:
        src = documents.register(conn, org_id="528", ticker="UTYK", url=url, category="MSFO",
                                 metadata=metadata, processor="test")
    monkeypatch.setattr(ifrs_financials, "MAX_BYTES", 4)
    class Response:
        status_code = 200
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def raise_for_status(self): pass
        def iter_content(self, size): yield setup[1]
    monkeypatch.setattr(ifrs_financials.requests, "get", lambda *a, **kw: Response())
    job = store.claim(stages=("FETCH",), source_id=src)
    if not accepted:
        with pytest.raises(ValueError, match="download limit"):
            documents.fetch_job(job, "test")
        return
    documents.fetch_job(job, "test")
    with store.transaction() as conn:
        saved = conn.execute("SELECT v.sha FROM ingest_sources s JOIN ingest_versions v ON v.id=s.latest_version "
                             "WHERE s.id=?", (src,)).fetchone()
        assert saved["sha"] == hashlib.sha256(setup[1]).hexdigest()


def test_registered_issuer_original_needs_no_ledger_entry_and_is_refreshed(setup,monkeypatch):
    monkeypatch.setenv("FINANCIAL_SOURCE_POLICY", "reviewed_issuers")
    import socket
    monkeypatch.setattr(extract,'review_entries',lambda:[])
    monkeypatch.setattr(socket,'getaddrinfo',lambda *a,**kw:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('93.184.216.34',443))])
    url='https://new-issuer.example/arbitrary/yearly-statements.pdf'
    result=documents.register_issuer_source(ticker='BRBN',url=url,source_page='https://new-issuer.example/investors',actor='reviewer',reason='Verified catalog issuer owns source',processor=extract.processor_version())
    calls=[]
    def download(source,*,issuer_origin=None):
        calls.append((source,issuer_origin));return setup[1]
    monkeypatch.setattr(ifrs_financials,'download_pdf',download)
    worker.run(max_jobs=2)
    assert calls==[(url,'https://new-issuer.example/investors')]
    assert publication.snapshots('BRBN')==[]
    with store.transaction() as c:
        c.execute('UPDATE ingest_sources SET checked_at=1 WHERE id=?',(result['source'],))
    documents.discover(ticker='BRBN',processor='a-new-parser')
    c=store.connect()
    try:
        assert c.execute("SELECT COUNT(*) FROM ingest_jobs WHERE source_id=? AND stage='FETCH' AND state='QUEUED'",(result['source'],)).fetchone()[0]==1
        assert c.execute("SELECT COUNT(*) FROM ingest_jobs WHERE source_id=? AND processor='a-new-parser'",(result['source'],)).fetchone()[0]==1
    finally:c.close()


def test_issuer_registration_rejects_private_sources(setup,monkeypatch):
    monkeypatch.setenv("FINANCIAL_SOURCE_POLICY", "reviewed_issuers")
    import socket
    monkeypatch.setattr(socket,'getaddrinfo',lambda *a,**kw:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('127.0.0.1',443))])
    args=dict(ticker='BRBN',url='https://issuer.example/report.pdf',source_page='https://issuer.example/investors',actor='reviewer',reason='Verify',processor=extract.processor_version())
    with pytest.raises(ValueError,match='public addresses'):documents.register_issuer_source(**args)
    with pytest.raises(ValueError,match='public addresses'):documents.register_issuer_source(**{**args,'source_page':'https://another.example/investors'})


def test_linked_asset_origin_requires_exact_public_source_link(setup,monkeypatch):
    monkeypatch.setenv("FINANCIAL_SOURCE_POLICY", "reviewed_issuers")
    import socket
    import requests
    from contextlib import nullcontext
    from types import SimpleNamespace
    monkeypatch.setattr(socket,'getaddrinfo',lambda *a,**kw:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('93.184.216.34',443))])
    url='https://assets.example/reports/statement.pdf'
    args=dict(ticker='BRBN',url=url,source_page='https://issuer.example/investors',actor='reviewer',reason='Verified issuer link',processor=extract.processor_version())
    html=f'<a href="{url}">Audited financial statements</a>'.encode()
    monkeypatch.setattr(requests,'get',lambda *a,**kw:nullcontext(SimpleNamespace(status_code=200,iter_content=lambda _: [html])))
    result=documents.register_issuer_source(**args)
    c=store.connect()
    try:
        metadata=json.loads(c.execute('SELECT metadata_json FROM ingest_sources WHERE id=?',(result['source'],)).fetchone()[0])
        assert metadata['linked_document_origin']=='https://assets.example'
        assert metadata['source_page_sha256']
    finally:c.close()
    with pytest.raises(ValueError,match='linked by'):
        documents.register_issuer_source(**{**args,'url':'https://unlinked.example/statement.pdf'})


def test_unseen_report_extracts_both_columns_without_a_value_ledger(setup,monkeypatch):
    monkeypatch.setattr(extract,'review_entries',lambda:[])
    stream=io.BytesIO();doc=canvas.Canvas(stream)
    lines=['Example bank IFRS financial statements','Consolidated statement of financial position',
           'in thousands of UZS','31 December 2024                 31 December 2023',
           'Cash and cash equivalents    4    100,000    90,000',
           'Total assets    500,000    400,000','Total liabilities    300,000    250,000','Total equity    200,000    150,000']
    for i,line in enumerate(lines):doc.drawString(30,800-i*22,line)
    doc.showPage()
    lines=['Example bank IFRS financial statements','Consolidated statement of profit or loss','in thousands of UZS',
           'Year ended 31 December 2024                 31 December 2023',
           'Interest income    500,000    400,000','Interest expense    (100,000)    (90,000)',
           'Operating expenses    (200,000)    (180,000)','Profit before tax    220,000    150,000',
           'Profit for the year    190,000    120,000']
    for i,line in enumerate(lines):doc.drawString(30,800-i*22,line)
    doc.save()
    documents.discover(ticker='BRBN',processor=extract.processor_version())
    result=worker.run(max_jobs=2,fetch=lambda _:stream.getvalue())
    assert all(o['ok'] for o in result['outcomes'])
    rows=candidates()
    assert len(rows)==2
    payloads=[json.loads(r['payload_json']) for r in rows]
    assert {p['classification']['period_end'] for p in payloads}=={'2024-12-31','2023-12-31'}
    assert all(len(p['figures'])==9 for p in payloads)
    assert all(json.loads(r['checks_json'])['valid'] for r in rows)
    assert publication.snapshots('BRBN')==[]
    for row in rows:publication.approve(row['id'],actor='reviewer',reason='Verified statement pages')
    publication.publish('BRBN',actor='reviewer',candidate_ids=[r['id'] for r in rows])
    assert set(publication.series('BRBN'))=={'2024','2023'}


def _alternate_pdf_source(entry, content, *, org='23', processor=None):
    processor = processor or extract.processor_version()
    with store.transaction() as c:
        source = documents.register(c, org_id=org, ticker='BRBN' if org == '23' else 'OCBK',
                    url='https://openinfo.uz/media/audit_conclusion/alternate.pdf', category='Audition',
                    metadata={}, processor=processor)
    job = store.claim(stages=('FETCH',))
    documents.fetch_job(job, processor, fetch=lambda _: content)
    return store.claim(stages=('EXTRACT',))


def test_identical_attachment_reuses_review_by_issuer_hash_and_processor(setup, monkeypatch):
    stage(setup)
    job = _alternate_pdf_source(*setup)
    monkeypatch.setattr(extract, 'page_texts', lambda *a, **k: pytest.fail('identical reviewed bytes need no OCR'))
    ids = extract.extract_job(job, ocr=True)
    c = store.connect()
    try:
        assert c.execute('SELECT decision FROM ingest_reviews WHERE candidate_id=?', (ids[0],)).fetchone()[0] == 'APPROVED'
        assert c.execute("SELECT COUNT(*) FROM ingest_events WHERE action='review.reused'").fetchone()[0] == 1
        assert c.execute('SELECT state FROM ingest_jobs WHERE id=?', (job['id'],)).fetchone()[0] == 'SUCCEEDED'
    finally:
        c.close()
    assert publication.snapshots('BRBN') == []


def test_identical_attachment_does_not_borrow_another_issuers_review(setup, monkeypatch):
    stage(setup)
    job = _alternate_pdf_source(*setup, org='99')
    calls=[]
    monkeypatch.setattr(extract, 'page_texts', lambda *a, **k: (calls.append(True) or {1:'unresolved document'}, {'page_count':1}))
    ids=extract.extract_job(job)
    c=store.connect()
    try:assert c.execute('SELECT COUNT(*) FROM ingest_reviews WHERE candidate_id=?',(ids[0],)).fetchone()[0]==0
    finally:c.close()
    assert calls


def test_unreviewed_duplicate_is_still_unreviewed(setup, monkeypatch):
    stage(setup)
    with store.transaction() as c:c.execute('DELETE FROM ingest_reviews')
    job=_alternate_pdf_source(*setup)
    monkeypatch.setattr(extract,'page_texts',lambda *a,**k:pytest.fail('same processor can reuse extraction'))
    ids=extract.extract_job(job)
    c=store.connect()
    try:
        assert c.execute('SELECT COUNT(*) FROM ingest_reviews WHERE candidate_id=?',(ids[0],)).fetchone()[0]==0
        assert c.execute('SELECT state FROM ingest_jobs WHERE id=?',(job['id'],)).fetchone()[0]=='NEEDS_REVIEW'
    finally:c.close()


@pytest.mark.parametrize('changed', ['parser', 'bytes'])
def test_changed_parser_or_bytes_does_not_reuse_extraction(setup, monkeypatch, changed):
    stage(setup)
    original_processor=extract.processor_version()
    monkeypatch.setattr(extract,'review_entries',lambda:[])
    job=_alternate_pdf_source(setup[0], setup[1] + (b'\n% changed' if changed == 'bytes' else b''),
                              processor='a-different-parser' if changed == 'parser' else original_processor)
    calls=[]
    monkeypatch.setattr(extract,'page_texts',lambda *a,**k:(calls.append(True) or {1:'unresolved'}, {'page_count':1}))
    extract.extract_job(job)
    assert calls


def test_adding_older_consolidated_history_preserves_newest_separate_default(setup):
    stage(setup)
    original=candidates()[0]
    payload=json.loads(original['payload_json'])
    payload['classification']['scope']='separate'
    separate=publication.propose(original['id'],payload,actor='reviewer',reason='Separate statement')
    publication.approve(separate,actor='reviewer',reason='Verified source')
    publication.publish('BRBN',actor='reviewer',candidate_ids={separate})
    payload['classification'].update(scope='consolidated',period_start='2023-01-01',period_end='2023-12-31',document_year=2023)
    for figure in payload['figures'].values():figure['column_year']=2023
    older=publication.propose(original['id'],payload,actor='reviewer',reason='Older group statement')
    publication.approve(older,actor='reviewer',reason='Verified source')
    publication.publish('BRBN',actor='reviewer',candidate_ids={older})
    assert set(publication.series('BRBN'))=={'2024'}
    assert publication.snapshots('BRBN')[0]['scope']=='separate'
    assert set(publication.series('BRBN',scope='consolidated'))=={'2023'}
    assert publication.scopes('BRBN')==['consolidated','separate']


def test_default_scope_api_labels_newest_separate_history(setup, authenticated_reader):
    test_adding_older_consolidated_history_preserves_newest_separate_default(setup)
    from fastapi.testclient import TestClient
    from api import app
    result=TestClient(app).get('/api/company/BRBN/financials?form=MSFO').json()
    assert result['scope']=='separate'
    assert result['periods']==['2024']
    assert result['available_scopes']==['consolidated','separate']


def test_corporate_ifrs_uses_revenue_without_requesting_bank_interest_income(setup, authenticated_reader):
    import api
    from fastapi.testclient import TestClient
    figures=setup[0]['figures']
    figures['revenue']=figures.pop('interest_income')
    figures['revenue']['raw_label']='Revenue from contracts with customers'
    checks=validation.validate(validation.from_review(setup[0]),page_count=1)
    assert 'PARTIAL_INCOME' not in checks['warnings']
    stage(setup)
    publication.publish('BRBN',actor='test')
    result=TestClient(api.app).get('/api/company/BRBN/financials?form=MSFO&scope=consolidated').json()
    assert not result['data_gaps']


def test_reviewed_ifrs_replacement_emits_one_restatement_with_old_and_new_values(setup):
    from server.terminal import journal
    stage(setup)
    publication.publish('BRBN',actor='first-review')
    old=candidates()[0]
    payload=json.loads(old['payload_json'])
    payload['figures']['net_income']['raw_value']='-1400000'
    replacement=publication.propose(old['id'],payload,actor='reviewer',reason='Later audited restatement')
    publication.approve(replacement,actor='reviewer',reason='Source checked')
    for _ in range(2):publication.publish('BRBN',actor='reviewer',replace=True,candidate_ids=[replacement])
    events=journal.events(event='restatement')
    assert events['total']==1
    event=events['items'][0]
    assert event['ticker']=='BRBN' and event['standard']=='MSFO'
    assert event['details']['fields']['net_income']['original']<0
    assert event['details']['fields']['net_income']['comparative']<0


def test_catalog_labels_does_not_scan_unpublished_candidates_of_every_issuer(setup,monkeypatch):
    stage(setup)
    publication.publish('BRBN',actor='test')
    with store.transaction() as c:
        original=dict(c.execute('SELECT * FROM ingest_candidates LIMIT 1').fetchone())
        for i in range(30):
            c.execute('INSERT INTO ingest_candidates VALUES (?,?,?,?,?,?)',(f'unpublished-{i}',original['version_id'],'draft',original['payload_json'],original['checks_json'],store.now()))
    connect=store.connect;fetched=[]
    def tracked():
        conn=connect();execute=conn.execute
        def query(sql,params=()):
            result=execute(sql,params)
            if 'SELECT x.id FROM ingest_candidates' in sql:
                result=list(result);fetched.append(len(result))
            return result
        conn.execute=query
        return conn
    monkeypatch.setattr(store,'connect',tracked)
    assert publication.catalog_labels('BRBN')
    assert sum(fetched)==1


def test_published_corporate_ifrs_keeps_its_issuer_type(setup,monkeypatch):
    import catalogue.organization as organization
    monkeypatch.setattr(organization,'organization_kind',lambda ticker:'industry')
    stage(setup)
    publication.publish('BRBN',actor='test')
    assert publication.latest('BRBN')['org_type']=='jsc'


def test_public_status_joins_use_indexed_issuer_candidate_lookups(setup):
    # Correlated review/publication checks must not scan every historical
    # candidate for each source (production HMKB status alone took 3.16s).
    c=store.connect()
    try:
        for table,column in [('ingest_candidates','version_id'),('ingest_snapshots','candidate_id'),('ingest_jobs','source_id')]:
            plan=c.execute(f'EXPLAIN QUERY PLAN SELECT id FROM {table} WHERE {column}=?',('example',)).fetchall()
            assert all('SCAN ' not in str(row['detail']) for row in plan),(table,plan)
    finally:c.close()


def test_uzbekneftegaz_ordinary_share_reads_issuer_ifrs_and_its_archived_pdf(setup, monkeypatch):
    from catalogue import read_batch
    from issuer_financials import financial_snapshot

    entry, pdf_bytes = setup
    entry.update(ticker='UZNGP', org_id='735', issuer_name='Узбекнефтегаз', year=2025,
                 document_year=2025, period_start='2025-01-01', period_end='2025-12-31',
                 role='PRIMARY', scope='separate', currency='UZS', unit_scale=10**9,
                 pdf_url='https://openinfo.uz/media/int_report/dc843bd5-c97d-414b-8b1d-e6394737870c.pdf',
                 unit_evidence='В миллиардах узбекских сумов', figures={
                     'net_income': {'page': 1, 'raw_label': 'Чистая прибыль/(убыток) за год',
                                    'column_year': 2025, 'raw_value': '2525'}})
    securities = {'UZNG': {'isin': 'UZ7036270005'}, 'UZNGP': {'isin': 'UZ7036271003'}}
    monkeypatch.setattr(read_batch, 'securities', lambda: securities)
    with store.transaction() as c:
        c.execute("INSERT INTO catalog_companies (ticker,company_name,org_id) VALUES ('UZNGP','Узбекнефтегаз','735')")
        documents.register(c, org_id='735', ticker='UZNGP', url=entry['pdf_url'],
                           category='MSFO', metadata={'year': 2025}, processor=extract.processor_version())
    work = worker.run(max_jobs=2, fetch=lambda _: pdf_bytes, org_ids=['735'])
    assert all(r['ok'] for r in work['outcomes'])
    publication.publish('UZNGP', actor='test')
    assert publication.scopes('UZNGP') == ['separate']
    assert publication.scopes('UZNG') == ['separate']
    issuer = {'id': '735', 'name': 'Узбекнефтегаз', 'ticker': 'UZNG', 'tickers': list(securities),
              'sector': 'mining', 'isin': securities['UZNG']['isin']}
    assert financial_snapshot(issuer, 'ifrs', '2025', 'separate')['current_values']['net_income'] == 2_525_000_000
    assert documents.issuer_artifact('UZNG', entry['sha256']) == pdf_bytes
    # Conflicting registered organizations under one issuer-code prefix cannot authorize a read.
    securities['OCBK'] = {'isin': 'UZ7036279999'}
    assert publication.snapshots('UZNG') == []
    assert documents.issuer_artifact('UZNG', entry['sha256']) is None


def test_national_fund_q1_workbook_preserves_original_and_worksheet_cells(setup, tmp_path, monkeypatch):
    from pathlib import Path
    monkeypatch.setenv("FINANCIAL_BACKUP_DIR", str(tmp_path / "backups"))
    import asyncio
    from openpyxl import Workbook
    from financial_ingestion import maintenance
    from server.company.financial_routes import api_financial_document

    # Openinfo MSFO 3181. Column E is Q1, column D is an extended comparison.
    url = 'https://openinfo.uz/media/msfo/33ce9408-a087-4411-83d8-f310d423fa47.xlsx'
    wb = Workbook()
    wb.active.title = 'BS KPMG'
    sheet = wb.create_sheet('PL KPMG')
    sheet['D5'] = 'For the period 24 December 2024 - 31 December 2025'
    sheet['E5'] = 'For 1 Quarter 2026'
    sheet['B16'], sheet['D16'], sheet['E16'] = 'Profit for the period', 1403150, -417432.22806919005
    data = io.BytesIO()
    wb.save(data)
    content = data.getvalue()
    with store.transaction() as db:
        db.execute("INSERT INTO catalog_companies (ticker,company_name,org_id) VALUES ('UZNF','JSC UzNIF','1059')")
        registration = dict(org_id='1059', ticker='UZNF', url=url, category='MSFO',
                            metadata={}, processor=extract.processor_version())
        source = documents.register(db, **registration)
        # This source previously exhausted its retries in the PDF-only worker.
        db.execute("UPDATE ingest_jobs SET state='FAILED',processor=?,error=? WHERE source_id=?",
                   (documents.FETCH_VERSION, 'Source did not return a PDF', source))
        documents.register(db, **registration)
    run = worker.run(max_jobs=2, fetch=lambda _: content)
    assert run['processed'] == 2 and all(r['ok'] for r in run['outcomes']), run
    candidate, = candidates()
    payload = json.loads(candidate['payload_json'])
    assert payload['page_count'] == 2
    worksheet = payload['worksheet_evidence'][1]
    assert worksheet['sheet'] == 'PL KPMG'
    assert float(worksheet['cells']['E16']) == pytest.approx(sheet['E16'].value, abs=1e-9, rel=0)
    assert worksheet['cells']['D5'] != worksheet['cells']['E5']
    assert not publication.snapshots('UZNF')
    sha = hashlib.sha256(content).hexdigest()
    assert documents.read_artifact(sha) == content
    with store.connect() as db:
        artifact = db.execute('SELECT * FROM ingest_artifacts WHERE sha=?', (sha,)).fetchone()
        assert artifact['media_type'].endswith('spreadsheetml.sheet')
    reviewed = deepcopy(payload)
    reviewed.update(classification=dict(standard='MSFO', scope='separate', currency='UZS', unit_scale='1000000',
        period_start='2026-01-01', period_end='2026-03-31', document_year=2026, role='PRIMARY',
        issuer_evidence='JSC UzNIF', period_evidence=sheet['E5'].value, unit_evidence='Million UZS'),
        figures={'net_income':dict(raw_value=worksheet['cells']['E16'], raw_label='Profit for the period',
                                    page=2, sheet='PL KPMG', row=16, cell='E16', column_year=2026)})
    cid = publication.propose(candidate['id'], reviewed, actor='reviewer', reason='verified worksheet')
    publication.approve(cid, actor='reviewer', reason='verified worksheet')
    publication.publish('UZNF', actor='reviewer', candidate_ids=[cid])
    source = publication.passport('UZNF', '2026Q1', 'net_profit', scope='separate')['source']
    assert (source['sheet'], source['cell']) == ('PL KPMG', 'E16')
    response = asyncio.run(api_financial_document('UZNF',sha))
    assert response.body == content and response.media_type == artifact['media_type']
    assert response.headers['content-disposition'].endswith('.xlsx"')
    backed = maintenance.backup()
    assert maintenance.verify_backup(backed['path'])['verified']
    assert (Path(backed['path']).parent / 'objects' / (sha+'.xlsx')).read_bytes() == content
