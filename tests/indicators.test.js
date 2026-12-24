import test from "node:test";
import assert from "node:assert/strict";
import { barIndicators, calendarSeries, dailyIndicators, rsi, sma } from "../frontend/src/lib/indicators.js";

const ALL = ["sma50", "sma200", "ema50", "ema200", "bb", "rsi", "macd", "stoch"];
const slot = (i) => `${String(10 + Math.floor(i / 12)).padStart(2, "0")}:${String((i % 12) * 5).padStart(2, "0")}`;
const m5 = (day, count, price = (i) => 1280 + (i % 5) * 3) => Array.from({ length: count }, (_, i) => ({
  date: `${day}T${slot(i)}`, open: price(i), high: price(i) + 2, low: price(i) - 2, close: price(i) }));
const lines = (result) => Object.entries(result).flatMap(([key, value]) => (Array.isArray(value)
  ? [[key, value]] : Object.entries(value).map(([part, line]) => [`${key}.${part}`, line])));

// 24.12.2026, QZSM: every indicator on M5 was looked up by a calendar day, and none was drawn.
test("every indicator is calculated on candles within the day, one value a candle", () => {
  const bars = ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"].flatMap((day) => m5(day, 72));
  const result = barIndicators(ALL, bars);
  assert.deepEqual(Object.keys(result), ALL);
  for (const [key, line] of lines(result)) {
    assert.equal(line.length, bars.length, key);
    assert.equal(line[0], null, key);
    assert.ok(Number.isFinite(line.at(-1)), key);
  }
  assert.deepEqual([result.sma50[48], result.rsi[13]], [null, null]);     // the window is not full yet
  assert.equal(result.sma50[49], sma(bars.map((bar) => bar.close), 50)[49]);
  assert.deepEqual(barIndicators(["rsi"], []), { rsi: [] });
  assert.deepEqual(barIndicators(["unknown"], bars), {});
});

test("a candle nobody traded in is time at the last price", () => {
  const traded = m5("2026-12-24", 50, () => 1200);
  const quiet = m5("2026-12-24", 60).slice(50).map((bar) => ({ date: bar.date, close: 1300, quiet: true }));
  const { sma50, stoch } = barIndicators(["sma50", "stoch"], [...traded, ...quiet]);
  assert.equal(sma50[49], 1200);
  assert.equal(sma50.at(-1), (40 * 1200 + 10 * 1300) / 50);
  assert.ok(stoch.k.at(-1) > 90);                             // no high or low of its own: the close stands for both
});

test("hours standing in for a day are not averaged together with minutes", () => {
  const hours = (day, price) => Array.from({ length: 7 }, (_, i) => ({ date: `${day}T${10 + i}:00`, close: price, hourly: true }));
  const bars = [...m5("2026-12-21", 60, () => 1000), ...hours("2026-12-22", 5000), ...m5("2026-12-23", 60, () => 1100)];
  const { sma50 } = barIndicators(["sma50"], bars);
  assert.equal(sma50.length, bars.length);
  assert.deepEqual(sma50.slice(50, 60), Array(10).fill(1000));
  assert.deepEqual(sma50.slice(60, 67 + 49), Array(7 + 49).fill(null));
  assert.deepEqual(sma50.slice(67 + 49), Array(11).fill(1100));
  // Fifteen days of hours in a row are one series of their own.
  const month = Array.from({ length: 15 }, (_, i) => hours(`2026-11-${10 + i}`, 900)).flat();
  assert.equal(barIndicators(["rsi", "sma50"], month).sma50.at(-1), 900);
});

test("days, weeks and months are still counted in calendar days", () => {
  const sessions = Array.from({ length: 40 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 9, 1) + i * 2 * 864e5).toISOString().slice(0, 10), close: 100 + i }));
  const cal = calendarSeries(sessions);
  const dates = sessions.map((p) => p.date);
  const { sma50, bb } = dailyIndicators(["sma50", "bb"], cal, dates);
  assert.equal(sma50.length, dates.length);
  assert.equal(sma50[24], null);                              // the 49th calendar day
  assert.equal(sma50[25], sma(cal.close, 50)[50]);            // the 51st, on the 26th session
  assert.deepEqual(Object.keys(bb), ["mid", "upper", "lower"]);
  assert.deepEqual(dailyIndicators(["rsi"], calendarSeries([]), []), {});
});

test("a price that has not moved is neither strong nor weak from the first value", () => {
  assert.deepEqual(rsi(Array(16).fill(1287), 14).slice(14), [50, 50]);
  assert.equal(rsi(Array.from({ length: 16 }, (_, i) => 100 + i), 14)[14], 100);
});
