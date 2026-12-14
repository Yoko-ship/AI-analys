import test from "node:test";
import assert from "node:assert/strict";
import { compact } from "../frontend/src/lib/format.js";
import { layoutBadges, periodLabel, placeEvents } from "../frontend/src/lib/chartEvents.js";

const points = ["2026-06-25", "2026-06-29", "2026-07-03"].map((date) => ({ date }));
const at = (date) => placeEvents([{ date }], points).map((item) => item.index);

test("an event stands on its own session, or the next one after a day without trades", () => {
  assert.deepEqual(at("2026-06-29"), [1]);
  assert.deepEqual(at("2026-06-30"), [2]);
});

test("an event after the last trade stays on the last bar; one before the first bar is left out", () => {
  assert.deepEqual(at("2026-12-07"), [2]);
  assert.deepEqual(at("2026-06-24"), []);
  assert.deepEqual(placeEvents([{ date: "2026-06-29" }], []), []);
  assert.deepEqual(placeEvents(undefined, points), []);
});

test("hourly bars take an event of the same day on the first hour", () => {
  const hours = [{ date: "2026-06-29T10:00" }, { date: "2026-06-29T11:00" }];
  assert.equal(placeEvents([{ date: "2026-06-29" }], hours)[0].index, 0);
});

test("badges never cover each other: lanes first, then one badge for several events", () => {
  const items = [100, 100, 105, 110, 300].map((x, id) => ({ x, event: { id } }));
  const badges = layoutBadges(items, { size: 24, lanes: 3 });
  assert.equal(badges.length, 4);
  assert.deepEqual(badges.map((badge) => badge.lane), [0, 1, 2, 0]);
  assert.deepEqual(badges[2].events.map((event) => event.id), [2, 3]);
  assert.equal(badges.flatMap((badge) => badge.events).length, items.length);
  badges.forEach((a, i) => badges.slice(i + 1).forEach((b) => assert.ok(a.lane !== b.lane || Math.abs(a.x - b.x) >= 24)));
});

test("a period is named by the months it covers", () => {
  assert.equal(periodLabel("2026Q3", "ru"), "9 мес. 2026");
  assert.equal(periodLabel("2025", "ru"), "2025 год");
  assert.equal(periodLabel("2026Q1", "uz"), "2026-yil 3 oy");
  assert.equal(periodLabel("2026Q2", "en"), "6M 2026");
});

test("large sums carry the units of the reader's language", () => {
  assert.equal(compact(8771988231000, "uz"), "8,77 trln");
  assert.equal(compact(8771988231000, "ru"), "8,77 трлн");
  assert.equal(compact(8771988231000, "en"), "8.77T");
});
