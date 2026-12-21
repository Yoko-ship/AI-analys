"""An annual filing's own figures date it when its stamp cannot.

Each rule is tested both ways: the evidence that dates a filing, and the
nearest evidence that must not.
"""
from datetime import date

import pytest

import nsbu_period_evidence as evidence

TODAY = date(2026, 12, 21)


def balance(rid, opening, closing, label=None, funding=None):
    """A form 1 listing record; ``opening``/``closing`` are per-line amounts.

    Its two totals are the sums of the lines unless ``funding`` states the
    passive side's (opening, closing) otherwise.
    """
    lines = [{"title_id": n, "tnum": f"{n:03d}", "value1": o, "value2": c}
             for n, (o, c) in enumerate(zip(opening, closing), start=10)]
    sides = (sum(opening), sum(closing))
    lines += [{"title_id": 74, "tnum": "400", "value1": sides[0], "value2": sides[1]},
              {"title_id": 119, "tnum": "780", "value1": (funding or sides)[0], "value2": (funding or sides)[1]}]
    return {"id": rid, "reporting_year": label, "accounting_report": lines}


def income(rid, prior, current):
    return {"id": rid, "accounting_report": [
        {"title_id": n, "value1": p, "value2": 0.0, "value3": c, "value4": 0.0}
        for n, (p, c) in enumerate(zip(prior, current), start=100)]}


def bank(rid, closing):
    lines = [{"title_id": n, "value": v} for n, v in enumerate(closing, start=10)]
    return {"id": rid, "accounting_report": lines + [{"title_id": 208, "value": sum(closing)},
                                                     {"title_id": 234, "value": sum(closing)}]}


def bank_quarter(rid, opening, closing):
    lines = [{"title_id": n, "value1": o, "value2": c} for n, (o, c) in enumerate(zip(opening, closing), start=10)]
    return {"id": rid, "accounting_report": lines + [
        {"title_id": t, "value1": sum(opening), "value2": sum(closing)} for t in (208, 234)]}


def series(seed, n=8):
    return [float(seed * 1000 + i * 37 + 1) for i in range(n)]


Y2019, Y2020, Y2021, Y2022 = series(19), series(20), series(21), series(22)


def statement(rid, opening, closing, year=None, published="2022-06-30", prior=None, current=None, funding=None):
    inc = income(rid, prior, current) if prior is not None else None
    return evidence.statement(balance(rid, opening, closing, funding=funding), income=inc, year=year,
                              published_at=published)


def infer(*annuals, quarters=()):
    return evidence.infer_years(list(annuals), quarters, today=TODAY)


def test_opening_balance_that_is_a_known_closing_dates_the_next_year():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    undated = statement("2", Y2020, Y2021, published="2022-06-30")
    verdict = infer(known, undated)["2"]
    assert verdict["year"] == 2021
    assert {(link["kind"], link["anchor"]) for link in verdict["evidence"]} == {("opening", "1")}


def test_closing_balance_that_is_a_known_opening_dates_the_year_before():
    undated = statement("2", Y2020, Y2021, published="2022-06-30")
    known = statement("3", Y2021, Y2022, year=2022, published="2023-06-30")
    verdict = infer(known, undated)["2"]
    assert verdict["year"] == 2021
    assert [link["kind"] for link in verdict["evidence"]] == ["closing"]


def test_prior_year_income_that_is_a_known_years_income_dates_the_next_year():
    known = statement("1", [0.0] * 8, [0.0] * 8, year=2020, published="2021-06-30",
                      prior=series(5), current=series(6))
    undated = statement("2", [0.0] * 8, [0.0] * 8, published="2022-06-30", prior=series(6), current=series(7))
    verdict = infer(known, undated)["2"]
    assert verdict["year"] == 2021
    assert [link["kind"] for link in verdict["evidence"]] == ["prior_year"]


def test_bank_annual_is_dated_by_the_next_first_quarter_opening():
    # A bank's annual prints one column, so only a dated quarter can place it.
    undated = evidence.statement(bank("380", Y2021), published_at="2022-07-10")
    q1 = evidence.statement(bank_quarter("1110", Y2021, Y2022), year=2022, quarter=1)
    assert infer(undated, quarters=[q1])["380"]["year"] == 2021


