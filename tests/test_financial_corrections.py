"""Reviewed financial-organization corrections and their catalog integration."""
from __future__ import annotations

import reports_catalog as subject_reports_catalog
import catalogue.fields as catalogue_fields
import catalogue.financial_store as catalogue_financial_store
import catalogue.snapshots as catalogue_snapshots
import catalogue.facts as catalogue_facts
import catalogue.fields as catalogue_fields
import catalogue.filings as catalogue_filings
import catalogue.financial_store as catalogue_financial_store
import catalogue.snapshots as catalogue_snapshots

import importlib

import pytest
from fastapi.testclient import TestClient

import financial_corrections as fc
import reports_catalog as rc
import catalogue.fields as catalogue_fields
import catalogue.financial_store as catalogue_financial_store
import catalogue.snapshots as catalogue_snapshots
import catalogue.facts as catalogue_facts
import catalogue.fields as catalogue_fields
import catalogue.filings as catalogue_filings
import catalogue.financial_store as catalogue_financial_store
import catalogue.snapshots as catalogue_snapshots

api = importlib.import_module("api")


def test_v3_register_is_complete_unique_and_converted_to_catalog_units():
    rows = fc.financial_corrections()
    assert len(rows) == 460
    assert len({(r.ticker, r.period, r.field) for r in rows}) == 460

    agba = fc.corrections_for("agba", "2016q4")
    assert agba["total_assets"].value_thousands_uzs == 3_949_374_649.0
    assert agba["total_equity"].source_url == "https://openinfo.uz/ru/reports/to_pdf6001/"

    # The source uses a Unicode minus for this legitimate negative equity.
    assert fc.corrections_for("UZAS", "2017Q4")["total_equity"].value_thousands_uzs == pytest.approx(
        -29_927_795.4
    )
    # OpenInfo's FY2017 KVTS revenue is missing three zeroes.  Its FY2018
    # comparative reports the same figure at the correct statement scale.
    assert fc.corrections_for("KVTS", "2017Q4")["revenue"].value_thousands_uzs == 299_064_000.0


def test_unknown_ticker_or_period_has_no_overlay():
    assert fc.corrections_for("NOPE", "2025Q4") == {}
    assert fc.corrections_for("AGBA", "2099Q4") == {}
    assert fc.correction_periods_for("NOPE") == {}


def test_catalog_readers_apply_registered_values_after_cached_values(monkeypatch, tmp_path):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "corrections.db"))

    catalogue_financial_store.upsert_financials_cache("AGBA", "NSBU", 2016, 0, {
        "total_assets": 1.0,
        "total_equity": 2.0,
    })
    catalogue_financial_store.upsert_financials_cache("AGBA", "NSBU", 2023, 3, {
        "total_assets": 100.0,
        "total_equity": 3.0,
    })

    annual = catalogue_snapshots.get_financials_series("AGBA")
    assert annual["2016"]["total_assets"] == 3_949_374_649.0
    assert annual["2016"]["total_equity"] == 531_834_075.0
    # No 2017 row was cached, but the register's Add rows must still surface it.
    assert annual["2017"]["total_assets"] == 4_981_542_046.0

    quarterly = catalogue_snapshots.get_financials_series_quarterly("AGBA")
    assert quarterly["2023Q3"]["total_equity"] == 9_785_156_539.0

    # OCBK's production cache currently has no 2023Q2 row at all.  The reviewed
    # register is sufficient to create the missing balance snapshot.
    correction_only = catalogue_snapshots.get_financials_series_quarterly("OCBK")
    assert correction_only["2023Q2"]["cash"] == 35_094_315.0
    assert correction_only["2023Q2"]["total_assets"] == 778_235_028.0

    latest = catalogue_snapshots.get_all_financials()["AGBA"]
    assert latest["total_equity"] == 9_785_156_539.0
    assert latest["balance"]["equity_end"] == 9_785_156_539.0
    assert latest["annual"]["total_assets"] == 3_949_374_649.0
    assert latest["annual"]["balance"]["assets_end"] == 3_949_374_649.0


