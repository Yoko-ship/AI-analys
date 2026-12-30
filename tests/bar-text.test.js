import test from "node:test";
import assert from "node:assert/strict";
import { axisLabels, barLabel, candleParts, historyStart, inProgress } from "../frontend/src/lib/barText.js";
import { aggregateCompanyPricePoints } from "../frontend/src/charts/aggregatePricePoints.js";
import { DOWN, FLAT, UP, moveTones, ohlcBar } from "../frontend/src/charts/lwCore.js";
import { joinedCandles, rollUp, withQuietBars } from "../frontend/src/lib/chartIntervals.js";
import { qzsmTrades, rolled } from "../e2e/intraday-feed.js";

const plain = (value) => String(value).replace(/[\u00a0\u202f]/g, " ");

test("a candle is named by the time it starts, as long as it lasts", () => {
  const label = (date, interval, lang = "ru", more = {}) => barLabel({ date, ...more }, interval, lang);
  assert.equal(label("2026-12-23T10:05", "m5"), "23.12.2026 10:05");
  assert.equal(label("2026-12-23T10:00", "H"), "23.12.2026 10:00–11:00");
  assert.equal(label("2026-12-22T10:00", "m5", "ru", { hourly: true }), "22.12.2026 10:00–11:00");
  assert.equal(label("2026-12-23", "D"), "23.12.2026, ср");
  assert.equal(label("2026-12-23", "D", "uz"), "23.12.2026, chor");
  assert.equal(label("2026-12-23", "D", "en"), "23.12.2026, Wed");
  assert.equal(label("2026-12-23", "W"), "21–25.12.2026");
  assert.equal(label("2026-12-04", "W"), "30.11–04.12.2026");
  assert.equal(label("2027-01-01", "W"), "28.12.2026–01.01.2027");
  assert.equal(label("2026-12-26", "W"), "21–26.12.2026");        // trades on a Saturday
  assert.equal(label("2026-12-23", "M"), "декабрь 2026");
  assert.equal(label("2026-12-23", "M", "uz"), "dekabr 2026");
  assert.equal(label("2026-12-23", "M", "en"), "December 2026");
});

test("the last candle is unfinished until its own end", () => {
  const at = (iso, date, interval, more = {}) => inProgress({ date, ...more }, interval, new Date(iso));
  assert.equal(at("2026-12-23T05:07:00Z", "2026-12-23T10:05", "m5"), true);      // 10:07
  assert.equal(at("2026-12-23T05:10:00Z", "2026-12-23T10:05", "m5"), false);
  assert.equal(at("2026-12-24T05:07:00Z", "2026-12-23T10:05", "m5"), false);
  assert.equal(at("2026-12-23T05:59:00Z", "2026-12-23T10:00", "H"), true);
  assert.equal(at("2026-12-23T05:59:00Z", "2026-12-23T10:00", "m5", { hourly: true }), true);
  assert.equal(at("2026-12-23T11:00:00Z", "2026-12-23", "D"), true);              // 16:00
  assert.equal(at("2026-12-23T11:30:00Z", "2026-12-23", "D"), false);
  assert.equal(at("2026-12-23T20:00:00Z", "2026-12-23", "W"), true);              // the week goes on
  assert.equal(at("2026-12-25T11:30:00Z", "2026-12-25", "W"), false);
  assert.equal(at("2026-12-23T20:00:00Z", "2026-12-23", "M"), true);
  assert.equal(at("2026-12-31T11:30:00Z", "2026-12-30", "M"), false);
  assert.equal(at("2027-01-05T07:00:00Z", "2026-12-30", "M"), false);
});

