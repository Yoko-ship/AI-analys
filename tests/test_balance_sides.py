"""A balance is held to the passive total its own form states.

CBSK's 2021 annual (Openinfo 3871) types its asset side, equity and current
liabilities a hundred times over: «Всего по активу» 13 860 612 300 and
equity 9 978 228 230, against «Всего по пассиву» 138 606 123 and section II
38 823 840.7. Assets, equity and liabilities read off it agree with each other
(the identity fills the liabilities the form's arithmetic refused), so
BALANCE_MISMATCH, which compared only those three, let 13.86 trillion of
assets through. The form's own passive total is the witness it missed.
"""
import pytest

from catalogue import codecs, parsing

# (code, label, opening, closing), CBSK 3871 as filed.
CBSK_2021 = [
    (130, "ИТОГО ПО РАЗДЕЛУ I (012+022+030+090+100+110+120)", 83830333.1, 11057847130.0),
    (390, "ИТОГО ПО РАЗДЕЛУ II (стр. 140+190+200+210+320+370+380)", 12266231.1, 2802765170.0),
    (400, "ВСЕГО по активу баланса 130+390", 96096564.2, 13860612300.0),
    (410, "Уставной капитал (8300)", 29293055.7, 4393958360.0),
    (480, "ИТОГО ПО РАЗДЕЛУ I 410+420+430+440+450+460+470", 88752192.1, 9978228230.0),
    (490, "Долгосрочные обязательства, всего (стр.500+520+530+540+550+560+570+580+590)", 0.0, 0.0),
    (600, "Текущие обязательства, всего (стр.610+630+640+650+660+670+680+690+700+710+720+730+740+750+760)",
     7344372.2, 3882384070.0),
    (770, "ИТОГО ПО II РАЗДЕЛУ (стр. 490+600)", 7344372.2, 38823840.7),
    (780, "ВСЕГО по пассиву баланса (стр. 480+770)", 96096564.3, 138606123.0),
    (10, "Чистая выручка от реализации продукции (товаров, работ и услуг)", 42237150.9, 54464721.0),
    (270, "Чистая прибыль (убыток) отчетного периода (стр.240-250-260)", 20003865.4, 20299000.2),
]


def form(cells):
    return {"sheets": [{"table_rows": [{"label": label, "numeric_values": [float(code), begin, end]}
                                       for code, label, begin, end in cells]}]}


def test_the_parse_keeps_the_passive_total_the_form_states():
    values = parsing.compute_filing_values(form(CBSK_2021), form(CBSK_2021))["source_values"]
    assert values["total_assets"] == pytest.approx(13860612300.0)
    assert values["balance"]["funding_end"] == pytest.approx(138606123.0)
    assert values["balance"]["funding_start"] == pytest.approx(96096564.3)
    # It survives the cache's filed-balance block.
    stored = codecs._decode_balance_period(codecs._encode_balance_period(values["balance"]))
    assert stored["funding_end"] == pytest.approx(138606123.0)


def test_a_balance_without_a_passive_total_stores_none():
    cells = [c for c in CBSK_2021 if c[0] != 780]
    values = parsing.compute_filing_values(form(cells), form(cells))["source_values"]
    assert values["balance"].get("funding_end") is None


def filed(assets, equity, liabilities, stated, period="2021"):
    """One filed row in thousand UZS, as the series readers give it."""
    from server.company import financials
    rows = {period: {"total_assets": assets, "total_equity": equity, "total_liabilities": liabilities,
                     "revenue": 1.0, "net_income": 1.0, "stated_funding": stated}}
    kept, _, notes = financials.filed_balances(rows)
    return kept[period], [n for n in notes if n["code"] == "BALANCE_MISMATCH"]


def test_assets_the_stated_passive_total_contradicts_are_withheld_as_a_mismatch():
    kept, notes = filed(13860612300.0, 9978228230.0, 3882384070.0, 138606123.0)
    assert notes == [{"period": "2021", "code": "BALANCE_MISMATCH",
                      "fields": ["total_assets", "total_equity", "total_liabilities"],
                      "assets": 13860612300.0 * 1000, "equity_and_liabilities": 138606123.0 * 1000}]
    assert kept["total_assets"] is kept["total_equity"] is kept["total_liabilities"] is None
    assert kept["revenue"] == 1.0


def test_a_stated_passive_total_that_agrees_changes_nothing():
    kept, notes = filed(225240792.0, 185183885.97, 40056906.0, 225240792.0)
    assert not notes and kept["total_assets"] == 225240792.0


@pytest.mark.parametrize("factor", [10, 100, 1000, 0.01])
def test_any_power_of_ten_between_the_sides_is_a_mismatch(factor):
    assert filed(1e6 * factor, 0.8e6 * factor, 0.2e6 * factor, 1e6)[1]


