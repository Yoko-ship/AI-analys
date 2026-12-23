import test from "node:test";
import assert from "node:assert/strict";
import { CHART_INTERVALS, dailyView, intradayView, linkedInterval, loadNeed, parseInterval, periodAllowed, sessionIsOpen, withLatest } from "../frontend/src/lib/chartIntervals.js";
import { minuteNote, periodHint } from "../frontend/src/shared/intervalCopy.js";

const PERIODS = ["1d", "1w", "1m", "3m", "6m", "ytd", "1y", "3y", "5y", "max"];
const fits = (interval, day = "2026-12-23") => PERIODS.filter((period) => periodAllowed(interval, period, day)).join(" ");

test("each interval takes the periods that are readable at it, and D takes all", () => {
  assert.equal(fits("m1"), "1d 1w");
  for (const key of ["m3", "m5", "m10", "m15", "m30"]) assert.equal(fits(key), "1d 1w 1m");
  assert.equal(fits("H"), "1d 1w 1m 3m");
  assert.equal(fits("D"), PERIODS.join(" "));
  assert.equal(fits("W"), "3m 6m ytd 1y 3y 5y max");
  assert.equal(fits("M"), "6m ytd 1y 3y 5y max");
  assert.equal(CHART_INTERVALS.length, 10);
});

test("since the start of the year is as long as the year is old", () => {
  assert.equal(periodAllowed("m1", "ytd", "2027-01-05"), true);
  assert.equal(periodAllowed("m5", "ytd", "2027-01-29"), true);
  assert.equal(periodAllowed("m5", "ytd", "2027-03-01"), false);
  assert.equal(periodAllowed("W", "ytd", "2027-01-29"), false);
  assert.equal(periodAllowed("D", "nonsense"), false);
});

test("the hint names the limit and an interval that can show the period", () => {
  assert.equal(periodHint("m1", "1m", "ru"), "Для M1 — до 1 недели. Выберите 1ч или D");
  assert.equal(periodHint("m5", "1y", "ru"), "Для M5 — до 1 месяца. Выберите D");
  assert.equal(periodHint("H", "1y", "ru"), "Для 1ч — до 3 месяцев. Выберите D");
  assert.equal(periodHint("W", "1w", "ru"), "Для W — от 3 месяцев. Выберите 1ч или D");
  assert.equal(periodHint("M", "3m", "ru"), "Для M — от 6 месяцев. Выберите 1ч или D");
  assert.equal(periodHint("m1", null, "ru"), "Для M1 — до 1 недели. Выберите 1ч или D");   // zoomed out to the limit
  for (const lang of ["uz", "en"]) assert.match(periodHint("m1", "1m", lang), /M1.*D/);
});

test("a link names an interval by its key, and an old one without it opens as it did", () => {
  assert.equal(parseInterval("m5"), "m5");
  assert.equal(parseInterval("M"), "M");
  for (const wrong of ["M5", "m2", "", null, undefined, "toString"]) assert.equal(parseInterval(wrong), null);
  assert.deepEqual(["1d", "1w", "1m", "max", undefined].map((range) => linkedInterval(range)), ["H", "H", "D", "D", "D"]);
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
  // The hour's stand-in, or a bar whose trades were not counted yet, is replaced at equal figures.
  const hour = [{ date: "2026-12-23T10:00", close: 1, hourly: true }];
  assert.deepEqual(withLatest(hour, [{ ...hour[0], hourly: false }])[0].hourly, false);
  assert.equal(withLatest(hour, [{ ...hour[0], trades: 4 }])[0].trades, 4);
});

const session = (day, count, extra = {}) => Array.from({ length: count }, (_, i) => ({
  date: `${day}T${String(10 + Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`, close: 1, ...extra }));
const workdays = (last, count) => {
  const out = [];
  for (let t = Date.parse(`${last}T00:00:00Z`); out.length < count; t -= 864e5) {
    if (![0, 6].includes(new Date(t).getUTCDay())) out.unshift(new Date(t).toISOString().slice(0, 10));
  }
  return out;
};
const days = workdays("2026-12-23", 90);
const bars = days.flatMap((day) => session(day, 20));
const daysIn = (view) => [...new Set(view.source.slice(view.from, view.to + 1).map((bar) => bar.date.slice(0, 10)))];
const open = (interval, more = {}) => intradayView({ bars, interval, period: null, asOf: "2026-12-23", ...more });

test("an interval opens on its own number of trading days, whatever is stored before them", () => {
  for (const [interval, count] of [["m1", 1], ["m3", 1], ["m5", 2], ["m10", 3], ["m15", 5], ["m30", 10]]) {
    const view = open(interval);
    assert.deepEqual(daysIn(view), days.slice(-count), interval);
    assert.equal(view.source, bars, "the rest is a drag away");
  }
  assert.deepEqual(daysIn(open("H")), days.filter((day) => day > "2026-11-23"));
});

test("a period moves the edges of the view, and one without trades opens the interval's own", () => {
  assert.deepEqual(daysIn(open("m5", { period: "1w" })), days.filter((day) => day > "2026-12-16"));
  assert.deepEqual(daysIn(open("m5", { period: "1d" })), ["2026-12-23"]);
  assert.deepEqual(daysIn(open("H", { period: "3m" })), days.filter((day) => day > "2026-09-23"));
  const old = bars.filter((bar) => bar.date < "2026-10-01");
  assert.deepEqual(daysIn(open("m5", { bars: old, period: "1w" })), days.filter((day) => day < "2026-10-01").slice(-2));
  // Nobody traded today: 1Д and M1 are the last day somebody did.
  const friday = bars.filter((bar) => bar.date < "2026-12-19");
  assert.deepEqual(daysIn(open("m1", { bars: friday, asOf: "2026-12-21" })), ["2026-12-18"]);
  assert.deepEqual(daysIn(open("m1", { bars: friday, asOf: "2026-12-21", period: "1d" })), ["2026-12-18"]);
});

