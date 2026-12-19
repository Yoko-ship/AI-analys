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
    assert.deepEqual(peers, ["DORI", "KSCM", "QZSM", "URTS"]);
  });

  it("orders peers of one industry by how close their size is", () => {
    const banks = [row("SQBN", 9000e12), row("HMKB", 5000e12), row("TRSB", 50e12), row("KSCM", 4000e12), row("IPTB", 6000e12)];
    const peers = quickComparePeers({ ticker: "HMKB", rows: banks, securitiesMap: {}, limit: 3 }).map(r => r.ticker);
    assert.deepEqual(peers, ["IPTB", "SQBN", "TRSB"]);
  });
});
