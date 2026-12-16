import test from "node:test";
import assert from "node:assert/strict";
import { dayMonth } from "../frontend/src/lib/dayMonth.js";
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
