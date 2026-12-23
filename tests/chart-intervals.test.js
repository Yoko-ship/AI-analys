import test from "node:test";
import assert from "node:assert/strict";
import { CHART_INTERVALS, carriedInterval, defaultInterval, intervalAllowed, parseInterval, sessionIsOpen, withLatest } from "../frontend/src/lib/chartIntervals.js";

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
