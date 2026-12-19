// «Быстрое сравнение» picks peers by industry and size (ТЗ v2 §10).
// CBSK, a trading complex, was offered banks and O'ztransgaz: after its one
// same-sector peer the list was topped up with the market's largest names.
// Run with `npm run test:unit`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { quickComparePeers } from "../frontend/src/lib/quickComparePeers.js";

const row = (ticker, marketCap) => ({ ticker, marketCap, lastPrice: 1000 });
const rows = [
  row("CBSK", 40e9), row("DORI", 300e9), row("SQBN", 9000e12), row("HMKB", 5000e12), row("UTGA", 8000e12),
  row("KSCM", 60e9), row("QZSM", 25e9), row("URTS", 900e9),
];

describe("quickComparePeers", () => {
  it("offers the same industry first, then issuers of a similar size, not the largest", () => {
    const peers = quickComparePeers({ ticker: "CBSK", rows, securitiesMap: {}, limit: 4 }).map(r => r.ticker);
    // URTS, the commodity exchange, is a financial issuer: no fill-in here.
    assert.deepEqual(peers, ["DORI", "KSCM", "QZSM", "UTGA"]);
  });

  it("orders peers of one industry by how close their size is", () => {
    const banks = [row("SQBN", 9000e12), row("HMKB", 5000e12), row("TRSB", 50e12), row("KSCM", 4000e12), row("IPTB", 6000e12)];
    const peers = quickComparePeers({ ticker: "HMKB", rows: banks, securitiesMap: {}, limit: 3 }).map(r => r.ticker);
    assert.deepEqual(peers, ["IPTB", "SQBN", "TRSB"]);
  });

  it("sizes an issuer by all its share classes and fills in without banks or insurers", () => {
    // Review 19.12.2026: CBSK (≈40 bn) was offered AGMK on its preferred
    // class's 304 bn (the issuer is worth trillions), Davr-bank and an insurer.
    const map = {
      CBSK: { display_sector: "trade" }, DRBK: { display_sector: "finance" }, KASU: { display_sector: "finance" },
      AGMK: { display_sector: "mining" }, AGMKP: { display_sector: "mining" }, KSCM: { display_sector: "manufacturing" },
      QZSM: { display_sector: "manufacturing" },
    };
    const market = [row("CBSK", 40e9), row("DRBK", 45e9), row("KASU", 38e9), row("AGMK", 30000e9), row("AGMKP", 304e9),
      row("KSCM", 60e9), row("QZSM", 25e9)];
    const peers = quickComparePeers({ ticker: "CBSK", rows: market, securitiesMap: map, limit: 4 }).map(r => r.ticker);
    // One card per issuer: its ordinary class.
    assert.deepEqual(peers, ["KSCM", "QZSM", "AGMK"]);
  });

  it("treats an issuer with an unpriced class as of unknown size", () => {
    // Round 2: AGMK's ordinary class has no market cap here, so the miner was
    // sized by its preferred class alone and offered as CBSK's size.
    const map = { CBSK: { display_sector: "trade" }, AGMK: { display_sector: "mining" }, AGMKP: { display_sector: "mining" },
      KSCM: { display_sector: "manufacturing" }, QZSM: { display_sector: "manufacturing" } };
    const market = [row("CBSK", 40e9), { ticker: "AGMK", lastPrice: 1000 }, row("AGMKP", 41e9), row("KSCM", 60e9), row("QZSM", 900e9)];
    const peers = quickComparePeers({ ticker: "CBSK", rows: market, securitiesMap: map, limit: 3 }).map(r => r.ticker);
    assert.deepEqual(peers, ["KSCM", "QZSM", "AGMK"]);
  });

  it("still offers a bank its fellow banks", () => {
    const map = { DRBK: { display_sector: "finance" }, KASU: { display_sector: "finance" }, KSCM: { display_sector: "manufacturing" } };
    const market = [row("DRBK", 45e9), row("KASU", 38e9), row("KSCM", 44e9)];
    const peers = quickComparePeers({ ticker: "DRBK", rows: market, securitiesMap: map, limit: 2 }).map(r => r.ticker);
    assert.deepEqual(peers, ["KASU", "KSCM"]);
  });
});
