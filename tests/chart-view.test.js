import test from "node:test";
import assert from "node:assert/strict";
import { clearPeriod, openDaily, openView, pickInterval, pickPeriod, pickScale, pickType, readSavedView, reopenView, restoreView, saveView, shownType } from "../frontend/src/lib/chartView.js";

const NOW = "2026-12-23";
const memory = (initial = {}) => {
  const held = new Map(Object.entries(initial));
  return { getItem: (key) => held.get(key) ?? null, setItem: (key, value) => held.set(key, value), held };
};
const start = (link, storage = memory()) => openView("UZNF", link, storage, NOW);

test("a first visit is a year of days, and what was chosen returns for that security only", () => {
  const storage = memory();
  const first = start(null, storage);
  assert.deepEqual([first.interval, first.period, first.lastPeriod], ["D", "1y", "1y"]);
  assert.equal(storage.held.size, 0);                       // looking is not choosing
  saveView("UZNF", pickPeriod(pickInterval(first, "m5", null, NOW), "1w", { day: NOW }), storage);
  assert.deepEqual([start(null, storage).interval, start(null, storage).period], ["m5", "1w"]);
  assert.equal(openView("HMKB", null, storage, NOW).interval, "D");
  assert.equal(readSavedView("HMKB", storage), null);
});

test("the interval and the period adjust to each other", () => {
  let view = pickInterval(start(null), "m5", null, NOW);
  assert.deepEqual([view.interval, view.period, view.opened], ["m5", "1d", "1d"]);   // a year does not fit 5 minutes
  view = pickPeriod(view, "1m", { day: NOW });
  assert.deepEqual([view.interval, view.period], ["m30", "1m"]);
  assert.equal(pickInterval(view, "m15", null, NOW).period, "1m");
  assert.equal(pickInterval(view, "m1", null, NOW).period, "1d");
  assert.deepEqual([pickPeriod(view, "1y", { day: NOW }).interval, pickInterval(view, "W", null, NOW).period], ["D", "1y"]);
  assert.equal(pickPeriod(start(null), "1d", { day: NOW, least: 15 }).interval, "m15");
  assert.equal(pickPeriod(view, "nonsense", { day: NOW }), view);
});

test("the active period pressed again opens it again", () => {
  const month = pickPeriod(start(null), "1m", { day: NOW });
  const again = pickPeriod(clearPeriod(month), "1m", { day: NOW });
  assert.deepEqual([again.period, again.interval, again.token > month.token], ["1m", "D", true]);
});

test("the scale the reader chose is kept, and until then the chart decides", () => {
  const storage = memory();
  const first = start(null, storage);
  assert.equal(first.scale, null);
  saveView("UZNF", first, storage);
  assert.equal(start(null, storage).scale, null);
  const plain = pickScale(first, "normal");
  assert.equal(pickPeriod(plain, "6m", { day: NOW }).scale, "normal");
  saveView("UZNF", plain, storage);
  assert.equal(start(null, storage).scale, "normal");
  assert.equal(start({ range: "1m" }, storage).scale, "normal");
  assert.equal(pickScale(first, "cubic").scale, null);
});

test("zooming lets the period go without opening anything again", () => {
  const month = pickPeriod(start(null), "1m", { day: NOW });
  const zoomed = clearPeriod(month);
  assert.deepEqual([zoomed.period, zoomed.opened, zoomed.token], [null, "1m", month.token]);
  assert.equal(clearPeriod(zoomed), zoomed);
  const back = reopenView(zoomed);
  assert.deepEqual([back.period, back.token > month.token], ["1m", true]);
  assert.deepEqual([restoreView(zoomed, NOW).period, restoreView(zoomed, NOW).opened, restoreView(zoomed, NOW).interval], ["1m", "1m", month.interval]);
});

test("a changed interval keeps the date the reader was on", () => {
  const month = pickPeriod(start(null), "1m", { day: NOW });
  const moved = pickInterval(month, "m5", "2026-11-04", NOW);
  assert.deepEqual([moved.anchor, moved.period, moved.opened], ["2026-11-04", null, null]);
  assert.equal(pickPeriod(moved, "1w", { day: NOW }).anchor, null);
  assert.equal(reopenView(moved).anchor, "2026-11-04");
  assert.equal(pickInterval(month, "D", null, NOW), month);
});

