import test from "node:test";
import assert from "node:assert/strict";
import { CHART_INTERVALS, carriedInterval, defaultInterval, intervalAllowed, intradayView, parseInterval, sessionIsOpen, withLatest } from "../frontend/src/lib/chartIntervals.js";
import { hourlyNote, minuteNote } from "../frontend/src/shared/intervalCopy.js";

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

// 23.12.2026, UZTLP on 1Г at M1: minutes for that day alone, and nothing drawn before it.
test("days before the stored bars come as daily candles, one source a day", () => {
  const minutes = session("2026-12-23", 32);
  const hours = month.slice(8, -1).flatMap((day) => session(day, 7, { hourly: true }));
  const old = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2026, 11, 23) - (399 - i) * 864e5).toISOString().slice(0, 10));
  const daily = old.map((date) => ({ date, close: 2, volume: date === "2026-12-05" ? 0 : 10, turnover: 0 }));
  const at = (range, size, bars, cutoff) => intradayView({ bars, daily, range, minutes: size, cutoff });
  for (const size of [1, 30, 60]) {
    const year = at("1y", size, [...hours, ...minutes], "2025-12-23");
    assert.equal(year.source[0].date, old[0]);              // the whole archive is a drag away
    assert.equal(year.period[0].date, "2025-12-24");
    assert.equal(year.opened.length, 320);
    assert.ok(year.opened[0].date < "2026-12-10");
    assert.deepEqual(year.source.slice(-32), minutes);
    const kinds = new Map();
    for (const bar of year.source) {
      const day = bar.date.slice(0, 10);
      kinds.set(day, (kinds.get(day) || new Set()).add(bar.date.includes("T") ? (bar.hourly ? "hour" : "minute") : "day"));
    }
    assert.ok([...kinds.values()].every((kind) => kind.size === 1));
    assert.equal(kinds.has("2026-12-05"), false);           // nobody traded: no candle
    assert.deepEqual(year.source.map((b) => b.date), year.source.map((b) => b.date).sort());
  }
  const week = at("1w", 1, minutes, "2026-12-16");
  assert.deepEqual(week.opened.map((b) => b.date).slice(0, 7), old.slice(-7, -1).concat("2026-12-23T10:00"));
  assert.deepEqual(at("1d", 1, minutes, null).opened, minutes);
  assert.deepEqual(at("1d", 1, [], null).opened, []);        // a day's close is not a minute chart
  // A security with no bars at all is drawn by its days.
  assert.equal(at("1y", 1, [], "2025-12-23").opened.length, 320);
  assert.equal(at("1m", 1, [], "2026-11-23").opened[0].date, "2026-11-24");
});

test("a period nobody traded in opens on the latest bars, not on the whole archive", () => {
  const daily = Array.from({ length: 900 }, (_, i) => ({ date: new Date(Date.UTC(2024, 0, 1) + i * 864e5).toISOString().slice(0, 10), close: 2, volume: 1 }));
  assert.equal(intradayView({ bars: [], daily, range: "1m", minutes: 1, cutoff: "2026-11-23" }).opened.length, 320);
});

test("the notes name where minutes start and what is drawn before them", () => {
  const minutes = session("2026-12-23", 3);
  const hours = session("2026-12-22", 3, { hourly: true });
  const days = [{ date: "2026-10-01", close: 1 }];
  const market = { from: "2026-12-23", complete: false };
  const all = minuteNote("2026-12-23", "ru", [...days, ...hours, ...minutes], market, 1, "1y");
  assert.match(all, /с 23 дек\. 2026/);
  assert.match(all, /часовыми свечами; минуты за прошлые сессии ещё загружаются/);
  assert.match(all, /дневными свечами/);
  assert.doesNotMatch(minuteNote("2026-12-23", "ru", minutes, null, 1, "1d"), /часовыми|дневными/);
  // No minutes and no hours: why, and what the candles are.
  const none = minuteNote(null, "ru", days, { from: "2026-10-26", complete: true }, 1, "1y");
  assert.match(none, /нет минутных данных за последние 60 дней/);
  assert.match(none, /дневными свечами/);
  for (const lang of ["uz", "en"]) assert.notEqual(minuteNote("2026-12-23", lang, [...days, ...minutes], market, 1, "1y"), all);
  // The first hourly day, not the first daily candle before it.
  assert.match(hourlyNote([...days, ...hours], "ru", "1y"), /с 22 дек\. 2026/);
  assert.match(hourlyNote([...days, ...hours], "ru", "1y"), /дневными свечами/);
  assert.match(hourlyNote(days, "ru", "1y"), /нет часовых данных/);
});