test("one day is never drawn from the hours that stand in for minutes", () => {
  const hours = (list) => list.flatMap((day) => session(day, 7, { hourly: true }));
  const today = session("2026-12-23", 30);
  const month = [...hours(days.slice(-20, -1)), ...today];
  assert.equal(daysIn(open("m5", { bars: month })).length, 2);
  assert.deepEqual(daysIn(open("m1", { bars: month })), ["2026-12-23"]);
  assert.equal(open("m1", { bars: month }).source.length, month.length);
  // Today's minutes are not in yet: the last session that has them ends the chart.
  const late = [...session("2026-12-22", 5), ...hours(["2026-12-23"])];
  assert.deepEqual(open("m1", { bars: late }).source, late.slice(0, 5));
  assert.equal(open("m5", { bars: late }).source, late);
  assert.equal(open("m5", { bars: hours(days.slice(-3)), period: "1d" }).source.length, 0);
  // No minutes at all: the hours as they are, never a day's price as a minute candle.
  assert.equal(daysIn(open("m1", { bars: hours(days.slice(-20)) })).length, 10);
  assert.equal(open("m1", { bars: [] }).source.length, 0);
});

test("a changed interval stays on the date that was viewed", () => {
  const view = open("m5", { anchor: "2026-11-04" });
  assert.deepEqual(daysIn(view), ["2026-11-03", "2026-11-04"]);
  assert.ok(daysIn(open("m15", { anchor: "2026-11-04T10:07" })).includes("2026-11-04"));
  assert.deepEqual(daysIn(open("m1", { anchor: "2020-01-01" })), [days[0]]);   // before the first candle: the nearest
  const hour = daysIn(open("H", { anchor: "2026-10-28" }));
  assert.ok(hour[0] >= "2026-10-12" && hour[0] < "2026-10-15" && hour.at(-1) > "2026-11-10" && hour.at(-1) < "2026-11-14");
});

test("what has to be loaded before a view can open", () => {
  assert.deepEqual(loadNeed({ interval: "m30", period: null, asOf: "2026-12-23" }), { sessions: 10, from: null });
  assert.deepEqual(loadNeed({ interval: "H", period: null, asOf: "2026-12-23" }), { sessions: 1, from: "2026-11-23" });
  assert.deepEqual(loadNeed({ interval: "H", period: "3m", asOf: "2026-12-23" }), { sessions: 1, from: "2026-09-23" });
  assert.equal(loadNeed({ interval: "m5", period: null, asOf: "2026-12-23", anchor: "2026-08-03T11:00" }).from < "2026-08-01", true);
});

const daily = workdays("2026-12-23", 900).map((date, i) => ({ date, open: 1, high: 2, low: 1, close: 1 + (i % 2), volume: 10, turnover: 20 }));
const openDaily = (interval, more = {}) => dailyView({ daily, interval, period: null, asOf: "2026-12-23", ...more });

test("D opens on the last year, weeks and months on the whole history", () => {
  assert.equal(daysIn(openDaily("D"))[0], "2025-12-24");
  for (const key of ["W", "M"]) assert.equal(openDaily(key).from, 0);
  assert.equal(daysIn(openDaily("D", { period: "1m" }))[0], "2026-11-24");
  assert.equal(daysIn(openDaily("D", { period: "1d" })).length, 1);
  assert.equal(openDaily("D", { period: "max" }).from, 0);
  assert.equal(openDaily("W", { period: "3m" }).source.length, openDaily("W").source.length);
  const year = daysIn(openDaily("D", { anchor: "2025-03-14" }));
  assert.ok(year[0] < "2024-09-20" && year.at(-1) > "2025-09-05" && year.at(-1) < "2025-09-20");
});

test("a chosen period without prices is empty, an interval's own opening is not", () => {
  const old = daily.filter((point) => point.date < "2025-06-01");
  assert.equal(openDaily("D", { daily: old, period: "1m" }).empty, true);
  assert.equal(openDaily("D", { daily: old }).empty, false);
  assert.ok(daysIn(openDaily("D", { daily: old })).length > 200);
  assert.deepEqual(daysIn(openDaily("D", { daily: old, period: "1d" })), ["2025-05-30"]);
});

test("the note names where minutes start and what stands in for them", () => {
  const minutes = session("2026-12-23", 3);
  const hours = session("2026-12-22", 3, { hourly: true });
  const market = { from: "2026-12-23", complete: false };
  const all = minuteNote("2026-12-23", "ru", [...hours, ...minutes], market);
  assert.match(all, /с 23 дек\. 2026/);
  assert.match(all, /часовыми свечами; минуты за прошлые сессии ещё загружаются/);
  assert.doesNotMatch(all, /дневными/);
  assert.doesNotMatch(minuteNote("2026-12-23", "ru", minutes, null), /часовыми/);
  for (const lang of ["uz", "en"]) assert.notEqual(minuteNote("2026-12-23", lang, [...hours, ...minutes], market), all);
});
