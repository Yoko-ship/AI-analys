import test from "node:test";
import assert from "node:assert/strict";
import { barIndicators, ema, rsi, sma } from "../frontend/src/lib/indicators.js";

const ALL = ["sma20", "sma50", "sma200", "ema20", "ema50", "ema200", "bb", "rsi", "macd", "stoch"];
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

// TradingView and the strategy test skip them too (specification of 25.12.2026, §5).
test("a candle nobody traded in is not an observation: it repeats the value before it", () => {
  const traded = m5("2026-12-24", 50, (i) => 1200 + i);
  const quiet = m5("2026-12-24", 60).slice(50).map((bar) => ({ date: bar.date, close: 1300, quiet: true }));
  const alone = barIndicators(ALL, traded), mixed = barIndicators(ALL, [...traded, ...quiet]);
  const expected = Object.fromEntries(lines(alone));
  for (const [key, line] of lines(mixed)) {
    assert.deepEqual(line.slice(0, 50), expected[key], key);
    assert.ok(line.slice(50).every((value) => value === expected[key].at(-1)), key);
  }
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

test("days are counted as candles, whatever lies between them", () => {
  const sessions = Array.from({ length: 40 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 9, 1) + i * 2 * 864e5).toISOString().slice(0, 10), close: 100 + i * i }));
  const closes = sessions.map((p) => p.close);
  const { sma20, ema20, bb } = barIndicators(["sma20", "ema20", "bb"], sessions);
  assert.deepEqual(sma20, sma(closes, 20));
  assert.deepEqual([sma20[18], sma20[19]], [null, closes.slice(0, 20).reduce((a, b) => a + b) / 20]);
  assert.deepEqual(ema20, ema(closes, 20));
  assert.deepEqual(Object.keys(bb), ["mid", "upper", "lower"]);
});

test("a price that has not moved is neither strong nor weak from the first value", () => {
  assert.deepEqual(rsi(Array(16).fill(1287), 14).slice(14), [50, 50]);
  assert.equal(rsi(Array.from({ length: 16 }, (_, i) => 100 + i), 14)[14], 100);
});