def test_a_later_quarter_opening_is_not_a_year_end():
    # Banks open a quarterly balance at the start of the quarter, not the year.
    undated = evidence.statement(bank("380", Y2021), published_at="2022-07-10")
    q2 = evidence.statement(bank_quarter("1134", Y2021, Y2022), year=2022, quarter=2)
    assert infer(undated, quarters=[q2])["380"]["year"] is None


def test_lines_that_never_move_are_no_evidence():
    # Share capital and reserves carried unchanged through a year match every
    # neighbour; they cannot say which year follows which.
    still = [500.0, 200.0, 300.0, 400.0, 600.0, 700.0]
    known = statement("1", still + [1.0, 2.0], still + [3.0, 4.0], year=2020, published="2021-06-30")
    undated = statement("2", still + [8.0, 9.0], still + [5.0, 6.0], published="2022-06-30")
    verdict = infer(known, undated)["2"]
    assert verdict["year"] is None
    assert "no filing of known year" in verdict["reason"]


@pytest.mark.parametrize("agreeing", [evidence.MIN_LINES - 1])
def test_too_few_agreeing_lines_are_no_evidence(agreeing):
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    opening = Y2020[:agreeing] + [v + 500 for v in Y2020[agreeing:]]
    undated = statement("2", opening, Y2021, published="2022-06-30")
    assert infer(known, undated)["2"]["year"] is None


def test_a_minority_of_agreeing_lines_is_no_evidence():
    many_y2019, many_y2020 = series(19, 14), series(20, 14)
    known = statement("1", many_y2019, many_y2020, year=2020, published="2021-06-30")
    # Six lines agree, eight do not: under half.
    opening = many_y2020[:6] + [v + 500 for v in many_y2020[6:]]
    undated = statement("2", opening, series(21, 14), published="2022-06-30")
    assert infer(known, undated)["2"]["year"] is None
    # Rounding to whole thousands is still agreement.
    undated = statement("3", [round(v) + 0.4 for v in many_y2020], series(21, 14), published="2022-06-30")
    assert infer(known, undated)["3"]["year"] == 2021


def test_links_to_different_years_keep_the_filing_unresolved():
    first = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    # Its opening continues 2020, but its closing opens a filing of 2023.
    other = statement("3", Y2021, series(24), year=2023, published="2024-06-30")
    undated = statement("2", Y2020, Y2021, published="2024-06-30")
    verdict = infer(first, other, undated)["2"]
    assert verdict["year"] is None
    assert "more than one year: 2021, 2022" in verdict["reason"]


def test_a_year_held_by_a_consistent_filing_is_not_taken():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    holder = statement("9", series(40), series(41), year=2021, published="2022-05-01")
    undated = statement("2", Y2020, Y2021, published="2022-06-30")
    verdict = infer(known, holder, undated)["2"]
    assert verdict["year"] is None
    assert "filing 9 already holds" in verdict["reason"]


def test_two_undated_filings_claiming_one_year_are_both_refused():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    one = statement("2", Y2020, Y2021, published="2022-06-30")
    two = statement("3", Y2020, series(30), published="2022-07-30")
    verdicts = infer(known, one, two)
    assert verdicts["2"]["year"] is None and verdicts["3"]["year"] is None


def test_a_copy_of_a_known_filing_is_not_dated_as_its_neighbour():
    # A static balance repeated in a resubmission matches the year after it on
    # the opening side and itself on every side: that is a copy, not a year.
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30",
                      prior=series(5), current=series(6))
    copy = statement("2", Y2019, Y2020, published="2021-09-30", prior=series(5), current=series(6))
    verdict = infer(known, copy)["2"]
    assert verdict["year"] is None
    assert "repeats the filing for 2020" in verdict["reason"]