def test_every_registered_row_is_available_even_with_an_empty_cache(monkeypatch, tmp_path):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "empty-corrections.db"))
    tickers = sorted({row.ticker for row in fc.financial_corrections()})
    annual = {ticker: catalogue_snapshots.get_financials_series(ticker) for ticker in tickers}
    quarterly = {ticker: catalogue_snapshots.get_financials_series_quarterly(ticker) for ticker in tickers}

    for correction in fc.financial_corrections():
        if correction.period.endswith("Q4"):
            fields = annual[correction.ticker][correction.period[:4]]
        else:
            fields = quarterly[correction.ticker][correction.period]
        assert fields[correction.field] == correction.value_thousands_uzs, (
            correction.ticker,
            correction.period,
            correction.field,
        )


def test_nsbu_corrections_cannot_create_ifrs_years_or_overwrite_ifrs(monkeypatch, tmp_path):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "standards.db"))
    monkeypatch.setattr(catalogue_snapshots, "_financials_enrich_enabled", lambda: True)
    monkeypatch.setattr(catalogue_snapshots, "_enrich_financials_from_facts", lambda *args: pytest.fail(
        "Unspecified-standard indicators must not enrich IFRS"))
    assert catalogue_snapshots.get_financials_series("IPTB", "MSFO") == {}
    assert catalogue_snapshots.get_financials_series_quarterly("IPTB", "MSFO") == {}
    catalogue_financial_store.upsert_financials_cache("IPTB", "MSFO", 2022, 0, {
        "total_assets": 100.0, "total_equity": 20.0,
    })
    catalogue_financial_store.upsert_financials_cache("IPTB", "MSFO", 2023, 1, {
        "total_assets": 110.0, "total_equity": 22.0,
    })
    annual = catalogue_snapshots.get_financials_series("IPTB", "MSFO")
    assert list(annual) == ["2022"]
    assert annual["2022"]["total_assets"] == 100.0
    assert annual["2022"]["total_equity"] == 20.0
    quarterly = catalogue_snapshots.get_financials_series_quarterly("IPTB", "MSFO")
    assert list(quarterly) == ["2023Q1"]
    latest = catalogue_snapshots.get_all_financials("MSFO")["IPTB"]
    assert latest["annual"]["total_assets"] == 100.0
    assert latest["annual"]["total_equity"] == 20.0


def test_approved_corrections_use_the_requested_standard_and_quarter(monkeypatch, tmp_path):
    import data_quality
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "approved-standards.db"))
    calls = []

    def approved(ticker, form, year, quarter):
        calls.append((ticker, form, year, quarter))
        return {"total_assets": 123.0} if form == "MSFO" else {"total_assets": 999.0}

    monkeypatch.setattr(data_quality, "approved_corrections_for", approved)
    catalogue_financial_store.upsert_financials_cache("BANK", "MSFO", 2024, 4, {"total_assets": 100.0})
    catalogue_financial_store.upsert_financials_cache("BANK", "MSFO", 2024, 0, {"total_assets": 100.0})
    assert catalogue_snapshots.get_financials_series("BANK", "MSFO")["2024"]["total_assets"] == 123.0
    assert catalogue_snapshots.get_financials_series_quarterly("BANK", "MSFO")["2024Q4"]["total_assets"] == 123.0
    assert calls == [("BANK", "MSFO", 2024, 0), ("BANK", "MSFO", 2024, 4)]


