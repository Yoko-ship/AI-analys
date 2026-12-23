import test from "node:test";
import assert from "node:assert/strict";
import { CHART_INTERVALS, carriedInterval, defaultInterval, intervalAllowed, intradayView, parseInterval, sessionIsOpen, withLatest } from "../frontend/src/lib/chartIntervals.js";

const allowed = (range, custom) => CHART_INTERVALS.map((i) => i.key).filter((key) => intervalAllowed(key, range, custom));

test("each period offers the intervals it can hold", () => {
  assert.deepEqual(allowed("1d"), ["m1", "m3", "m5", "m10", "m15", "m30", "H"]);
  assert.deepEqual(allowed("1w"), ["m1", "m3", "m5", "m10", "m15", "m30", "H", "D"]);
  assert.equal(allowed("1y").length, 10);
  assert.deepEqual(allowed("1y", true), ["D", "W", "M"]);   // dates the reader typed
  assert.deepEqual(["1d", "1w", "1m", "max"].map((r) => defaultInterval(r)), ["H", "H", "D", "D"]);
});

test("a link names an interval by its key, and M is still the month", () => {
  assert.equal(parseInterval("m5"), "m5");
  assert.equal(parseInterval("M"), "M");
  for (const wrong of ["M5", "m2", "", null, undefined, "toString"]) assert.equal(parseInterval(wrong), null);
});

test("the company chart keeps a minute interval between 1Д and 1Н and starts other periods on the day", () => {
  assert.equal(carriedInterval("m5", "1w"), "m5");
  assert.equal(carriedInterval("m5", "1d"), "m5");
  assert.equal(carriedInterval("m5", "1m"), "D");
  assert.equal(carriedInterval("D", "1d"), "H");
  assert.equal(carriedInterval("W", "1w"), "H");
  assert.equal(carriedInterval("W", "3m"), "D");
});

test("new bars are looked for in Tashkent's trading hours only", () => {
  const open = (iso) => sessionIsOpen(new Date(iso));
  assert.equal(open("2026-12-23T07:20:00Z"), true);    // Wednesday 12:20
  assert.equal(open("2026-12-23T04:59:00Z"), false);
  assert.equal(open("2026-12-23T11:31:00Z"), false);
  assert.equal(open("2026-12-20T07:20:00Z"), false);   // Sunday
});

test("a refresh replaces the day it read and nothing before it", () => {
  const bar = (date, close = 1) => ({ date, close });
  const held = [bar("2026-12-22T16:00"), bar("2026-12-23T10:00"), bar("2026-12-23T10:05")];
  assert.equal(withLatest(held, []), held);
  assert.equal(withLatest(held, held.slice(1).map((b) => ({ ...b }))), held);   // nothing new: nothing redrawn
  const fresh = [bar("2026-12-23T10:00"), bar("2026-12-23T10:05", 2), bar("2026-12-23T10:10")];
  assert.deepEqual(withLatest(held, fresh), [held[0], ...fresh]);
});

// 23.12.2026, URTS: minutes for the last session only, hours for the month before it.
const session = (day, count, extra = {}) => Array.from({ length: count }, (_, i) => ({
  date: `${day}T${String(10 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`, close: 1, ...extra }));
const month = Array.from({ length: 22 }, (_, i) => `2026-12-${String(i + 2).padStart(2, "0")}`);
const view = (bars, range, minutes = 5) => intradayView({ bars, daily: [], range, minutes, cutoff: "2026-12-01" });

test("a month opens whole at a minute interval, a longer period on its latest bars", () => {
  const bars = month.flatMap((day) => session(day, 100));
  assert.equal(view(bars, "1m", 1).opened.length, 2200);
  assert.equal(view(bars, "1m", 1).browse, true);
  for (const range of ["3m", "6m", "1y", "max"]) assert.equal(view(bars, range, 1).opened.length, 320);
});

test("hours standing in for a day without minutes fill the month and never pass for 1Д's minutes", () => {
  const hours = month.slice(0, -1).flatMap((day) => session(day, 7, { hourly: true }));
  const bars = [...hours, ...session(month.at(-1), 30)];
  assert.equal(view(bars, "1m").opened.length, bars.length);
  assert.equal(view(bars, "1w").opened.length, bars.length);
  assert.deepEqual(view(bars, "1d").opened, bars.slice(-30));
  assert.deepEqual(view(hours, "1d").opened, []);
  // Today's minutes not in yet: the last session that has them, not today's hours.
  assert.deepEqual(view([...session("2026-12-22", 5), ...session("2026-12-23", 2, { hourly: true })], "1d").opened,
    session("2026-12-22", 5));
});

test("minutes replace the hour that stood in for them even at the same figures", () => {
  const held = [{ date: "2026-12-23T10:00", close: 1, hourly: true }];
  const fresh = [{ date: "2026-12-23T10:00", close: 1, hourly: false }];
  assert.deepEqual(withLatest(held, fresh), fresh);
});
