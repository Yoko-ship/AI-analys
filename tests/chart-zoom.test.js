import test from "node:test";
import assert from "node:assert/strict";
import { RIGHT_GAP, gapAfter, gapWithin, isAtEnd, panRange, refit, restingPlace, takesWheel, wheelFactor, zoomRange } from "../frontend/src/charts/chartZoom.js";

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

// Task 102860: the wheel is the chart's from the first move of the mouse over the plot.
const move = (over = {}) => ({ type: "mouse", pan: true, inPlot: true, refused: false, at: { x: 500, y: 400, time: 5000 },
  seen: { x: 480, y: 400 }, paged: null, ...over });

test("a mouse moved over the plot takes the wheel, without a click", () => {
  assert.equal(takesWheel(move()), true);
  assert.equal(takesWheel(move({ seen: { x: 499, y: 400 } })), true);   // slowly is still moved
});

test("a chart that arrives under a still mouse does not take the wheel", () => {
  // The browser reports a move of its own after the page scrolls: same place.
  assert.equal(takesWheel(move({ seen: { x: 500, y: 400 } })), false);
  assert.equal(takesWheel(move({ seen: null })), false);                // nothing to tell a move by
});

test("while the page is being wheeled, and for a hand's tremble after it, the wheel stays the page's", () => {
  const paged = (x, time) => ({ x, y: 400, time });
  assert.equal(takesWheel(move({ paged: paged(300, 4900) })), false);   // moved, but in the middle of a scroll
  assert.equal(takesWheel(move({ paged: paged(497, 1000) })), false);   // long after, but only trembled
  assert.equal(takesWheel(move({ paged: paged(480, 4000) })), true);    // a pause and a real move
});

test("a hand that drifts while the scroll ends trembles where it came to rest", () => {
  const wheeled = { x: 500, y: 400, time: 1000 };
  const paged = restingPlace(wheeled, { x: 530, y: 400, time: 1100 });
  assert.deepEqual(paged, { x: 530, y: 400, time: 1000 });
  const later = (x) => takesWheel(move({ at: { x, y: 401, time: 1600 }, seen: { x: 530, y: 400 }, paged }));
  assert.deepEqual([later(532), later(560)], [false, true]);
  assert.equal(restingPlace(wheeled, { x: 530, y: 400, time: 1400 }), wheeled);   // the scroll is over
  assert.equal(restingPlace(null, { x: 530, y: 400, time: 1400 }), null);
});

test("an axis, a line being drawn, a finger and Esc leave the wheel to the page", () => {
  for (const over of [{ inPlot: false }, { pan: false }, { type: "touch" }, { type: "pen" }, { refused: true }]) {
    assert.equal(takesWheel(move(over)), false, JSON.stringify(over));
  }
});

test("the air after the last candle is measured in pixels, and never less than four candles", () => {
  assert.equal(gapAfter(90, 900), RIGHT_GAP);                           // ten pixels a candle: four are enough
  assert.equal(gapAfter(2000, 0), RIGHT_GAP);                           // a canvas not laid out yet
  for (const candles of [250, 750, 2500]) for (const plot of [900, 1200]) {
    const gap = gapAfter(candles, plot), pixels = gap * plot / (candles + gap);
    assert.ok(pixels > 30 || gap === RIGHT_GAP, `${candles} candles on ${plot}px: ${pixels}`);
    near(gapWithin(candles + gap, plot), gap, "the same from either side");
  }
  const phone = gapAfter(2500, 300);
  assert.ok(phone * 300 / (2500 + phone) < 20, "a narrow plot gives less away");
});

test("a long view keeps its air in pixels while it is zoomed and panned", () => {
  const plot = 900, last = 2499, air = (range) => (range.to - last) * plot / (range.to - range.from + 1);
  let range = { from: 0, to: last + gapAfter(2500, plot) };
  const whole = air(range);
  for (let i = 0; i < 6; i += 1) { range = zoomRange(range, { last, anchor: 9, factor: 0.8, plot }); near(air(range), whole, "nearer"); assert.ok(isAtEnd(range, last)); }
  for (let i = 0; i < 40; i += 1) range = zoomRange(range, { last, anchor: 9, factor: 0.8, plot });
  near(bars(range, last), 10);
  near(range.to, last + RIGHT_GAP);
  for (let i = 0; i < 60; i += 1) range = zoomRange(range, { last, anchor: 9, factor: 1.3, plot });
  assert.equal(range.from, 0);
  near(range.to, last + gapAfter(2500, plot), "the whole history again");
  const back = panRange({ from: 100, to: 1099 }, 5000, last, plot);
  near(back.to, last + gapWithin(1000, plot));
  near(back.to - back.from, 999);
});

test("another width keeps the candles", () => {
  const last = 899, wide = { from: 650, to: last + gapAfter(250, 1200) };
  const narrow = refit(wide, last, 1200, 600);
  assert.equal(narrow.from, 650);
  near(narrow.to, last + gapAfter(250, 600));
  const back = refit(narrow, last, 600, 1200);
  near(back.to, wide.to);
  assert.deepEqual(refit({ from: 100, to: 300 }, last, 1200, 600), { from: 100, to: 300 });   // the last candle is not in sight
});