def test_every_correction_reaches_the_public_api_in_full_uzs(monkeypatch, tmp_path, authenticated_reader):
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "api-corrections.db"))
    monkeypatch.setattr(catalogue_filings, 'get_company_index', lambda ticker: {"org_id": ticker})

    def facts(org_id, dataset=None):
        if org_id != "UZAS":
            return []
        # Production carries an all-zero 2025 indicator placeholder for UZAS.
        # The reviewed Q4 register must win instead of being purged with it.
        return [
            {"field": field, "period": "2025", "value_num": 0.0}
            for field in ("total_assets", "total_equity", "total_liabilities", "cash")
        ]

    monkeypatch.setattr(catalogue_facts, 'get_facts', facts)
    monkeypatch.setattr(catalogue_filings, 'get_company_reports', lambda ticker: [])

    client = TestClient(api.app)
    responses = {}
    for ticker in sorted({row.ticker for row in fc.financial_corrections()}):
        responses[(ticker, "annual")] = client.get(
            f"/api/company/{ticker}/financials"
        ).json()
        responses[(ticker, "quarterly")] = client.get(
            f"/api/company/{ticker}/financials?freq=quarterly"
        ).json()

    for correction in fc.financial_corrections():
        annual = correction.period.endswith("Q4")
        body = responses[(correction.ticker, "annual" if annual else "quarterly")]
        period = correction.period[:4] if annual else correction.period
        assert period in body["periods"], (correction.ticker, correction.period)
        expected = correction.value_thousands_uzs
        # Income-statement corrections are filed year-to-date and the public
        # quarterly API deliberately presents a standalone three-month result.
        if correction.field == "operating_expenses" and correction.period[-1] != "1":
            prior = fc.corrections_for(
                correction.ticker, f"{correction.period[:4]}Q{int(correction.period[-1]) - 1}")
            expected -= prior["operating_expenses"].value_thousands_uzs
        public_field = "net_revenue" if correction.field == "revenue" else correction.field
        if any(gap.get("period") == period and gap.get("code") == "BALANCE_MISMATCH"
               and public_field in gap.get("fields", ()) for gap in body["data_gaps"]):
            # A registered balance whose sides disagree — as filed (TNGB
            # 2025Q3) — is withheld with its note, never shown as a figure.
            assert (correction.ticker, correction.period) in UNBALANCED_AS_REGISTERED
            assert period not in body["series"][public_field]["values"]
            continue
        withheld = {gap["code"] for gap in body["data_gaps"] if gap.get("period") == period
                    and gap.get("code") in WITHHELD_AS_REGISTERED and public_field in gap.get("fields", ())}
        if withheld:
            # A registered nought asset total (GRBK 2024, TNBN 2017) leaves no
            # balance; a registered balance that repeats the year before's
            # (IPKY 2021) is the filing's copy. Blank, with the note.
            assert period not in body["series"].get(public_field, {}).get("values", {})
            assert (correction.ticker, correction.period) in WITHHELD_AS_REGISTERED[withheld.pop()]
            continue
        if not expected and any(body["series"][public_field]["values"].values()):
            # A nought where the line is filled in other periods (GRBK 2024
            # total assets 0 beside 1.94 tn of liabilities) is shown blank
            # with its own note, never as a 0 (ТЗ v2, «ложный ноль»).
            assert period not in body["series"][public_field]["values"]
            assert any(gap.get("period") == period and gap.get("code") == "FALSE_ZERO"
                       and public_field in gap.get("fields", ()) for gap in body["data_gaps"]), (
                correction.ticker, correction.period, correction.field)
            continue
        assert body["series"][public_field]["values"][period] == pytest.approx(
            expected * catalogue_fields.NSBU_THOUSANDS_UZS
        ), (correction.ticker, correction.period, correction.field)


def test_reviewed_insurer_year_end_overlay_matches_current_source_column():
    import json
    from pathlib import Path
    from catalogue.parsing import extract_insurance_balance
    from tests.test_insurance_balance_consistency import workbook
    detail=json.loads((Path(__file__).parent/'fixtures/insurance_balance_filings.json').read_text())['UZAS_annual_307']
    filed=extract_insurance_balance(workbook(detail))
    registered=fc.corrections_for('UZAS','2025Q4')
    for field in ['total_equity','total_liabilities']:
        assert registered[field].value_thousands_uzs==pytest.approx(filed[field])
    # Closing amounts must reconcile with the explicitly filed assets.
    assert sum(registered[f].value_thousands_uzs for f in ['total_equity','total_liabilities'])==pytest.approx(filed['total_assets'])