test("the line above the chart: date, price, change, volume, and the candle's own prices when candles are drawn", () => {
  const bar = { date: "2026-12-23T15:55", open: 6.43, high: 6.45, low: 6.42, close: 6.43, volume: 3_600_000, turnover: 23_100_000, trades: 41 };
  const line = (more, previous = 6.42, lang = "ru", ohlc = true) => plain(candleParts({ interval: "m5", bar: { ...bar, ...more }, previous, lang, ohlc })
    .map((part) => part.text).join(" · "));
  assert.equal(line({}), "23.12.2026 15:55 · 6,43 · +0,16% · Откр 6,43 · Макс 6,45 · Мин 6,42 · Объём 3,6 млн шт / 23,1 млн сум · 41 сделка");
  assert.equal(line({}, 6.42, "ru", false), "23.12.2026 15:55 · 6,43 · +0,16% · Объём 3,6 млн шт / 23,1 млн сум · 41 сделка");
  assert.match(line({ trades: 42 }), /42 сделки$/);
  assert.match(line({ trades: 45 }), /45 сделок$/);
  // Unknown figures are left out, never printed as zero.
  assert.match(line({ trades: null }), /млн сум$/);
  assert.match(line({ volume: 0 }), /Объём 23,1 млн сум/);
  assert.doesNotMatch(line({ volume: 0, turnover: 0, trades: null }), /Объём/);
  assert.match(line({ open: null, high: null, low: null }), /\+0,16% · Объём/);
  assert.doesNotMatch(line({}, null), /%/);
  assert.equal(candleParts({ interval: "D", bar, previous: 6.5, lang: "ru" }).find((part) => part.key === "change").tone, "down");
  assert.match(line({}, 6.42, "uz"), /41 bitim$/);
  assert.match(line({ trades: 1 }, 6.42, "en"), /3\.6M shares \/ 23\.1M UZS · 1 trade$/);
});

const at = (day, times) => times.map((time) => ({ date: `${day}T${time}` }));