def test_a_nought_passive_total_is_a_blank_cell_not_a_mismatch():
    # KVTS's nine months to 2026-09-30 leave «Всего по пассиву» at 0.
    assert not filed(517639225.5, 400000000.0, 117639225.5, 0.0)[1]


@pytest.fixture
def catalogue(monkeypatch, tmp_path):
    import catalogue.storage as catalogue_storage
    monkeypatch.setenv("CATALOG_DB_PATH", str(tmp_path / "catalog.db"))
    conn = catalogue_storage.get_catalog_conn()
    with conn:
        conn.execute("INSERT INTO catalog_companies (ticker, company_name, org_id) VALUES ('CBSK', 'CBSK', '633')")
    conn.close()


def cache_form(year, quarter, cells):
    from catalogue import financial_store
    values = parsing.compute_filing_values(form(cells), form(cells))["source_values"]
    financial_store.upsert_financials_cache("CBSK", "NSBU", year, quarter, values)


def page(freq):
    import asyncio
    from server.company import financials
    return asyncio.run(financials.financial_series("CBSK", freq, "NSBU"))


def test_the_annual_view_withholds_cbsk_2021(catalogue):
    cache_form(2021, 0, CBSK_2021)
    data = page("annual")
    for name in ("total_assets", "total_equity", "total_liabilities"):
        assert "2021" not in (data["series"].get(name) or {}).get("values", {})
    note = next(g for g in data["data_gaps"] if g["code"] == "BALANCE_MISMATCH" and g["period"] == "2021")
    assert note["equity_and_liabilities"] == pytest.approx(138606123.0 * 1000)
    assert data["series"]["net_revenue"]["values"]["2021"] == pytest.approx(54464721.0 * 1000)


def test_a_quarter_is_held_to_its_stated_passive_total_too(catalogue):
    # The half-year beside it lets the third quarter's flows be derived, so
    # the quarter is a column and its note is shown.
    cache_form(2021, 2, CBSK_2021)
    cache_form(2021, 3, CBSK_2021)
    data = page("quarterly")
    assert "2021Q3" in data["periods"]
    assert "2021Q3" not in (data["series"].get("total_assets") or {}).get("values", {})
    assert any(g["code"] == "BALANCE_MISMATCH" and g["period"] == "2021Q3" for g in data["data_gaps"])


def test_a_real_workbook_keeps_its_passive_total():
    # The exported layout carries source cells, read against the form's known
    # line codes: 780 must be one of them (CBSK nine months 2026).
    import json
    from pathlib import Path
    stored = json.loads((Path(__file__).parent / "fixtures" / "openinfo" / "cbsk_2026q3_stored_form.json")
                        .read_text(encoding="utf-8"))["form"]
    values = parsing.compute_filing_values(stored, stored)["source_values"]
    assert values["balance"]["funding_end"] == pytest.approx(values["total_assets"])


def test_a_ratio_struck_on_a_withheld_balance_goes_with_it():
    # filed_balances withholds the totals; ROA, worked out by the feed from the
    # ×100 assets (CBSK 2021: 0.15%), must not stay beside the note.
    from server.company import quality_marks
    data = {"series": {"roa": {"unit": "%", "money": False, "values": {"2021": 0.15, "2020": 20.82}},
                       "net_margin": {"unit": "%", "money": False, "values": {"2021": 37.3}}},
            "data_gaps": [{"period": "2021", "code": "BALANCE_MISMATCH",
                           "fields": ["total_assets", "total_equity", "total_liabilities"],
                           "assets": 1.386e16, "equity_and_liabilities": 1.386e14}]}
    data = quality_marks.apply(data)
    assert data["series"]["roa"]["values"] == {"2020": 20.82}
    assert data["series"]["net_margin"]["values"] == {"2021": 37.3}
    assert [g["code"] for g in data["data_gaps"]] == ["BALANCE_MISMATCH"]


def correct(**fields):
    import data_quality
    for field, value in fields.items():
        data_quality.apply_correction({"ticker": "CBSK", "form": "NSBU", "year": 2021, "quarter": 0, "field": field,
                                       "value_thousands_uzs": value, "source_url": "https://openinfo.uz/reports/jsc/annual/3871",
                                       "source_reference": "2021, F1", "reason": "Отчёты 2022 года называют в сто раз меньше"}, "owner")


def shown(freq, period):
    series = page(freq)["series"]
    return [((series.get(name) or {}).get("values") or {}).get(period) for name in ("total_assets", "total_equity", "total_liabilities")]