# Registered periods whose balance does not add up, and why each stays so.
UNBALANCED_AS_REGISTERED = {
    # The filing's own error, copied faithfully: Openinfo report 1169
    # (to_pdf25777) states line 14 «Итого активов» 6 459 914 352 while 25 + 30
    # = line 31 = 5 238 374 535 + 1 311 539 817 = 6 549 914 352 thousand.
    ('TNGB', '2025Q3'): 'filing',
    # A bank row left to the bank-form review: line 25 «Итого обязательств»
    # 169 394 413 beside 12 201 759 061 of assets and 1 020 971 144 of equity.
    # The annual (to_pdf30536) is not in this catalogue to check it against.
    ('OCBK', '2025Q4'): 'unverified',
}


# Registered periods the company page withholds, by the note that says why.
WITHHELD_AS_REGISTERED = {
    # «14. Итого активов» 0 or blank, the totals typed one line too high
    # (to_pdf25104, to_pdf7696): a nought asset total is no balance.
    'NO_ASSET_TOTAL': {('GRBK', '2024Q4'), ('TNBN', '2017Q4')},
    # IPKY's 2021 annual (to_pdf18100) states its 2020 balance (to_pdf15587)
    # to the thousand beside a different income statement.
    'BALANCE_REPEATED': {('IPKY', '2021Q4')},
}


def test_no_registered_year_repeats_the_balance_of_the_year_before():
    """A reviewed year typed in from the wrong filing would show the year
    before's balance as its own. The only such pair in the register is the
    issuer's: IPKY files its 2020 balance again for 2021 (Openinfo
    to_pdf15587 and to_pdf18100 both state 6 956 685 328 / 1 191 171 477
    thousand), and the page withholds the later year."""
    years = {}
    for row in fc.financial_corrections():
        if row.period.endswith('Q4') and row.field in ('total_assets', 'total_equity'):
            years.setdefault((row.ticker, int(row.period[:4])), {})[row.field] = row.value_thousands_uzs
    repeated = {(ticker, f'{year}Q4') for (ticker, year), fields in years.items()
                if len(fields) == 2 and fields['total_assets'] and fields == years.get((ticker, year - 1))}
    assert repeated == WITHHELD_AS_REGISTERED['BALANCE_REPEATED']


def test_every_registered_balance_adds_up():
    """An insurer's liabilities are its net reserves (section II, стр.580−670)
    plus section III (стр.730+930). ALSM 2015, TMYS 2021 and UZINP 2019 were
    registered with section III alone — 1 582 186 200 beside 43 027 122 200 of
    assets and 17 380 099 900 of equity — and the company page printed a
    balance 56% short. Their filings (Openinfo to_pdf1996, to_pdf17800,
    to_pdf14467) add up with both sections."""
    periods = {}
    for row in fc.financial_corrections():
        periods.setdefault((row.ticker, row.period), {})[row.field] = row.value_thousands_uzs
    broken = {}
    for key, fields in periods.items():
        if not {'total_assets', 'total_equity', 'total_liabilities'} <= fields.keys() or not fields['total_assets']:
            continue
        gap = fields['total_assets'] - fields['total_equity'] - fields['total_liabilities']
        if abs(gap) > 0.001 * abs(fields['total_assets']):
            broken[key] = gap
    assert broken.keys() == UNBALANCED_AS_REGISTERED.keys()
    assert fc.corrections_for('ALSM', '2015Q4')['total_liabilities'].value_thousands_uzs == 25_647_022.3


def _register_only(monkeypatch, tmp_path, ticker, name=None):
    """The company page's annual answer for an issuer known only by the register."""
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / f"{ticker}.db"))
    monkeypatch.setattr(catalogue_filings, 'get_company_index',
                        lambda t: {"org_id": t, **({"company_name": name} if name else {})})
    monkeypatch.setattr(catalogue_facts, 'get_facts', lambda org_id, dataset=None: [])
    monkeypatch.setattr(catalogue_filings, 'get_company_reports', lambda t: [])
    return TestClient(api.app).get(f"/api/company/{ticker}/financials").json()


BALANCE = ("total_assets", "total_equity", "total_liabilities")


