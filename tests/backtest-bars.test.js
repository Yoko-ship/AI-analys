import test from "node:test";
import assert from "node:assert/strict";
import { ALLOWED, DEFAULT_PERIOD, barsFor, barsPerYear, daysWithin, isoOf, periodFor, startOf } from "../frontend/src/lib/backtest/bars.js";
import { historyOf, walk, weekdays } from "./backtest-history.js";

const day = (time) => new Date(time * 1000).toISOString().slice(0, 10);
const stamp = (time) => new Date(time * 1000).toISOString().slice(0, 16);

test("§8.15: each interval offers only the periods of table 5а", () => {
  assert.deepEqual(ALLOWED.m1, ["1d", "1w"]);
  for (const key of ["m3", "m5", "m10", "m15", "m30", "H"]) assert.deepEqual(ALLOWED[key], ["1d", "1w", "1m"]);
  assert.equal(ALLOWED.D.length, 10);
  assert.deepEqual(ALLOWED.W, ["6m", "ytd", "1y", "3y", "5y", "max"]);
  assert.deepEqual(ALLOWED.M, ["1y", "3y", "5y", "max"]);
  assert.deepEqual(DEFAULT_PERIOD, { m1: "1d", m3: "1w", m5: "1w", m10: "1w", m15: "1m", m30: "1m", H: "1m", D: "1y", W: "3y", M: "max" });
  assert.equal(periodFor("H", "1w"), "1w");
  assert.equal(periodFor("H", "3y"), "1m");
});

test("a period is cut from the market's last day, the whole history stays for warming up", () => {
  const history = historyOf(walk(600));
  const set = barsFor(history, null, "D", "1y");
  assert.equal(set.full.length, 600);
  assert.equal(set.bars[0], set.full[set.offset]);
  assert.ok(day(set.bars[0].time) > "2025-04-17" && day(set.full[set.offset - 1].time) <= "2025-04-17", day(set.bars[0].time));
  assert.equal(barsFor(history, null, "D", "max").offset, 0);
  assert.equal(barsFor(history, null, "D", "1d").bars.length, 1);
});

test("§8.7: a security nobody traded in the period gives no bars and no error", () => {
  const rows = walk(300).map((row, i) => (i < 200 ? row : null));
  const set = barsFor(historyOf(rows), null, "D", "1m");
  assert.deepEqual(set.bars, []);
  assert.equal(set.full.length, 200);
  assert.deepEqual(barsFor(historyOf([]), null, "D", "1y").bars, []);
});

test("§8.29: the periods of a security that left the exchange end on its last trading day", () => {
  const rows = walk(300).map((row, i) => (i < 200 ? row : null));
  const set = barsFor(historyOf(rows, { halted: true }), null, "D", "1m");
  assert.ok(set.bars.length > 15);
});

test("§8.31: a Saturday with trades is a bar like any other", () => {
  const days = [...weekdays(5), "2024-01-06", "2024-01-08"];
  const set = barsFor(historyOf([1, 2, 3, 4, 5, 6, 7], { days }), null, "D", "max");
  assert.equal(day(set.bars[5].time), "2024-01-06");
});

test("weeks and months are rolled up from days, by the last day traded in them", () => {
  const history = historyOf([[10, 12, 9, 11], [11, 15, 10, 14], [14, 14, 8, 9], [9, 10, 9, 10], [10, 11, 10, 11], [20, 21, 19, 20]], { quantity: 100 });
  const { bars } = barsFor(history, null, "W", "max");
  assert.equal(bars.length, 2);
  assert.deepEqual({ ...bars[0], time: day(bars[0].time), start: day(bars[0].start) },
    { time: "2024-01-05", start: "2024-01-01", open: 10, high: 15, low: 8, close: 11, volume: 500, turnover: 5500, trades: 250 });
});

test("§8.15: minute bars are the exchange's, with a flat candle where nobody traded", () => {
  const intraday = { points: [
    { date: "2024-01-02T10:00", open: 10, high: 12, low: 10, close: 11, volume: 50, value: 550, trades: 3 },
    { date: "2024-01-02T12:00", open: 11, high: 11, low: 9, close: 9, volume: 5, value: 45 },
    { date: "2024-01-01T10:00", open: 7, high: 7, low: 7, close: 7, volume: 1, value: 7, hourly: true },
  ].sort((a, b) => (a.date < b.date ? -1 : 1)) };
  const { bars, full } = barsFor(historyOf([7, 9]), intraday, "m30", "1w");
  assert.ok(full.every((bar) => day(bar.time) === "2024-01-02"), "an hour standing in for a day without minutes is no half-hour candle");
  assert.equal(stamp(bars[0].time), "2024-01-02T10:00");
  assert.equal(bars.length, 12);
  assert.deepEqual([bars[1].open, bars[1].close, bars[1].volume, bars[1].quiet], [11, 11, 0, true]);
  assert.equal(bars[0].turnover, 550);
});

test("§5а: a year is 250 days, 52 weeks, 12 months, or the session's own number of minute candles", () => {
  assert.deepEqual(["D", "W", "M", "H", "m30", "m1"].map(barsPerYear), [250, 52, 12, 1500, 3000, 90000]);
});

test("own dates: whole candles within them, the next one traded and the one before; the rest is kept for the chart", () => {
  const history = historyOf(walk(400, 3), { days: weekdays(400, "2025-01-01") });
  // A Saturday to a Sunday.
  const set = barsFor(history, null, "D", "1y", { range: { from: "2025-03-01", to: "2025-06-01" } });
  assert.deepEqual([isoOf(set.bars[0].time), isoOf(set.bars.at(-1).time)], ["2025-03-03", "2025-05-30"]);
  assert.equal(set.all.length, 400);
  assert.equal(isoOf(set.full.at(-1).time), "2025-05-30", "nothing later is known to the test");
  assert.equal(set.offset, set.full.length - set.bars.length);
  assert.equal(daysWithin(history, set, { from: "2025-03-01", to: "2025-03-07" }), 5);
  const weeks = barsFor(history, null, "W", "1y", { range: { from: "2025-03-05", to: "2025-06-04" } });
  assert.ok(isoOf(startOf(weeks.bars[0])) >= "2025-03-05" && isoOf(weeks.bars.at(-1).time) <= "2025-06-04");
  assert.equal(barsFor(history, null, "D", "1y", { range: { from: "2020-01-01", to: "2020-06-01" } }).bars.length, 0);
  assert.equal(barsFor(history, null, "D", "1y", { range: { from: "2025-03-03", to: "2099-01-01" } }).bars.at(-1).time, set.all.at(-1).time, "past the end of the history: to its last day");
});