def test_of_two_undated_copies_the_later_publication_is_dated():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30",
                      prior=series(5), current=series(6))
    first = statement("2", Y2020, Y2021, published="2022-06-01", prior=series(6), current=series(7))
    resubmitted = statement("3", Y2020, Y2021, published="2022-06-20", prior=series(6), current=series(7))
    for order in ((known, first, resubmitted), (known, resubmitted, first)):
        verdicts = infer(*order)
        assert verdicts["3"]["year"] == 2021
        assert verdicts["2"]["year"] is None and "repeats the filing for 2021" in verdicts["2"]["reason"]


def test_a_year_that_had_not_ended_at_publication_is_refused():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    undated = statement("2", Y2020, Y2021, published="2021-12-30")
    verdict = infer(known, undated)["2"]
    assert verdict["year"] is None
    assert "had not ended" in verdict["reason"]


def test_a_run_of_undated_years_is_dated_from_one_known_end():
    known = statement("4", Y2022, series(23), year=2023, published="2024-06-30")
    run = [statement("1", series(18), Y2019, published="2020-06-30"),
           statement("2", Y2019, Y2020, published="2021-06-30"),
           statement("3", Y2020, Y2021, published="2022-06-30"),
           statement("5", Y2021, Y2022, published="2023-06-30")]
    verdicts = infer(known, *run)
    assert {fid: v["year"] for fid, v in verdicts.items()} == {"1": 2019, "2": 2020, "3": 2021, "5": 2022}


def test_a_filing_dated_one_way_and_contradicted_through_the_chain_is_withdrawn():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    later = statement("9", [0.0] * 8, [0.0] * 8, year=2024, published="2025-06-30",
                      prior=series(5), current=series(6))
    first = statement("2", Y2020, Y2021, published="2022-06-30")
    # "3" opens on the closing of "2", once "2" is dated 2021, but its income
    # statement is the prior year of the known 2024: 2022 and 2025 at once.
    second = statement("3", Y2021, Y2022, published="2026-06-30", prior=[0.0] * 8, current=series(5))
    verdicts = infer(known, later, first, second)
    assert verdicts["2"]["year"] == 2021
    assert verdicts["3"]["year"] is None


def test_a_quarter_label_does_not_overturn_an_annual_chain():
    # O'zbekneftgaz lists its 2017 quarters under 2016, its 2018 ones under
    # 2017: the "first quarter of 2017" opens on the closing of the 2017
    # annual. With 2016-2018 undated, 2814 is dated 2018 by the known 2019,
    # and 2187 is then put in 2017 by 2814 and in 2016 by the quarter. The
    # quarter's label must not withdraw 2814 and date 2187 (and 1140 after
    # it) a year early: 2187 stays unresolved instead.
    s15, s16, s17, s18, s19 = (series(n) for n in (15, 16, 17, 18, 19))
    known = statement("3280", s18, s19, year=2019, published="2020-06-30")
    run = [statement("2814", s17, s18, published="2019-06-30"),
           statement("2187", s16, s17, published="2018-06-30"),
           statement("1140", s15, s16, published="2017-06-30")]
    verdicts = infer(known, *run, quarters=[first_quarter("4993", s17, 2017)])
    assert verdicts["2814"]["year"] == 2018
    assert verdicts["2187"]["year"] is None
    assert verdicts["1140"]["year"] is None


# CBSK's 2021 annual (3871) files its closing assets and equity a hundred
# times over: «Всего по активу» 13 860 612 300 against «Всего по пассиву»
# 138 606 123. A column whose two totals do not add up is no evidence.
def hundredfold(values):
    return [v * 100 for v in values]


def test_a_closing_whose_totals_do_not_add_up_dates_nothing():
    # 2022 opens on the bad closing as filed (a copy of the error): without
    # the rule the copy would date it 2022.
    bad = statement("3871", Y2020, hundredfold(Y2021), year=2021, published="2022-04-08",
                    funding=(sum(Y2020), sum(Y2021)))
    copy = statement("4448", hundredfold(Y2021), Y2022, published="2023-06-30")
    assert infer(bad, copy)["4448"]["year"] is None


def test_an_opening_whose_totals_do_not_add_up_dates_nothing():
    bad = statement("4448", hundredfold(Y2021), Y2022, year=2022, published="2023-06-30",
                    funding=(sum(Y2021), sum(Y2022)))
    copy = statement("3871", Y2020, hundredfold(Y2021), published="2022-04-08")
    assert infer(bad, copy)["3871"]["year"] is None