@pytest.mark.parametrize("ticker,year", [("GRBK", "2024"), ("TNBN", "2017")])
def test_a_registered_nought_asset_total_leaves_no_balance(monkeypatch, tmp_path, authenticated_reader, ticker, year):
    """GRBK's 2024 annual (Openinfo to_pdf25104) and TNBN's 2017 (to_pdf7696)
    put each total one line too high: «13. Другие активы» holds the asset
    total and «14. Итого активов» is 0 or blank; GRBK's «24. Другие
    обязательства» holds its liabilities and «25. Итого обязательств» is 0.
    The register copies the filed lines — assets 0, GRBK's liabilities 0 —
    and a reviewed year skipped the rule every filing is read by, so the page
    printed GRBK's liabilities as 0 beside 546.9 bn of equity. A nought asset
    total is no balance (catalogue.fields.usable_filing): the year stays a
    column, its balance lines are blank, and the note says the filing's
    asset total is empty instead of «not collected yet»."""
    body = _register_only(monkeypatch, tmp_path, ticker)
    assert year in body["periods"]
    for field in BALANCE:
        assert year not in (body["series"].get(field) or {}).get("values", {}), field
    notes = [g for g in body["data_gaps"] if g["period"] == year]
    assert {"period": year, "code": "NO_ASSET_TOTAL", "fields": list(BALANCE)} in notes
    assert not any(set(g.get("fields") or ()) & set(BALANCE) for g in notes if g["code"] != "NO_ASSET_TOTAL")


def test_a_registered_year_with_assets_and_equity_states_its_liabilities(monkeypatch, tmp_path, authenticated_reader):
    """The register adds GRBK's 2016–2022 «14. Итого активов» and «30. Итого
    собственного капитала» and nothing else, so the page showed those years
    with «Обязательства» blank. Line 25 is line 14 less line 30 on every bank
    balance (31 = 25 + 30 = 14): GRBK 2016 states 604 333 488 and 86 734 309
    thousand, so 517 599 179 — the same identity that already closes a blank
    equity."""
    body = _register_only(monkeypatch, tmp_path, "GRBK", "Garant Bank")
    liabilities = body["series"]["total_liabilities"]["values"]
    assert liabilities["2016"] == (604_333_488 - 86_734_309) * catalogue_fields.NSBU_THOUSANDS_UZS
    assert not any(g["code"] == "MISSING_FINANCIAL_FIELDS" and "total_liabilities" in g.get("fields", ())
                   for g in body["data_gaps"] if g["period"] == "2016")


def _file_bank_form(name, issuer_id, company=True):
    """Record a real bank balance (tests/fixtures/bank_forms_line_31.json) in
    the statement store, as the collector records the workbook it parsed."""
    import json
    from pathlib import Path
    from catalogue.storage import get_catalog_conn
    from financial_columns import nsbu, source_store

    filing = json.loads((Path(__file__).parent / "fixtures" / "bank_forms_line_31.json").read_text())[name]
    end = filing["period_end"]
    # TNBN's export leaves its reporting date blank; the store dates it.
    rows = [[number, ["Дата отчетности:", end] if cells[0].startswith("Дата отчетности") else cells]
            for number, cells in filing["rows"]]
    form = {"source_url": filing["source"], "source_coverage": {"complete": True},
            "sheets": [{"sheet": filing["sheet"], "source_rows": [{"row": n, "cells": c} for n, c in rows]}]}
    version = f"{name}-v1"
    payload = {"issuer_id": str(issuer_id), "standard": "NSBU", "scope": "separate", "period_end": end,
               "template": "bank", "currency": "UZS", "unit_scale": 1000, "quality": "valid",
               "source_forms": [form], "rows": nsbu.rows(form, template="bank"), "source_version": version,
               "source_coverage": {"complete": True, "issues": []}}
    c = get_catalog_conn()
    try:
        source_store._schema(c)
        with c:
            if company:
                c.execute("INSERT INTO catalog_companies(ticker,company_name,org_id) VALUES (?,?,?)",
                          (name.split("_")[0], name.split("_")[0], str(issuer_id)))
            c.execute("INSERT INTO financial_form_heads VALUES (?,?,?,?,?)",
                      (str(issuer_id), "NSBU", "separate", end, version))
            c.execute("INSERT INTO financial_form_versions VALUES (?,?,?,?,?,?,?)",
                      (version, str(issuer_id), "NSBU", "separate", end, json.dumps(payload), "2026-12-21"))
    finally:
        c.close()


