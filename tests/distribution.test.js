import test from "node:test";
import assert from "node:assert/strict";
import { distribution } from "../frontend/src/lib/distribution.js";

const items = shares => shares.map(([ticker, allocation_pct]) => ({ ticker, allocation_pct }));

test("the document's example, the largest first", () => {
  assert.deepEqual(distribution(items([["URTS", "20"], ["HMKB", "50"], ["UZTL", "30"]]), true).map(({ ticker, percent, colour }) => [ticker, percent, colour]),
    [["HMKB", 50, "#8b7cff"], ["UZTL", 30, "#3cc2b2"], ["URTS", 20, "#f5c04a"]]);
});

test("nothing is drawn while a price is missing or the parts do not make a whole", () => {
  assert.equal(distribution(items([["A", 100]]), false), null);
  assert.equal(distribution(items([["A", 50], ["B", null]]), true), null);
  assert.equal(distribution(items([["A", 50], ["B", 40]]), true), null);
  assert.equal(distribution([], true), null);
});

test("many small holdings share one segment and still make the whole", () => {
  const parts = distribution(items(Array.from({ length: 20 }, (_, i) => [`S${i}`, 5])), true);
  assert.equal(parts.length, 8);
  assert.deepEqual([parts.at(-1).ticker, parts.at(-1).count, parts.at(-1).percent], [null, 13, 65]);
  assert.equal(distribution(items(Array.from({ length: 8 }, (_, i) => [`S${i}`, 12.5])), true).at(-1).ticker, "S7");
});
