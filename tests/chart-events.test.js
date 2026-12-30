import test from "node:test";
import assert from "node:assert/strict";
import { compact } from "../frontend/src/lib/format.js";
import { aggregateCompanyPricePoints } from "../frontend/src/charts/aggregatePricePoints.js";
import { eventKey, layoutBadges, periodLabel, placeEvents, placeSplits, splitRatio } from "../frontend/src/lib/chartEvents.js";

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

test("a split is named old:new in the smallest whole numbers", () => {
  assert.equal(splitRatio(3), "1:3");            // UZTL, UZTLP
  assert.equal(splitRatio(5), "1:5");            // URTS
  assert.equal(splitRatio(1.5), "2:3");          // ALSM
  assert.equal(splitRatio(1.694215), "121:205"); // ALKB, as the API rounds it
  assert.equal(splitRatio(1.333333), "3:4");
  assert.equal(splitRatio(121), "1:121");
  assert.equal(splitRatio(0.01), "100:1");
  [null, undefined, "", "x", 0, -2, NaN, Infinity].forEach((bad) => assert.equal(splitRatio(bad), null));
});

const split = (ex_date, ratio = 3, kind = "bonus") => ({ ex_date, ratio, kind });
const splitsAt = (adjustments, dates) => placeSplits(adjustments, dates.map((date) => ({ date }))).map((item) => item.index);

test("a split stands on the first session at the new price", () => {
  const uztlp = ["2026-04-17", "2026-04-20", "2026-04-21", "2026-04-22"];
  assert.deepEqual(placeSplits([split("2026-04-21")], uztlp.map((date) => ({ date }))),
    [{ event: { type: "split", date: "2026-04-21", ratio: 3, kind: "bonus" }, index: 2 }]);
  // No trades on the day itself: the next traded one.
  assert.deepEqual(splitsAt([split("2024-11-26", 5)], ["2024-11-22", "2024-11-25", "2024-11-28"]), [2]);
  assert.deepEqual(splitsAt([split("2026-04-21")], ["2026-04-20T15:00", "2026-04-21T10:00", "2026-04-21T11:00"]), [1]);
});

test("a split outside the drawn bars is left out, never pinned to an edge", () => {
  const dates = ["2026-04-20", "2026-04-21"];
  assert.deepEqual(splitsAt([split("2026-04-01")], dates), []);
  assert.deepEqual(splitsAt([split("2026-04-20")], dates), []);
  assert.deepEqual(splitsAt([split("2026-04-22")], dates), []);
  assert.deepEqual(placeSplits([split("2026-04-21")], []), []);
  assert.deepEqual(placeSplits(undefined, [{ date: "2026-04-21" }]), []);
  assert.deepEqual(splitsAt([split(null)], dates), []);
});

test("a weekly candle carries the split of its week, though dated by its last day", () => {
  const days = ["2026-04-16", "2026-04-17", "2026-04-20", "2026-04-21", "2026-04-24", "2026-04-27"]
    .map((date) => ({ date, close: 100 }));
  const weeks = aggregateCompanyPricePoints(days, "W");
  const [{ index }] = placeSplits([split("2026-04-21")], weeks);
  assert.equal(weeks[index].date, "2026-04-24");
});

const pill = (x, ratio, date = "2025-05-19") => ({ x, width: 70, event: { type: "split", date, ratio, kind: "split" } });
const reachOf = (badge) => (badge.width || 24) / 2;
const assertApart = (badges) => badges.forEach((a, i) => badges.slice(i + 1).forEach((b) =>
  assert.ok(a.lane !== b.lane || Math.abs(a.x - b.x) >= reachOf(a) + reachOf(b))));

test("two splits on one session are two labels, one above the other", () => {
  const items = [pill(200, 2), pill(200, 1.5, "2025-09-26")];
  assert.notEqual(eventKey(items[0].event), eventKey(items[1].event));
  assert.notEqual(eventKey(pill(1, 2).event), eventKey(pill(1, 1.5).event));
  const badges = layoutBadges(items);
  assert.deepEqual(badges.map((badge) => badge.lane), [0, 1]);
  assert.ok(badges.every((badge) => badge.events.length === 1));
});

test("a crowd beside a split neither joins its label nor lies over it", () => {
  const crowd = [170, 185, 200, 200, 215, 240].map((x, id) => ({ x, event: { type: "report", id } }));
  for (const splits of [[pill(200, 3)], [pill(200, 2), pill(200, 1.5)], [pill(200, 2), pill(200, 3), pill(200, 5), pill(200, 7)]]) {
    const badges = layoutBadges([...crowd, ...splits]);
    const labels = badges.filter((badge) => badge.events.some((event) => event.type === "split"));
    assert.equal(labels.length, splits.length);
    assert.ok(labels.every((badge) => badge.events.length === 1));
    assert.equal(badges.flatMap((badge) => badge.events).length, crowd.length + splits.length);
    assertApart(badges);
    assert.deepEqual(badges.map((badge) => badge.x), badges.map((badge) => badge.x).sort((a, b) => a - b));
  }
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

test("nothing stands on the library's logo in the corner", () => {
  const lanes = (xs) => layoutBadges(xs.map((x) => ({ x, event: { type: "report" } })), { clear: 44 }).map((badge) => [badge.x, badge.lane]);
  assert.deepEqual(lanes([14, 60]), [[14, 1], [60, 0]]);
  assert.deepEqual(lanes([14, 20, 26]).map(([, lane]) => lane), [1, 2, 3]);
});