def test_a_bank_year_whose_asset_total_sits_a_row_high_takes_line_31(monkeypatch, tmp_path, authenticated_reader):
    """TNBN's 2017 annual (Openinfo to_pdf7696) leaves «14. Итого активов» 0
    and types the total into «13. Другие активы», while its funding side is in
    place: 25 + 30 = 1 195 931 408 + 368 869 364 = «31. Итого обязательств и
    собственного капитала» = 1 564 800 772 thousand. Line 31 is the asset
    total by the form's construction, as form №1's 780 is for line 400 (CBSK
    2016), so the year has a balance, and the page says where its total is
    from. The register's nought «Итого активов» is the filed line 14."""
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "TNBN.db"))
    _file_bank_form("TNBN_2017", "TNBN")
    body = _register_only(monkeypatch, tmp_path, "TNBN", "Turonbank")
    series = body["series"]
    assert series["total_assets"]["values"]["2017"] == 1_564_800_772 * 1000
    assert series["total_equity"]["values"]["2017"] == 368_869_364 * 1000
    assert series["total_liabilities"]["values"]["2017"] == 1_195_931_408 * 1000
    notes = [g for g in body["data_gaps"] if g["period"] == "2017"]
    assert not any(g["code"] == "NO_ASSET_TOTAL" for g in notes)
    assert {"period": "2017", "code": "ASSETS_FROM_PASSIVE_TOTAL", "fields": ["total_assets"],
            "severity": "info"} in notes


def test_a_form_year_the_catalogue_lacks_names_its_line_31_total(monkeypatch, tmp_path, authenticated_reader):
    """A year the page adds from the bank form alone (no catalogue row, as
    GRBK 2021) takes its totals from the form, line 31 included, and says so
    just as a catalogued year does."""
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "XBNK.db"))
    _file_bank_form("TNBN_2017", "XBNK", company=False)
    body = _register_only(monkeypatch, tmp_path, "XBNK", "Xalq Banki")
    assert "2017" in body["periods"]
    assert body["series"]["total_assets"]["values"]["2017"] == 1_564_800_772 * 1000
    notes = [g for g in body["data_gaps"] if g["period"] == "2017"]
    assert [g["code"] for g in notes if g["code"] == "ASSETS_FROM_PASSIVE_TOTAL"] == ["ASSETS_FROM_PASSIVE_TOTAL"]


def test_a_bank_year_whose_funding_side_is_shifted_too_stays_without_a_balance(
        monkeypatch, tmp_path, authenticated_reader):
    """GRBK's 2024 annual (report 382) shifts its liabilities as well: «25.
    Итого обязательств» 0 and the total in «24. Другие обязательства», so 25
    + 30 = 546 908 188 is not line 31 = 1 941 579 982 and nothing confirms an
    asset total. The year keeps no balance, and the bank lines read off the
    same shifted rows — gross loans 797.0 bn, deposits 680.6 bn — stay
    withheld with it."""
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "GRBK.db"))
    _file_bank_form("GRBK_2024", "GRBK")
    body = _register_only(monkeypatch, tmp_path, "GRBK", "Garant Bank")
    for field in BALANCE + ("loans_gross", "customer_funds", "savings_deposits", "loans_to_deposits"):
        assert "2024" not in (body["series"].get(field) or {}).get("values", {}), field
    assert any(g["period"] == "2024" and g["code"] == "NO_ASSET_TOTAL" for g in body["data_gaps"])
    assert not any(g["code"] == "ASSETS_FROM_PASSIVE_TOTAL" for g in body["data_gaps"])


