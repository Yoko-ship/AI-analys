"""The PDF hierarchy is display metadata, not a replacement for financial templates."""
import heatmap
import instruments


def test_curated_industries_override_stale_display_sectors_for_both_classes():
    securities = {t: {"sector": old} for t, old in [
        ("DORI", "manufacturing"), ("PLST", "mining"), ("PLSTP", "mining"),
        ("UVGT", "transport"), ("UZGF", "mining"), ("UZGFP", "mining"),
        ("ORGS", "manufacturing"), ("METQ", "other"), ("TGBK", "other"),
    ]}
    expected = dict(DORI="trade", PLST="manufacturing", PLSTP="manufacturing",
                    UVGT="manufacturing", UZGF="professional", UZGFP="professional",
                    ORGS="construction", METQ="construction", TGBK="finance")
    catalog = instruments.build_catalog(securities=securities)
    assert {r["ticker"]: r["sector"] for r in catalog["items"]} == expected
    tiles = heatmap.build_heatmap([{"ticker": t} for t in securities], securities)["tiles"]
    assert {r["ticker"]: r["sector"] for r in tiles} == expected
    # The input's financial-sector fallback is not rewritten by display grouping.
    assert securities["DORI"]["sector"] == "manufacturing"


def test_classification_exposes_source_and_uncertainty_without_losing_new_listings():
    rows = instruments.build_catalog(securities={t: {} for t in ["CBSK", "ORGS", "UZGF", "NEW"]})["items"]
    classifications = {r["ticker"]: r.get("industry_classification") for r in rows}
    assert classifications["CBSK"] is not None
    assert classifications["CBSK"]["status"] == "inferred"
    assert classifications["CBSK"]["oked"] is None
    assert classifications["ORGS"]["status"] == "conflict"
    assert classifications["UZGF"]["oked"] == "71120"
    assert classifications["UZGF"]["evidence"][0]["url"].startswith("https://uzse.uz/")
    assert "NEW" in classifications and classifications["NEW"] is None


def test_pdf_coverage_and_explicit_share_class_identity():
    from company_industries import registry, classification_for
    data = registry()
    assert len(data["issuers"]) == 69
    assert len(data["sections"]) == 8
    assert len(data["groups"]) == 29
    tickers = [t for issuer in data["issuers"] for t in issuer["tickers"]]
    assert len(tickers) == len(set(tickers)) == 102
    assert classification_for("bngp")["issuer_id"] == classification_for("BNGPP")["issuer_id"]
    assert classification_for("BNG") is None  # BNGP is the ordinary ticker, not a suffix guess.
    assert classification_for("IPTB")["group"] == "banks"
    assert classification_for("IPTBP")["group"] == "banks"


def test_catalog_alias_resolves_to_the_exchange_issuer():
    from company_industries import classification_for
    assert classification_for("TNGB") is not None
    assert classification_for("TNGB")["issuer_id"] == "TGBK"


def test_one_display_sector_for_every_surface():
    """ТЗ v2 §10: DORI was «Производство» in the catalog and «Торговля» in «Тот
    же сектор»; bank bonds and 25+ classified issuers sat in «Прочее». Every
    surface now asks one rule: the reviewed register, then — for a bond or new
    listing it does not hold — the issuer's own name, then the legacy sector."""
    from company_industries import display_sector
    assert display_sector("DORI", "manufacturing") == "trade"
    assert display_sector("TGBK", "other") == "finance"
    assert display_sector("AAB1B3U", "other", name='"Asia Alliance Bank" ATB') == "finance"
    assert display_sector("ACMT1B2", "other", name='"AGAT CREDIT" AJ mikromoliya tashkiloti') == "finance"
    assert display_sector("UZUMN2B2", "other", name="<MAKESENSE> MChJ") == "other"
    # IQMK5B8: a mortgage refinancer filing the bank form, «bank» not in its name.
    assert display_sector("IQMK5B8", "other", name="O'zbekiston ipotekani qayta moliyalashtirish kompaniyasi",
                          org_type="bank") == "finance"
    assert display_sector("NEW", None) is None


def test_served_lists_carry_the_display_sector(monkeypatch):
    import asyncio
    import securities_catalog
    from server.catalog import routes
    monkeypatch.setattr(routes.company_imports, "approved_metadata_map", lambda: {})
    companies = {c["ticker"]: c for c in asyncio.run(routes.api_companies())["companies"]}
    assert companies["DORI"]["sector"] == "trade"
    securities = securities_catalog.get_securities_map()
    if "DORI" in securities:
        assert securities["DORI"]["display_sector"] == "trade"