def test_an_undated_filings_own_column_that_does_not_add_up_is_not_compared():
    known = statement("4448", Y2021, Y2022, year=2022, published="2023-06-30")
    # Its closing states the known opening line for line, but its passive
    # total is a tenth of its asset total: one side was typed in other units.
    undated = statement("3871", Y2020, Y2021, published="2022-04-08",
                        funding=(sum(Y2020), sum(Y2021) / 10))
    assert infer(known, undated)["3871"]["year"] is None


def test_a_column_without_its_totals_is_no_evidence():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    record = balance("2", Y2020, Y2021)
    record["accounting_report"] = [l for l in record["accounting_report"] if l["title_id"] not in (74, 119)]
    undated = evidence.statement(record, published_at="2022-06-30")
    assert infer(known, undated)["2"]["year"] is None


def test_totals_that_add_up_to_the_rounding_keep_the_column():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    undated = statement("2", Y2020, Y2021, published="2022-06-30",
                        funding=(sum(Y2020) + 1.0, sum(Y2021)))
    assert infer(known, undated)["2"]["year"] == 2021


def test_describe_names_the_links():
    known = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    verdict = infer(known, statement("2", Y2020, Y2021, published="2022-06-30"))["2"]
    assert evidence.describe(verdict) == "dated 2021 by its figures: opening 1 (2020) 10/10"


def bank_statement(rid, closing, year=None, published="2025-07-10", basis=None):
    return evidence.statement(bank(rid, closing), year=year, published_at=published, basis=basis)


def first_quarter(rid, opening, year):
    return evidence.statement(bank_quarter(rid, opening, [v + 7 for v in opening]), year=year, quarter=1)


def test_a_stated_year_a_dated_quarter_contradicts_is_redated():
    # Mikrokreditbank: 334 is listed as 2024 but closes on the opening of the
    # first quarter of 2024; 380, stamped in 2025, closes on that of 2025.
    stated = bank_statement("334", Y2021, year=2022, published="2023-06-16")
    undated = bank_statement("380", Y2022, published="2023-07-10")
    quarters = [first_quarter("939", Y2021, 2022), first_quarter("1110", Y2022, 2023)]
    verdicts = infer(stated, undated, quarters=quarters)
    assert verdicts["334"]["year"] == 2021 and verdicts["334"]["contradicts"] == 2022
    assert verdicts["380"]["year"] == 2022
    assert evidence.describe(verdicts["334"]).startswith("stated 2022 contradicted by its figures; dated 2021")


def test_a_reviewed_year_is_never_contradicted():
    reviewed = bank_statement("436", Y2021, year=2022, published="2023-07-09", basis="reviewed")
    verdicts = infer(reviewed, quarters=[first_quarter("939", Y2021, 2022)])
    assert "436" not in verdicts


def test_a_stated_year_with_mixed_evidence_stands():
    # One link agrees with the stated year, another names the next one.
    before = statement("1", Y2019, Y2020, year=2020, published="2021-06-30")
    after = statement("3", Y2022, series(23), year=2023, published="2024-06-30")
    stated = statement("2", Y2020, Y2022, year=2021, published="2022-06-30")
    assert infer(before, after, stated) == {}


def test_two_stated_filings_that_only_contradict_each_other_stand():
    # A copy of the next year's statement listed under the same label: each
    # contradicts the other, and neither's own date is beyond question.
    one = statement("1", Y2019, Y2020, year=2021, published="2022-06-30")
    two = statement("2", Y2020, Y2021, year=2021, published="2022-07-30")
    assert infer(one, two) == {}


# ---- the workbook header of a filing dated by its figures ---------------------

