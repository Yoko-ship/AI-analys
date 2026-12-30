import test from "node:test";
import assert from "node:assert/strict";
import { chartDay, chartTick, uzbekDay, dayMonth } from "../frontend/src/lib/dayMonth.js";
import { formatDay } from "../frontend/src/features/news/calendarEvents.js";

// Chrome prints «M12 16» for an Uzbek month, so the names are ours.
test("Uzbek days are written out without the browser's month names", () => {
  assert.equal(dayMonth("2026-12-16", "uz"), "16-dekabr");
  assert.equal(formatDay("2026-12-16", "uz-UZ"), "2026-yil 16-dek");
  assert.equal(formatDay("2026-12-16", "uz-UZ", { day: "numeric", month: "short" }), "16-dek");
  assert.equal(formatDay("2026-12-16", "uz-UZ", { day: "numeric", month: "long" }), "16-dekabr");
  assert.equal(formatDay("2026-12-16", "uz-UZ", { month: "long", year: "numeric" }), "2026-yil dekabr");
  assert.equal(formatDay("2026-12-16", "uz-UZ", { weekday: "long", day: "numeric", month: "long" }), "chorshanba, 16-dekabr");
  assert.equal(formatDay("2026-12-13", "uz-UZ", { weekday: "long", day: "numeric", month: "short" }), "yakshanba, 13-dek");
  assert.equal(formatDay("2026-12-16", "uz-UZ", { weekday: "long", day: "numeric", month: "long", year: "numeric" }), "chorshanba, 2026-yil 16-dekabr");
});

test("Russian and English days still come from the browser", () => {
  assert.equal(formatDay("2026-12-16", "ru-RU", { day: "numeric", month: "long" }), "16 декабря");
  assert.equal(formatDay("2026-12-16", "en-US", { day: "numeric", month: "short" }), "Dec 16");
  assert.equal(formatDay("", "ru-RU"), "");
});

test("a chart names its dates in the reader's language, and no two Uzbek months alike", () => {
  const at = (text) => new Date(`${text}Z`);
  assert.deepEqual([chartTick(at("2026-01-05T00:00"), "uz", "year"), chartTick(at("2026-07-01T00:00"), "uz", "month"), chartTick(at("2026-06-01T00:00"), "uz", "month"),
    chartTick(at("2026-12-16T00:00"), "uz", "day"), chartTick(at("2026-12-16T11:30"), "uz", "time")], ["2026", "iyul", "iyun", "16-dek", "11:30"]);
  assert.equal(chartDay(at("2026-12-16T11:30"), "uz", { hours: true }), "2026-yil 16-dek, 11:30");
  assert.equal(chartDay(at("2026-12-16T00:00"), "uz"), "2026-yil 16-dek");
  assert.match(chartTick(at("2026-12-16T00:00"), "ru", "month"), /^дек/);
  assert.match(chartDay(at("2026-12-16T00:00"), "en"), /Dec/);
  assert.equal(new Set(Array.from({ length: 12 }, (_, i) => uzbekDay(`2026-${String(i + 1).padStart(2, "0")}-01`, { month: "short" }))).size, 12);
});
