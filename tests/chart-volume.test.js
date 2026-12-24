import test from "node:test";
import assert from "node:assert/strict";
import { moveTones, toneFill, toTime, volumeColumns } from "../frontend/src/charts/lwCore.js";

const bars = (turnovers) => turnovers.map((turnover, i) => ({ date: `2026-12-24T10:${String(i).padStart(2, "0")}`, close: 8255, turnover }));
const columns = (points, tones = points.map(() => 1)) => volumeColumns(points, points.map((p) => toTime(p.date)), tones);

// UZMK, M1, 24.12.2026: one block trade in view left every other minute a pixel high.
test("a block trade does not flatten the ordinary minutes beside it", () => {
  const turnovers = Array.from({ length: 40 }, (_, i) => 82_550 * (1 + (i % 9)));
  turnovers[17] = 82_550_000;
  const heights = columns(bars(turnovers)).map((column) => column.value);
  assert.ok(heights.every((height) => height >= 20 && height <= 100), String(heights));
  assert.equal(heights[17], 100);
  const ranked = turnovers.map((turnover, i) => [turnover, heights[i]]).sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranked.length; i += 1) assert.ok(ranked[i][1] >= ranked[i - 1][1]);
  assert.ok(ranked[0][1] < ranked[30][1]);                  // and they still tell a busy minute from a slow one
});

test("a quiet minute has no column, a traded one without a published turnover a neutral stub", () => {
  const points = bars([500_000, 0, 0, undefined]);
  points[1].quiet = true;
  const drawn = columns(points);
  assert.deepEqual(drawn[1], { time: toTime(points[1].date) });
  for (const i of [2, 3]) assert.deepEqual(drawn[i], { time: toTime(points[i].date), value: 8, color: "rgba(127,127,127,0.35)" });
});

test("nothing, one bar or no turnover at all still gives finite heights", () => {
  assert.deepEqual(columns([]), []);
  assert.deepEqual(columns(bars([0.5])).map((column) => column.value > 0 && column.value <= 100), [true]);
  assert.deepEqual(columns(bars([700])).map((column) => column.value), [100]);
  assert.deepEqual(columns(bars([0, 0])).map((column) => column.value), [8, 8]);
});

test("a column has the colour of the last price move", () => {
  const points = [8255, 8240, 8240, 8260].map((close, i) => ({ ...bars([1e5, 1e5, 1e5, 1e5])[i], close }));
  assert.deepEqual(columns(points, moveTones(points)).map((column) => column.color),
    [toneFill(0, 0.8), toneFill(-1, 0.9), toneFill(-1, 0.9), toneFill(1, 0.9)]);
});