# Openinfo prints the filing's own stamp as the workbook's «Дата отчетности».
# Bunyodkor's 3300, KSCM's 3240 and ORGS's 3223 are stamped with the day they
# were uploaded, 303-392 days after the year their figures date them to, and
# the header check then refused the very figures that dated them.
@pytest.mark.parametrize("stated, published", [
    ("2021-01-26", "2021-01-26T10:00:00"),   # BNGP 3300, FY2019
    ("2020-11-13", "2020-11-13T09:00:00"),   # KSCM 3240, FY2019
    ("2020-11-23", "2020-11-26T12:00:00"),   # UTHK 3247, FY2019, stamped three days before
])
def test_an_upload_day_header_does_not_refuse_a_filing_dated_by_its_figures(stated, published):
    from catalogue.periods import header_period_conflict
    parsed = {"reporting_date": stated}
    assert header_period_conflict(parsed, 2019, 0, published, period_source="content") is None
    # The same header still refuses a year taken from the label.
    assert header_period_conflict(parsed, 2019, 0, published)
    assert header_period_conflict(parsed, 2019, 0, published, period_source="reported")


@pytest.mark.parametrize("stated, published", [
    ("2020-12-31", "2021-01-26T10:00:00"),   # a year-end: it names a period, the next one
    ("2019-06-30", "2021-01-26T10:00:00"),   # a half-year date, not the upload day
])
def test_a_header_that_is_not_the_upload_day_still_refuses_a_filing_dated_by_its_figures(stated, published):
    from catalogue.periods import header_period_conflict
    assert header_period_conflict({"reporting_date": stated}, 2019, 0, published, period_source="content")


@pytest.mark.parametrize("period_source, parsed_ok", [("content", True), ("reported", False)])
def test_a_catalogued_filing_dated_by_its_figures_is_parsed_despite_its_upload_day_header(
        tmp_path, monkeypatch, period_source, parsed_ok):
    import catalogue.history as catalogue_history
    import catalogue.parsing as catalogue_parsing
    import catalogue.storage as catalogue_storage
    from catalogue.filings import _upsert_report

    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.db"))
    url = "https://new-api.openinfo.uz/api/v2/reports/export-excel/?report_type=annual&org_type=jsc&report_id=3300"
    conn = catalogue_storage.get_catalog_conn()
    _upsert_report(conn, "BNGP", report_form="NSBU", period_type="annual", year=2019, quarter=0,
                   title="Годовой отчёт", published_at="2021-01-26T10:00:00", pdf_url=None, excel_url=url,
                   excel_url_form1=url, openinfo_report_id="3300", object_id=None, period_source=period_source)
    conn.commit()
    conn.close()
    monkeypatch.setattr(catalogue_history, "_parse_workbook_uncached",
                        lambda session, link: {"ok": True, "reporting_date": "2021-01-26"})
    monkeypatch.setattr(catalogue_parsing, "compute_filing_values",
                        lambda income, balance: {"source_values": {"total_assets": 1.0}})
    values = catalogue_history.parse_catalogued_report("BNGP", "NSBU", 2019, 0, session=object())
    assert bool(values) is parsed_ok


# ---- the catalogue sync, on Openinfo's own listings --------------------------

import json
from pathlib import Path

LISTINGS = json.loads((Path(__file__).parent / "fixtures" / "openinfo" / "annual_period_evidence.json")
                      .read_text(encoding="utf-8"))


def sync_listing(tmp_path, monkeypatch, ticker, family):
    import catalogue.financial_store as catalogue_financial_store
    import catalogue.sources as catalogue_sources
    import catalogue.storage as catalogue_storage
    import catalogue.sync as catalogue_sync
    import collectors.openinfo.transport as transport

    source = LISTINGS[ticker]
    org = source["org_id"]
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.db"))
    monkeypatch.setattr(catalogue_financial_store, "_maybe_seed_financials", lambda *args: None)
    monkeypatch.setattr(catalogue_sources, "_make_session", lambda: object())
    monkeypatch.setattr(catalogue_sources, "_fetch_main_results", lambda *args: ([], family))
    monkeypatch.setattr(catalogue_sources, "_unified_pdf_id_map", lambda *args: {
        key.lstrip("q"): {"pdf_id": 1, "pub_date": pub} for key, pub in source["published"].items()})
    labels = {str(r["id"]): r["reporting_year"] for r in source["form1_annual"]}

    def fetch(session, path, params=None):
        params = params or {}
        if path == f"/reports/accounting-report/{org}/":
            return source[f"{params['accounting_type']}_{params['report_type']}"] \
                if f"{params['accounting_type']}_{params['report_type']}" in source else []
        record = path.rstrip("/").rsplit("/", 1)[-1]
        if path.startswith(f"/reports/{family}/annual/") and record in labels:
            # The statement repeats the listing's stamp: a filing day, not a year-end.
            return {"id": int(record), "organization": {"id": int(org)},
                    "reporting_year": source.get("stamps", {}).get(record, f"{labels[record]}-06-30")}
        return []

    monkeypatch.setattr(catalogue_sources, "_json_get", fetch)
    monkeypatch.setattr(transport, "_json_get", fetch)
    result = catalogue_sync.sync_company(ticker, ticker, force=True, org_id=org)
    conn = catalogue_storage.get_catalog_conn()
    try:
        rows = {r["openinfo_report_id"]: (r["year"], r["period_source"]) for r in conn.execute(
            "SELECT * FROM catalog_reports WHERE ticker=? AND period_type='annual'", (ticker,))}
    finally:
        conn.close()
    return rows, result["errors"]