def stale_liabilities(source):
    """Liabilities worked out from the wrong totals (13 860 612 300 less
    9 978 228 230), kept by an earlier parse of the filing or by the feed."""
    import catalogue.storage as catalogue_storage
    conn = catalogue_storage.get_catalog_conn()
    with conn:
        if source == "row":
            conn.execute("UPDATE catalog_financials SET total_liabilities=3882384070.0 WHERE ticker='CBSK' AND year=2021")
        elif source == "feed":
            conn.execute("INSERT INTO facts (entity_id, dataset, period, field, value_num, source, fetched_at) "
                         "VALUES ('633', 'financial_indicators', '2021', 'total_liabilities', 3882384070.0, 'openinfo', '2026-12-01')")
    conn.close()


@pytest.mark.parametrize("source", [None, "row", "feed"])
def test_a_corrected_balance_is_shown_whatever_kept_its_old_liabilities(catalogue, source):
    # The auditor corrects lines 400 and 480 and leaves 770, right as filed.
    cache_form(2021, 0, CBSK_2021)
    stale_liabilities(source)
    correct(total_assets=138606123.0, total_equity=99782282.3)
    assert shown("annual", "2021") == pytest.approx([138606123e3, 99782282.3e3, 38823840.7e3])
    assert not [g for g in page("annual")["data_gaps"] if g["code"] == "BALANCE_MISMATCH"]


@pytest.mark.parametrize("line", [{"total_assets": 138606123.0}, {"total_equity": 99782282.3}, {"total_liabilities": 38823840.7}])
@pytest.mark.parametrize("source", [None, "row", "feed"])
def test_one_corrected_line_of_a_wrong_balance_shows_no_balance_and_why(catalogue, source, line):
    # Line 400 alone used to publish assets of 138 bn over liabilities of 3 882.
    cache_form(2021, 0, CBSK_2021)
    stale_liabilities(source)
    correct(**line)
    data = page("annual")
    assert shown("annual", "2021") == [None, None, None]
    assert [g["code"] for g in data["data_gaps"] if g["period"] == "2021"] == ["BALANCE_MISMATCH"]
    assert data["series"]["net_profit"]["values"]["2021"] == pytest.approx(20299000.2e3)


def test_liabilities_that_never_balanced_with_the_replaced_amounts_are_left_alone(catalogue):
    from catalogue import snapshots
    row = {"form": "NSBU", "quarter": 0, "total_assets": 13860612300.0, "total_equity": 9978228230.0, "total_liabilities": 7.0}
    correct(total_assets=138606123.0, total_equity=99782282.3)
    assert snapshots._apply_registered_financial_corrections("CBSK", "2021Q4", row)["total_liabilities"] == 7.0


def test_the_correction_taken_back_withholds_the_balance_again(catalogue):
    import data_quality
    cache_form(2021, 0, CBSK_2021)
    stale_liabilities("row")
    correct(total_assets=138606123.0, total_equity=99782282.3)
    for made in data_quality.list_corrections("CBSK", 10)["items"]:
        data_quality.review_correction(made["id"], "reverted", "owner", "Отменено")
    assert shown("annual", "2021") == [None, None, None]


def test_the_bundled_register_moves_no_other_total():
    # It states most banks' assets and equity for 2016-2022 and no liabilities.
    from catalogue import snapshots
    row = {"form": "NSBU", "quarter": 0, "total_assets": 10.0, "total_equity": 4.0, "total_liabilities": 6.0}
    out = snapshots._apply_registered_financial_corrections("HMKB", "2021Q4", row)
    assert out["total_assets"] != 10.0 and out["total_liabilities"] == 6.0


def test_a_missing_asset_total_is_not_worked_out(catalogue):
    from catalogue import snapshots
    correct(total_equity=99782282.3, total_liabilities=38823840.7)
    row = {"form": "NSBU", "quarter": 0, "total_assets": None, "total_equity": 1.0, "total_liabilities": 1.0}
    assert snapshots._apply_registered_financial_corrections("CBSK", "2021Q4", row)["total_assets"] is None


def test_the_fourth_quarter_shows_the_corrected_balance_too(catalogue):
    right = [(code, label, begin, 138606123.0 if code == 400 else 99782282.3 if code == 480 else 38823840.7 if code == 600 else end)
             for code, label, begin, end in CBSK_2021]
    for quarter in (2, 3):
        cache_form(2021, quarter, right)
    cache_form(2021, 0, CBSK_2021)
    stale_liabilities("row")
    assert shown("quarterly", "2021Q4") == [None, None, None]
    correct(total_assets=138606123.0, total_equity=99782282.3)
    assert shown("quarterly", "2021Q4") == pytest.approx([138606123e3, 99782282.3e3, 38823840.7e3])
