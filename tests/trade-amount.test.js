import test from "node:test";
import assert from "node:assert/strict";
import { changeUnit, shownAmount, stepShares, tradeSum, typedShares } from "../frontend/src/lib/tradeAmount.js";

test("lots are another way to write the same shares", () => {
  assert.equal(shownAmount("2000", "lots"), "20");
  assert.equal(typedShares("20", "lots"), "2000");
  assert.equal(shownAmount("0.3", "pieces"), "0.3");
  assert.equal(typedShares("0.07", "lots"), "7");
  for (const unit of ["pieces", "lots"]) { assert.equal(shownAmount("", unit), ""); assert.equal(typedShares("", unit), ""); }
});

test("− and + move by one share or one lot and stop at zero", () => {
  assert.equal(stepShares("", "pieces", 1), "1");
  assert.equal(stepShares("2000", "lots", 1), "2100");
  assert.equal(stepShares("0.2", "pieces", 0.1), "0.3");
  assert.equal(stepShares("50", "lots", -1), "0");
});

test("choosing lots rounds to whole lots, choosing shares changes nothing", () => {
  assert.deepEqual(["149", "150", "3", ""].map(shares => changeUnit(shares, "lots")), ["100", "200", "100", ""]);
  assert.equal(changeUnit("149", "pieces"), "149");
});

test("the sum is the document's own example, and is not told until it is known", () => {
  assert.equal(tradeSum("2000", "109.3"), 218600);
  assert.equal(tradeSum("3", "0.1"), 0.3);
  for (const [shares, price] of [["", "10"], ["5", ""], ["0", "10"]]) assert.equal(tradeSum(shares, price), null);
});
