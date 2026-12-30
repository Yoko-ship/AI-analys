import test from "node:test";
import assert from "node:assert/strict";
import { moveTones, toneFill, toTime, volumeColumns } from "../frontend/src/charts/lwCore.js";

const bars = (turnovers) => turnovers.map((turnover, i) => ({ date: `2026-12-24T10:${String(i).padStart(2, "0")}`, close: 8255, turnover }));
const columns = (points, tones = points.map(() => 1)) => volumeColumns(points, points.map((p) => toTime(p.date)), tones);

// 17.07.2026 and 25.12.2026 differed 3.5 times and stood almost level (specification of 25.12.2026, §1.2).
test("a column is as high as its turnover, with no floor and no ceiling", () => {
  const turnovers = [17.1e6, 60.6e6, 250, 8.4e9];
  const heights = columns(bars(turnovers)).map((column) => column.value);
  assert.equal(heights[1] / heights[0], turnovers[1] / turnovers[0]);
  assert.equal(heights[3] / heights[2], turnovers[3] / turnovers[2]);
});

test("a candle without trades or without a published turnover has no column", () => {
  const points = bars([500_000, 0, 0, undefined]);
  points[1].quiet = true;
  const drawn = columns(points);
  for (const i of [1, 2, 3]) assert.deepEqual(drawn[i], { time: toTime(points[i].date) });
  assert.deepEqual(columns([]), []);
});

test("a column has the colour of the last price move", () => {
  const points = [8255, 8240, 8240, 8260].map((close, i) => ({ ...bars([1e5, 1e5, 1e5, 1e5])[i], close }));
  assert.deepEqual(columns(points, moveTones(points)).map((column) => column.color),
    [toneFill(0, 0.55), toneFill(-1, 0.55), toneFill(-1, 0.55), toneFill(1, 0.55)]);
});