test("minutes and days remember their own look", () => {
  let view = start(null);
  assert.equal(shownType(view, "m5", "area"), "candle");
  assert.equal(shownType(view, "D", "area"), "area");
  view = pickType(view, "bars", "D");
  assert.deepEqual([shownType(view, "H", "area"), shownType(view, "W", "area")], ["candle", "bars"]);
  const storage = memory();
  saveView("UZNF", view, storage);
  assert.equal(shownType(start(null, storage), "D", "area"), "bars");
});

// 24.12.2026, QZSM on M5: figures and candle models are read off days, so asking for them opens the days.
test("what is read off daily candles opens them from any interval", () => {
  const seen = (view) => [view.interval, view.period, view.opened, shownType(view, "D", "area")];
  const minutes = pickPeriod(pickInterval(start(null), "m5", null, NOW), "1m", { day: NOW });
  const opened = openDaily(minutes, null, NOW);
  assert.deepEqual(seen(opened), ["D", "1y", "1y", "candle"]);
  assert.ok(opened.token > minutes.token);
  assert.equal(shownType(opened, "m5", "area"), "candle");
  // A figure without a calendar cannot carry them; a look that can is the reader's own.
  for (const type of ["kagi", "point_figure", "renko"]) {
    assert.deepEqual(seen(openDaily(pickType(minutes, type, "D"), null, NOW)), ["D", "1y", "1y", "candle"], type);
  }
  for (const type of ["line", "area", "candle", "heikin_ashi"]) {
    assert.equal(shownType(openDaily(pickType(minutes, type, "D"), null, NOW), "D", "area"), type);
  }
  // Weeks and months go to days as the D button does, and keep the look they had.
  const weeks = pickInterval(start(null), "W", null, NOW);
  assert.deepEqual(seen(openDaily(weeks, null, NOW)), ["D", "1y", "1y", "area"]);
  const moved = openDaily(pickInterval(start(null), "M", null, NOW), "2025-03-04", NOW);
  assert.deepEqual([moved.interval, moved.period, moved.anchor], ["D", null, "2025-03-04"]);
  assert.equal(shownType(openDaily(pickType(weeks, "renko", "W"), null, NOW), "D", "area"), "candle");
  // Already on days, only the look is in the way.
  const month = pickPeriod(start(null), "1m", { day: NOW });
  const bricks = pickType(month, "renko", "D");
  assert.deepEqual(openDaily(bricks, null, NOW), pickType(month, "candle", "D"));
  assert.equal(openDaily(month, null, NOW), month);
});

test("a link wins over what was saved, and an old one still opens", () => {
  const storage = memory();
  saveView("UZNF", pickInterval(start(null), "m15", null, NOW), storage);
  const at = (link) => { const v = start(link, storage); return [v.interval, v.period]; };
  assert.deepEqual(at({}), ["m15", "1w"]);
  assert.deepEqual(at({ range: "3m" }), ["D", "3m"]);
  assert.deepEqual(at({ range: "1d" }), ["H", "1d"]);
  assert.deepEqual(at({ range: "1y", interval: "m1" }), ["m1", "1d"]);
  assert.deepEqual(at({ range: "auto", interval: "m5" }), ["m5", null]);
  assert.deepEqual(at({ interval: "W" }), ["W", "1y"]);
  assert.equal(shownType(start({ range: "1y", type: "candle" }, storage), "D", "line"), "candle");
});

test("spoilt or blocked storage is a first visit", () => {
  for (const spoilt of ["{", "null", "[]", '{"interval":"m2","period":"9z","types":{"daily":"x"}}']) {
    const view = start(null, memory({ "uz_chart_view:UZNF": spoilt }));
    assert.deepEqual([view.interval, view.types.daily], ["D", null], spoilt);
  }
  const blocked = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };
  assert.equal(start(null, blocked).interval, "D");
  assert.doesNotThrow(() => saveView("UZNF", start(null), blocked));
});
