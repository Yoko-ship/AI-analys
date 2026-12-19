// Sector membership is one rule for the whole app. Run with `npm run test:unit`.
//
// The regression pinned here: the Рынок filter bar read the securities catalog
// while the heat map asked /api/companies first. That endpoint answers a ticker
// it has never heard of with the literal string "other" instead of leaving the
// field blank, so its default won the `||` and the catalog's real answer was
// never consulted — UZNF and UZNFP were Фонды in the table and Прочее on the
// map. Separately, "trade" and "professional" were missing from the map's
// sector order, so Торговля and Услуги had chips in the table and no blocks on
// the map.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SECTOR_ORDER, orderSectors, sectorOf } from "../frontend/src/lib/sectors.js";

describe("sectorOf", () => {
  it("uses the reviewed parent section for both gas pipeline share classes", () => {
    // The PDF groups logistics under H. Old catalog labels must not split it.
    const securities = { UTGAP: { sector: "logistics" } };
    const companies = { UTGAP: { sector: "transport" } };
    assert.equal(sectorOf("UTGAP", securities, companies), "transport");
    assert.equal(sectorOf("UTGA", securities, companies), "transport");
  });

  it("is not fooled by the companies list defaulting an unknown ticker to other", () => {
    // /api/companies has never heard of UZNF, and answers "other" rather than
    // omitting the field. Reading it first buried the catalog's "funds".
    const securities = { UZNF: { sector: "funds" }, UZNFP: { sector: "funds" } };
    const companies = { UZNF: { sector: "other" }, UZNFP: { sector: "other" } };
    // Reviewed UZNF now sits under finance / funds. An unreviewed catalog
    // security still uses its fallback rather than being discarded.
    assert.equal(sectorOf("UZNF", securities, companies), "finance");
    assert.equal(sectorOf("UZNFP", securities, companies), "funds");
  });

  it("falls back to the companies list for a ticker the catalog has not reached", () => {
    assert.equal(sectorOf("NEW", {}, { NEW: { sector: "mining" } }), "mining");
  });

  it("files an unknown ticker under other rather than answering to no sector", () => {
    assert.equal(sectorOf("ZZZ", {}, {}), "other");
    assert.equal(sectorOf(null, {}, {}), "other");
    assert.equal(sectorOf("ZZZ", undefined, undefined), "other");
  });

  it("matches on the ticker regardless of case", () => {
    assert.equal(sectorOf("uznf", { UZNF: { sector: "funds" } }, {}), "finance");
  });
});

describe("orderSectors", () => {
  it("carries every sector the filter bar can raise a chip for", () => {
    // The chips the Рынок page shows today. None of them may be missing from
    // the map's order, or its tiles get folded into Прочее.
    for (const s of ["finance", "funds", "logistics", "manufacturing", "mining",
                     "other", "professional", "telecom", "trade", "transport"]) {
      assert.ok(SECTOR_ORDER.includes(s), `${s} is missing from SECTOR_ORDER`);
    }
  });

  it("keeps trade and professional as blocks of their own", () => {
    const got = orderSectors(["other", "trade", "professional", "finance"]);
    assert.deepEqual(got, ["finance", "trade", "professional", "other"]);
  });

  it("appends a sector the catalog grows later instead of dropping its tiles", () => {
    const got = orderSectors(["finance", "agriculture", "other"]);
    assert.deepEqual(got, ["finance", "other", "agriculture"]);
  });

  it("returns only the sectors actually present", () => {
    assert.deepEqual(orderSectors(["funds"]), ["funds"]);
    assert.deepEqual(orderSectors([]), []);
  });
});

describe("sectorOf for an issuer the register does not hold", () => {
  it("files a bank's bond under the server's display sector, not «Прочее»", () => {
    // ТЗ v2 §10: AAB1B3U, ASAK4B5, ANBK3B sat in «Прочее» beside cement plants.
    const securities = { AAB1B3U: { sector: "other", display_sector: "finance", type: "bond" } };
    assert.equal(sectorOf("AAB1B3U", securities, null), "finance");
  });
});