def test_cbsk_mis_stamped_annuals_are_dated_by_their_balance_chain(tmp_path, monkeypatch):
    # Chilonzor buyum savdo kompleksi files each annual under its approval
    # year: 2910, 3370 and 3871 are listed as 2020, 2021 and 2022 and were
    # dropped, leaving 2019-2021 blank. 3871 closes on the opening of the
    # 2022 annual 4448; 3370 and 2910 close on the openings of 3871 and 3370.
    rows, errors = sync_listing(tmp_path, monkeypatch, "CBSK", "jsc")
    assert {rid: rows[rid] for rid in ("2910", "3370", "3871", "4448")} == {
        "2910": (2019, "content"), "3370": (2020, "content"), "3871": (2021, "content"), "4448": (2022, "reported")}
    assert not [e for e in errors if "period unresolved" in e]


def test_mcba_bank_annuals_are_dated_by_first_quarter_openings(tmp_path, monkeypatch):
    # Mikrokreditbank: 334 is listed as 2024 but closes on the opening of the
    # first quarter of 2024; 380, stamped in 2025, closes on that of 2025.
    # 436 keeps its reviewed year; 300 has no dated neighbour and stays out.
    rows, errors = sync_listing(tmp_path, monkeypatch, "MCBA", "bank")
    assert rows == {"252": (2021, "reported"), "334": (2023, "content"), "380": (2024, "content"),
                    "436": (2025, "reported")}
    unresolved = [e for e in errors if "period unresolved" in e]
    assert len(unresolved) == 1 and unresolved[0].startswith("NSBU annual 300: period unresolved")
    assert "no filing of known year shares its figures" in unresolved[0]


def listing_statements(ticker, years):
    source = LISTINGS[ticker]
    form2 = {str(r["id"]): r for r in source["form2_annual"]}
    return [evidence.statement(r, income=form2.get(str(r["id"])), year=years.get(str(r["id"])),
                               published_at=source["published"].get(str(r["id"])))
            for r in source["form1_annual"]]


def test_thresholds_on_cbsks_own_filings():
    # Every pair of CBSK's dated annuals: a link between neighbours names the
    # right year, and no link between filings two or more years apart holds.
    years = {"1197": 2016, "1716": 2017, "2316": 2018, "2910": 2019, "3370": 2020,
             "3871": 2021, "4448": 2022, "4866": 2023, "5277": 2024, "5891": 2025}
    filings = listing_statements("CBSK", years)
    held = wrong = 0
    for target in filings:
        for anchor in filings:
            if anchor is target:
                continue
            for link in evidence.links(target, anchor):
                if link["holds"]:
                    held += 1
                    wrong += link["year"] != target["year"]
                elif abs(target["year"] - anchor["year"]) > 1:
                    assert link["lines"] < evidence.MIN_LINES or link["lines"] < 0.2 * link["compared"]
    # 26 of the 36 links between neighbours hold. Of the rest, two are 2016's
    # (1197), whose «Всего по активу» is left at nought in both columns so
    # neither column adds up, and the others are restatements.
    assert wrong == 0 and held == 26
