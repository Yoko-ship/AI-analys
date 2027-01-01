// The height of the volume columns: one giant day must not flatten all the others.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { barsFor } from "../frontend/src/lib/backtest/bars.js";
import { volumeCeiling, volumeTop } from "../frontend/src/features/backtest/chart/volumeScale.js";
import { PANE_HEIGHT, leastHeight, panesIn, priceSpec } from "../frontend/src/features/backtest/chart/priceSpec.js";
import { columnSpan } from "../frontend/src/charts/cutColumns.js";
import { COPY } from "../frontend/src/features/backtest/model/strategy.js";
import { historyOf, walk } from "./backtest-history.js";

const reference = JSON.parse(fs.readFileSync(new URL("./fixtures/backtest_reference.json", import.meta.url), "utf8"));
const volumesOf = (ticker, last) => reference.series[ticker].candles.slice(-last).map((row) => row[5]);
const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1];

test("HMKB over three years: usual days have a height of their own, and few are cut", () => {
  for (const ticker of ["HMKB", "URTS", "UZTL"]) {
    const volumes = volumesOf(ticker, 700), traded = volumes.filter((value) => value > 0), ceiling = volumeCeiling(volumes);
    assert.ok(traded.filter((value) => value > ceiling).length <= traded.length * 0.05, `${ticker}: one in twenty at most is cut`);
  }
  const volumes = volumesOf("HMKB", 700), most = Math.max(...volumes), ceiling = volumeCeiling(volumes);
  assert.ok(most > 4.9e8 && ceiling < 2e7, `${ceiling} of ${most}`);
  assert.ok((median(volumes) / ceiling) / (median(volumes) / most) >= 20);
});

test("volumes without a giant are not cut at all", () => {
  const even = Array.from({ length: 100 }, (_, i) => 900 + (i % 11) * 10);
  assert.equal(volumeCeiling(even), 1000);
});

test("candles without trades do not count, and too few candles keep their own highest", () => {
  const traded = [...Array(99).fill(100), 50000];
  assert.equal(volumeCeiling([...traded, ...Array(2000).fill(0), null, undefined, NaN]), volumeCeiling(traded));
  assert.equal(volumeCeiling(traded), 125);
  assert.equal(volumeCeiling([1, 2, 5000]), 5000);
  assert.deepEqual([volumeCeiling([]), volumeCeiling([0, 0, null])], [null, null]);
});

test("the ceiling is that of the candles in view", () => {
  const top = volumeTop([...Array(100).fill(100), 50000, ...Array(100).fill(10)]);
  assert.equal(top({ from: 0, to: 100 }), 125);
  assert.equal(top({ from: 101, to: 200 }), 10);
  assert.equal(top({ from: -30.4, to: 99.6 }), 125, "a candle half in view counts, room beside them does not");
  assert.equal(top({ from: -30, to: 99.4 }), 100);
  assert.deepEqual([top(null), top({ from: 300, to: 400 })], [null, null]);
});

test("columns stand side by side with a gap, and never thinner than a pixel", () => {
  assert.deepEqual([columnSpan(5, 10, 1), columnSpan(15, 10, 1)], [{ left: 0, width: 9 }, { left: 10, width: 9 }]);
  assert.deepEqual(columnSpan(5, 10, 2), { left: 0, width: 18 });
  for (const spacing of [0.05, 0.4, 1, 1.4, 2.3]) for (let i = 0; i < 20; i += 1) assert.ok(columnSpan(i * spacing, spacing, 1).width >= 1);
});

test("the columns keep the true volume, and the average is on their scale", () => {
  const rows = walk(300).map((row, i) => [...row, i === 290 ? 2e8 : 1e6 + i]), history = historyOf(rows), set = barsFor(history, null, "D", "max");
  const { spec, panesHeight } = priceSpec({ set, strategy: { buy: [], sell: [] }, shown: ["vol", "rsi"], trades: [], context: { history }, copy: COPY.ru, lang: "ru" });
  const [columns, average] = spec.series.filter(({ key }) => key.startsWith("volume"));
  assert.equal(columns.data[290].value, 2e8);
  assert.ok(columns.top({ from: 0, to: 299 }) < 2e6);
  assert.equal(columns.top, average.top);
  assert.equal(columns.kind, "column");
  assert.ok(spec.series.filter(({ key }) => !key.startsWith("volume")).every(({ top }) => top === undefined));
  assert.ok(PANE_HEIGHT.vol >= 130);
  // On a computer the whole is no higher than before (176 + 84, and 92 for the RSI): the report stays in sight.
  const [volume, rsi] = spec.panes, heights = (panes, room) => panesIn(panes, room).map(({ height }) => height);
  assert.deepEqual([leastHeight([volume]), leastHeight([volume, rsi]), leastHeight([rsi])], [260, 352, 268]);
  assert.deepEqual([heights([volume], 260), heights([volume, rsi], 352), heights([volume], 900), heights([rsi], 900)], [[110], [110, 92], [150], [92]]);
  assert.deepEqual([spec.panes[0].height, panesHeight], [PANE_HEIGHT.vol, PANE_HEIGHT.vol + PANE_HEIGHT.rsi]);
});
