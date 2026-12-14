import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ROWS, layerReach, rowOffsets } from "../frontend/src/features/auth/liquidWipe.js";

// Both fronts are measured as a share of the card's width, so the card is
// covered when left + right reach at least 1 on every row.
describe("liquid wipe", () => {
  it("spreads the rows over the full 0–1 range", () => {
    for (const random of [() => 0, () => 0.37, () => 0.999]) {
      const offsets = rowOffsets(random);
      assert.equal(offsets.length, ROWS);
      assert.equal(Math.min(...offsets), 0);
      assert.equal(Math.max(...offsets), 1);
    }
  });

  it("starts empty, covers every row before the screen is swapped, and drains fully", () => {
    for (const offset of [0, 0.25, 0.5, 0.75, 1]) {
      assert.equal(layerReach(offset, 0, { inward: true }), 0);
      assert.ok(2 * layerReach(offset, 1, { inward: true }) >= 1);
      assert.ok(2 * layerReach(offset, 0, { inward: false }) >= 1);
      for (const lead of [0, 0.18]) assert.equal(layerReach(offset, 1, { inward: false, lead }), 0);
    }
  });

  it("only advances while flowing in", () => {
    let last = 0;
    for (let t = 0; t <= 1; t += 0.05) {
      const reach = layerReach(0.4, t, { inward: true });
      assert.ok(reach >= last);
      last = reach;
    }
  });
});