test("the axis carries hours within a day and days across them", () => {
  const every = (step, from = 600, to = 960) => Array.from({ length: (to - from) / step }, (_, i) => from + i * step)
    .map((m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
  const texts = (step, interval, more) => [...axisLabels([...at("2026-12-23", every(step)), ...at("2026-12-24", every(step))], interval, "ru", more).values()].filter(Boolean);
  assert.deepEqual(texts(1, "m1").slice(0, 4), ["23 дек", "10:30", "11:00", "11:30"]);
  assert.ok(texts(1, "m1").includes("24 дек"));
  assert.deepEqual(texts(5, "m5").slice(0, 4), ["23 дек", "11:00", "12:00", "13:00"]);
  assert.deepEqual(texts(15, "m15").slice(0, 4), ["23 дек", "12:00", "14:00", "24 дек"]);
  assert.deepEqual(texts(30, "m30"), ["23 дек", "24 дек"]);
  assert.deepEqual(texts(60, "H"), ["23 дек", "24 дек"]);
  assert.deepEqual(texts(60, "H", { hours: true }).slice(0, 3), ["23 дек", "11:00", "12:00"]);   // zoomed into a day or two
  assert.deepEqual([...axisLabels(at("2026-12-23", ["10:17", "11:43"]), "m1", "uz").values()], ["23-dek", "11:43"]);
});

test("days, weeks and months are named by what changes", () => {
  const labels = (dates, interval, lang = "ru") => [...axisLabels(dates.map((date) => ({ date })), interval, lang).values()];
  assert.deepEqual(labels(["2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02", "2027-01-04"], "D"), ["27", "30", "дек", "2", "2027"]);
  assert.deepEqual(labels(["2026-11-27", "2026-12-04", "2026-12-11", "2027-01-08"], "W"), ["нояб", "дек", "", "2027"]);
  assert.deepEqual(labels(["2026-10-30", "2026-11-30", "2027-01-29"], "M"), ["окт", "нояб", "2027"]);
  assert.deepEqual(labels(["2026-11-27", "2026-12-04"], "W", "en"), ["Nov", "Dec"]);
});

test("the start of the history says which history it is", () => {
  const hour = { date: "2026-10-26T10:00", hourly: true }, minute = { date: "2026-12-23T10:00" };
  assert.equal(historyStart([minute], "m5", "ru"), "Минутная история с 23.12.2026");
  assert.equal(historyStart([hour, minute], "m5", "ru"), "Минутная история с 23.12.2026, раньше — часовые свечи с 26.10.2026");
  assert.equal(historyStart([hour], "m5", "ru"), "Часовая история с 26.10.2026");
  assert.equal(historyStart([{ date: "2026-10-26T10:00" }], "H", "ru"), "Часовая история с 26.10.2026");
  assert.equal(historyStart([{ date: "2018-01-23" }], "W", "ru"), "Начало торгов 23.01.2018");
});

test("weeks and months add up their trades and remember where they began", () => {
  const day = (date, trades) => ({ date, open: 1, high: 1, low: 1, close: 1, volume: 1, turnover: 1, trades });
  const [first, second] = aggregateCompanyPricePoints([day("2026-12-14", 2), day("2026-12-18", 3), day("2026-12-21", 4), day("2026-12-22", null)], "W");
  assert.deepEqual([first.trades, first.start, first.date], [5, "2026-12-14", "2026-12-18"]);
  assert.equal(second.trades, null);          // one day's count is unknown: so is the week's
});

const toneOf = (drawn) => ({ [UP]: "up", [DOWN]: "down", [FLAT]: "flat" })[drawn.color] || (drawn.close > drawn.open ? "up" : "down");
const coloured = (bars) => { const tones = moveTones(bars); return bars.map((bar, i) => ohlcBar(bar, i, tones[i])); };

// QZSM, 24.12.2026: from 12:25 to 14:10 the candles between a fall and a rise were grey.
test("a candle whose price did not move has the colour of the last move", () => {
  const minutes = rolled(qzsmTrades("2026-12-24"), 1).map((bar) => ({ ...bar, turnover: bar.value }));
  const bars = joinedCandles(withQuietBars(rollUp(minutes, 5), 5));
  const runs = [];
  coloured(bars).forEach((drawn, i) => {
    const time = bars[i].date.slice(11), tone = toneOf(drawn);
    if (runs.at(-1)?.[0] === tone) runs.at(-1)[2] = time;
    else runs.push([tone, time, time]);
  });
  // Nothing is known before the first trade, so it alone is grey.
  assert.deepEqual(runs, [["flat", "12:20", "12:20"], ["down", "12:25", "14:05"], ["up", "14:10", "14:15"],
    ["down", "14:20", "14:25"], ["up", "14:30", "15:10"], ["down", "15:15", "15:55"]]);
});

test("the last move is carried through wicks, missing ranges and daily candles", () => {
  const flat = (close, more = {}) => ({ open: close, high: close, low: close, close, ...more });
  assert.deepEqual(moveTones([flat(5), flat(5), flat(6), flat(6), flat(4), flat(4)]), [0, 0, 1, 1, -1, -1]);
  assert.deepEqual(moveTones([flat(5, { open: 6, high: 6 }), flat(5)]), [-1, -1]);       // the first one by its own open
  assert.deepEqual(moveTones([{ close: 5, open: null }, { close: 5 }, { close: 4 }]), [0, 0, -1]);
  assert.deepEqual(moveTones([]), []);
  const [, wick, bare, day, own] = coloured([flat(6), flat(5, { high: 6, low: 4 }), { close: 5 }, flat(7), { open: 9, high: 9, low: 8, close: 8 }]);
  assert.deepEqual([wick.color, wick.wickColor, wick.borderColor, wick.high, wick.low], [DOWN, DOWN, DOWN, 6, 4]);
  assert.deepEqual([bare.color, bare.open], [DOWN, 5]);
  assert.equal(day.color, UP);                            // opened where it closed, above the day before
  assert.equal(own.color, undefined);                     // red by its own open, though the close rose
});
