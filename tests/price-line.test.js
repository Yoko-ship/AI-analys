import test from "node:test";
import assert from "node:assert/strict";
import { linePath, periodPoints, seriesPoints } from "../frontend/src/lib/priceLine.js";

test("a line keeps its closes in order, inside the box, the highest on top", () => {
  assert.equal(linePath([10, 30, 20], 80, 26), "M0 23L40 3L80 13");
  assert.equal(linePath([5, 5], 80, 26), "M0 13L80 13");
});

test("one close, none, or a zero that means «no price» draw nothing", () => {
  for (const closes of [null, [], [12], [0, 12], ["x", 12]]) assert.equal(linePath(closes, 80, 26), "");
});

const rows = [["20260901", 90, 0], ["20260914", 100, 5], ["20260930", 0, 0], ["20261012", 120, 7], ["20261014", 110, 0]];

test("a period opens with the close its change is counted from", () => {
  const points = seriesPoints(rows);
  assert.deepEqual(points.map(point => point.date), ["2026-09-01", "2026-09-14", "2026-10-12", "2026-10-14"]);
  // One month before 14.10 is 14.09: that close is the base, not a session of the month.
  assert.deepEqual(periodPoints(points, "1m", "20261014").map(point => point.close), [100, 120, 110]);
  assert.deepEqual(periodPoints(points, "1w", "2026-10-14").map(point => point.close), [100, 120, 110]);
});

test("a share listed inside the period shows what it has, one that did not trade shows nothing", () => {
  assert.deepEqual(periodPoints(seriesPoints(rows.slice(3)), "1y", "20261014").map(point => point.close), [120, 110]);
  assert.deepEqual(periodPoints(seriesPoints(rows.slice(0, 2)), "1w", "20261014"), []);
});