@pytest.mark.parametrize("name,ticker,assets", [("TNBN_2017", "TNBN", 1_564_800_772), ("GRBK_2024", "GRBK", None)])
def test_the_bank_form_totals_read_line_31_for_a_nought_asset_total(monkeypatch, tmp_path, name, ticker, assets):
    """The page reads a bank period's totals from its stored form
    (bank_history.cells(totals=True)), so the line-31 rule lives there: TNBN
    2017's nought line 14 is its line 31, with the lines it adds up from;
    GRBK 2024's 25 + 30 is not its 31, so no asset total is read."""
    from financial_columns import bank_history

    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / f"{ticker}.db"))
    _file_bank_form(name, ticker)
    year = name[-4:]
    cell = bank_history.cells(ticker, ticker, "bank", [year], totals=True).get(year, {}).get("total_assets")
    if assets is None:
        assert cell is None
        return
    assert int(cell["value"]) == assets
    assert cell["passive_total"] == {"filed": 0, "liabilities": 1_195_931_408, "equity": 368_869_364}


def test_the_passport_of_a_line_31_total_names_line_31(monkeypatch, tmp_path, authenticated_reader):
    """The value passport of TNBN 2017's total assets said «no parsed filing
    value» beside a shown 1 564.8 bn: it names the line and filing it is from,
    and the nought line 14 it stands in for."""
    import asyncio
    from server.company import financials

    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "TNBN.db"))
    _file_bank_form("TNBN_2017", "TNBN")
    _register_only(monkeypatch, tmp_path, "TNBN", "Turonbank")
    passport = asyncio.run(financials.financial_passport("TNBN", "2017", "total_assets"))
    assert passport["status"] == "PASSIVE_TOTAL"
    assert passport["value"] == 1_564_800_772 * 1000
    assert passport["filed_value"] == 0
    # The reason shows its own check, 25 + 30 = 31, so it can be read off
    # without opening the filing; the link is to the filing, as elsewhere.
    assert passport["liabilities"] == 1_195_931_408 * 1000
    assert passport["equity"] == 368_869_364 * 1000
    assert passport["filing_links"] == [{"url": "https://openinfo.uz/ru/reports/to_pdf7696/", "period": "2017",
                                         "code": ""}]


TOTALS = ["total_assets", "total_equity", "total_liabilities"]


def test_a_bank_year_whose_sides_disagree_says_so(monkeypatch, tmp_path, authenticated_reader):
    """GRBK's 2021 annual (Openinfo 261) states «14. Итого активов» 1 063 422 788
    thousand against «31.» = 25 + 30 = 604 333 488: its sides are 43% apart.
    The bank form refuses the three totals, and the page said «данные ещё не
    получены» (MISSING_FINANCIAL_FIELDS) as if the year had not been read.
    It is the reason a commercial balance gets (BNGP 2018): the sides do not
    agree, with both of them."""
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "GRBK.db"))
    _file_bank_form("GRBK_2021", "GRBK")
    body = _register_only(monkeypatch, tmp_path, "GRBK", "Garant Bank")
    assert "2021" in body["periods"]
    for field in TOTALS:
        assert "2021" not in (body["series"].get(field) or {}).get("values", {}), field
    notes = [g for g in body["data_gaps"] if g["period"] == "2021"]
    assert {"period": "2021", "code": "BALANCE_MISMATCH", "fields": TOTALS,
            "assets": 1_063_422_788 * 1000, "equity_and_liabilities": 604_333_488 * 1000} in notes
    assert not any(set(g.get("fields") or ()) & set(TOTALS) for g in notes if g["code"] != "BALANCE_MISMATCH")


def test_a_bank_year_with_no_asset_total_is_not_called_a_mismatch(monkeypatch, tmp_path, authenticated_reader):
    """GRBK 2024's sides disagree only because line 14 is nought: that is a
    blank total (NO_ASSET_TOTAL), not two totals of which one is wrong."""
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "GRBK.db"))
    _file_bank_form("GRBK_2024", "GRBK")
    body = _register_only(monkeypatch, tmp_path, "GRBK", "Garant Bank")
    codes = [g["code"] for g in body["data_gaps"] if g["period"] == "2024"]
    assert "NO_ASSET_TOTAL" in codes and "BALANCE_MISMATCH" not in codes
