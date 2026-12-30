import test from "node:test";
import assert from "node:assert/strict";
import { priceSpread, timesText, usesLog } from "../frontend/src/lib/chartScale.js";

const bars = (...closes) => closes.map((close, i) => ({ date: `2026-01-${String(i + 1).padStart(2, "0")}`, close }));

test("a period that spans five times or more turns the logarithmic scale on, less does not", () => {
  assert.equal(usesLog(null, priceSpread(bars(100, 240, 500)).ratio), true);
  assert.equal(usesLog(null, priceSpread(bars(100, 240, 499)).ratio), false);
  assert.deepEqual(priceSpread(bars(100, 1240)), { ratio: 12.4, rose: true });
  assert.equal(priceSpread(bars(1240, 100)).rose, false);
  assert.equal(priceSpread([]).ratio, 1);
  assert.equal(priceSpread(bars(0, 100, 200)).ratio, 2);       // a close of zero is no price
});

test("the reader's choice comes before the rule", () => {
  assert.equal(usesLog("normal", 12), false);
  assert.equal(usesLog("log", 1.1), true);
});

test("the number of times is declined", () => {
  assert.deepEqual([5, 12.4, 22, 21].map((n) => timesText(n, "ru")), ["5 раз", "12 раз", "22 раза", "21 раз"]);
});
