import test from "node:test";
import assert from "node:assert/strict";
import { RIGHT_GAP, isAtEnd, panRange, wheelFactor, zoomRange } from "../frontend/src/charts/chartZoom.js";

const near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${what || ""} ${a} ≈ ${b}`);
// Where a bar stands across the plot, 0…1, as the library places it.
const place = (range, bar) => (bar - range.from + 0.5) / (range.to - range.from + 1);
const bars = (range, last) => Math.min(last, range.to) - range.from + 1;

test("a zoom keeps the candle under the cursor where it is", () => {
  const range = { from: 100, to: 299 };
  for (const factor of [0.5, 0.8, 1.25]) {
    const next = zoomRange(range, { last: 900, anchor: 160, factor });
    near(place(next, 160), place(range, 160));
    near(next.to - next.from + 1, 200 * factor);
  }
});

test("with the last candle in sight the right edge stays attached", () => {
  const range = { from: 700, to: 900 + RIGHT_GAP };
  assert.equal(isAtEnd(range, 900), true);
  assert.equal(isAtEnd({ from: 1, to: 890 }, 900), false);
  for (const factor of [0.5, 1.4]) assert.equal(zoomRange(range, { last: 900, anchor: 720, factor }).to, range.to);
});

test("ten candles are as near as it goes", () => {
  let range = { from: 700, to: 900 + RIGHT_GAP }, limited = false;
  for (let i = 0; i < 40; i += 1) { const next = zoomRange(range, { last: 900, anchor: 800, factor: 0.8 }); range = next; limited ||= next.limited; }
  near(bars(range, 900), 10);
  assert.equal(limited, false);                        // only the far limit has something to explain
  range = { from: 100, to: 299 };
  for (let i = 0; i < 40; i += 1) range = zoomRange(range, { last: 900, anchor: 200, factor: 0.8 });
  near(bars(range, 900), 10);
  // Three candles are all this security has: they are not pushed out of view.
  const few = { from: 0, to: 2 + RIGHT_GAP };
  assert.deepEqual([zoomRange(few, { last: 2, anchor: 1, factor: 0.8 }).from, zoomRange(few, { last: 2, anchor: 1, factor: 0.8 }).to], [0, 2 + RIGHT_GAP]);
});

test("a zoom out stops at the interval's limit, exactly there, and says so", () => {
  const floor = (right) => right - 499;                // no more than 500 bars to any right edge
  let range = { from: 700, to: 900 + RIGHT_GAP };
  let next;
  for (let i = 0; i < 20; i += 1) { next = zoomRange(range, { last: 900, anchor: 800, factor: 1.3, floor }); range = next; }
  assert.equal(next.limited, true);
  assert.ok(Math.ceil(range.from - 0.5) >= 401 && range.from < 402.5, String(range.from));
  range = { from: 300, to: 400 };
  for (let i = 0; i < 20; i += 1) range = zoomRange(range, { last: 900, anchor: 350, factor: 1.3, floor });
  assert.ok(Math.ceil(range.from - 0.5) >= floor(Math.floor(Math.min(900, range.to) + 0.5)));
  assert.ok(range.to - range.from > 300);
});

test("without a limit it stops at the whole history", () => {
  let range = { from: 700, to: 800 };
  let next;
  for (let i = 0; i < 40; i += 1) { next = zoomRange(range, { last: 900, anchor: 750, factor: 1.3 }); range = next; }
  assert.deepEqual([range.from, range.to, next.limited], [0, 900 + RIGHT_GAP, false]);
});

test("a pan keeps the width and stops at both ends", () => {
  const moved = panRange({ from: 100, to: 199 }, -10, 900);
  assert.deepEqual(moved, { from: 90, to: 189 });
  assert.deepEqual(panRange({ from: 5, to: 104 }, -50, 900), { from: 0, to: 99 });
  assert.deepEqual(panRange({ from: 800, to: 899 }, 50, 900), { from: 805, to: 904 });
  assert.deepEqual(panRange({ from: 850, to: 960 }, 10, 900), { from: 850, to: 960 });   // dragged past the end before
});

test("a notch of a wheel and a slow pinch are both a step, and up is nearer", () => {
  assert.ok(wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: true }) < 0.9);
  assert.ok(wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false }) > 1.1);
  assert.equal(wheelFactor({ deltaY: 2000, deltaMode: 0 }), wheelFactor({ deltaY: 120, deltaMode: 0 }));
  assert.ok(wheelFactor({ deltaY: 3, deltaMode: 1 }) > wheelFactor({ deltaY: 3, deltaMode: 0 }));
  assert.ok(wheelFactor({ deltaY: -4, deltaMode: 0, ctrlKey: true }) < wheelFactor({ deltaY: -4, deltaMode: 0 }));
});
