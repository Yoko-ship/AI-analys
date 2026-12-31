import test from "node:test";
import assert from "node:assert/strict";
import { HIGH, LOW, MEDIUM } from "../frontend/src/lib/liquidityLevels.js";
import { levelAt } from "../frontend/src/lib/backtest/liquidity.js";
import { CHART_INTERVALS, dailyView, intervalFor, intradayView, joinedCandles, leastMinutes, linkedInterval, loadNeed, offeredInterval, parseInterval, periodFor, rollUp, sessionIsOpen, withLatest, withQuietBars } from "../frontend/src/lib/chartIntervals.js";
import { candleParts } from "../frontend/src/lib/barText.js";
import { adjustedHint, minuteNote, zoomLimit } from "../frontend/src/shared/intervalCopy.js";
import { every, minuteTrades, rolled, withHours } from "../e2e/intraday-feed.js";

const PERIODS = ["1d", "1w", "1m", "3m", "6m", "ytd", "1y", "3y", "5y", "max"];
const DAY = "2026-12-23";
const intervals = CHART_INTERVALS.map((interval) => interval.key);

// The specification's table (25.12.2026, §3), read from both sides.
test("a period brings the interval it can be read at", () => {
  const at = (period, interval) => intervalFor(period, interval, { day: DAY });
  assert.deepEqual(["D", "W", "M"].map((from) => at("1d", from)), ["m5", "m5", "m5"]);
  assert.deepEqual(["D", "W", "M"].map((from) => at("1w", from)), ["m30", "m30", "m30"]);
  assert.deepEqual(["m1", "m3", "m5", "m10", "m15", "H", "D", "W"].map((from) => at("1m", from)), ["m30", "m30", "m30", "m10", "m15", "H", "D", "D"]);
  for (const period of ["3m", "6m", "ytd", "1y", "3y", "5y", "max"]) {
    for (const from of ["m1", "m30", "H", "D"]) assert.equal(at(period, from), "D", `${period} ${from}`);
  }
  for (const interval of ["m1", "m5", "H"]) assert.deepEqual([at("1d", interval), at("1w", interval)], [interval, interval]);
  assert.deepEqual([at("1y", "W"), at("max", "M"), at("3m", "W")], ["W", "M", "D"]);
});

test("an interval brings the period it can be read over", () => {
  const at = (interval, period) => periodFor(interval, period, DAY);
  for (const long of ["3m", "6m", "ytd", "1y", "max"]) {
    assert.deepEqual(["m1", "m5", "m10", "m30", "H"].map((interval) => at(interval, long)), ["1d", "1d", "1w", "1w", "1m"], long);
  }
  assert.deepEqual([at("m5", "1m"), at("m15", "1m"), at("m5", "1w"), at("H", "1d")], ["1d", "1m", "1w", "1m"]);
  for (const short of ["1d", "1w", "1m", "3m"]) assert.deepEqual([at("W", short), at("M", short)], ["1y", "1y"], short);
  assert.deepEqual([at("D", "1d"), at("D", "1w"), at("D", "1m"), at("W", "6m"), at("D", "max")], ["1y", "1y", "1m", "6m", "max"]);
});

test("the two halves of the table agree: what one gives, the other leaves alone", () => {
  for (const interval of intervals) for (const period of PERIODS) {
    const shown = periodFor(interval, period, DAY);
    assert.equal(intervalFor(shown, interval, { day: DAY }), interval, `${interval} ${period}`);
    assert.equal(periodFor(interval, shown, DAY), shown, `${interval} ${period}`);
  }
});

test("since the start of the year is as long as the year is old", () => {
  assert.equal(periodFor("m1", "ytd", "2027-01-05"), "ytd");
  assert.equal(periodFor("m15", "ytd", "2027-01-29"), "ytd");
  assert.equal(periodFor("m15", "ytd", "2027-03-01"), "1w");
  assert.equal(periodFor("W", "ytd", "2027-01-29"), "1y");
  assert.equal(intervalFor("ytd", "D", { day: "2027-01-05" }), "m30");
});

test("a security that hardly trades has no candles under fifteen minutes", () => {
  assert.deepEqual([LOW, MEDIUM, HIGH, null, undefined].map(leastMinutes), [15, 0, 0, 0, 0]);
  assert.deepEqual(["m1", "m10", "m15", "H", "D"].map((key) => offeredInterval(key, 15)), ["m15", "m15", "m15", "H", "D"]);
  assert.equal(intervalFor("1d", "D", { day: DAY, least: 15 }), "m15");
});

test("a period that brought another interval says so, one that did not says nothing", () => {
  const said = (from, to, period, lang = "ru") => adjustedHint({ from, to, period }, lang);
  assert.equal(said("D", "m5", "1d"), "Интервал сменился на 5 минут: за день дневных свечей слишком мало");
  assert.equal(said("D", "m30", "1w"), "Интервал сменился на 30 минут: за неделю дневных свечей слишком мало");
  assert.equal(said("m5", "m30", "1m"), "Интервал сменился на 30 минут: за месяц таких свечей слишком много");
  assert.equal(said("m5", "D", "1y"), "Для этого периода включён дневной интервал");
  assert.equal(said("D", "D", "1y"), null);
  for (const lang of ["uz", "en"]) assert.doesNotMatch(said("D", "m5", "1d", lang), /[а-я]/i);
  assert.equal(zoomLimit("m1", "ru"), "На интервале «1 мин» — до 1 недели. Дальше — «1 час» или «День»");
  assert.equal(zoomLimit("H", "ru"), "На интервале «1 час» — до 3 месяцев. Дальше — «День»");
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
const tradedIn = (view) => view.source.filter((b) => !b.quiet);
const open = (interval, more = {}) => intradayView({ bars, interval, period: null, asOf: "2026-12-23", ...more });

test("an interval opens on its own number of trading days, whatever is stored before them", () => {
  for (const [interval, count] of [["m1", 1], ["m3", 1], ["m5", 2], ["m10", 3], ["m15", 5], ["m30", 10]]) {
    const view = open(interval);
    assert.deepEqual(daysIn(view), days.slice(-count), interval);
    assert.deepEqual(tradedIn(view), bars, "the rest is a drag away");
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
  assert.deepEqual(tradedIn(open("m1", { bars: month })), month);
  // Today's minutes are not in yet: the last session that has them ends the chart.
  const late = [...session("2026-12-22", 5), ...hours(["2026-12-23"])];
  assert.deepEqual(tradedIn(open("m1", { bars: late })), late.slice(0, 5));
  assert.deepEqual(tradedIn(open("m5", { bars: late })), late);
  assert.equal(open("m5", { bars: hours(days.slice(-3)), period: "1d" }).source.length, 0);
  // No minutes at all: the hours as they are, never a day's price as a minute candle.
  assert.equal(daysIn(open("m1", { bars: hours(days.slice(-20)) })).length, 10);
  assert.equal(open("m1", { bars: [] }).source.length, 0);
});

const clock = (minute) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const bar = (day, minute, close, extra = {}) => ({ date: `${day}T${clock(minute)}`, open: close, high: close, low: close, close, volume: 5, turnover: 5 * close, ...extra });

// URTS, 23.12.2026, 14:49 to 15:06: ten of the eighteen minutes had no trade and were left out.
test("a minute nobody traded in is a flat candle at the last price", () => {
  const traded = [[889, 13250], [900, 13270], [901, 13285], [902, 13299], [903, 13299.1], [904, 13300], [906, 13350], [962, 13376]]
    .map(([m, close]) => bar("2026-12-23", m, close));
  const filled = withQuietBars(traded, 1);
  assert.equal(filled.length, 960 - 889 + 1);               // every minute to 16:00, and the auction at 16:02
  assert.equal(filled.at(-1).date, "2026-12-23T16:02");
  assert.deepEqual(filled.filter((b) => !b.quiet), traded); // what traded is untouched
  const quiet = filled.find((b) => b.date.endsWith("T15:05"));
  assert.deepEqual([quiet.open, quiet.high, quiet.low, quiet.close, quiet.volume, quiet.quiet], [13300, 13300, 13300, 13300, 0, true]);
  const total = (list) => list.reduce((sum, b) => sum + b.volume, 0);
  assert.equal(total(filled), total(traded));
  assert.deepEqual(filled.map((b) => b.date), filled.map((b) => b.date).sort());
});

test("a session is filled from 10:00 only when the price before it is known", () => {
  const day = [bar("2026-12-23", 667, 50)];
  assert.equal(withQuietBars(day, 1)[0].date, "2026-12-23T11:07");
  const known = withQuietBars(day, 1, [{ date: "2026-12-21", close: 40 }, { date: "2026-12-22", close: 45 }, { date: "2026-12-23", close: 50 }]);
  assert.equal(known[0].date, "2026-12-23T10:00");
  assert.equal(known[0].close, 45);
  assert.equal(known.length, 360);
  // The day before among the bars; a day between them whose bars are missing counts too.
  const two = [bar("2026-12-21", 700, 40), ...day];
  assert.equal(withQuietBars(two, 5).find((b) => b.date === "2026-12-23T10:00").close, 40);
  assert.equal(withQuietBars(two, 5, [{ date: "2026-12-22", close: 45 }]).find((b) => b.date === "2026-12-23T10:00").close, 45);
  // A day the share did not trade is not invented.
  assert.deepEqual([...new Set(withQuietBars(two, 5).map((b) => b.date.slice(0, 10)))], ["2026-12-21", "2026-12-23"]);
});

// UZNF, 24.12.2026: M5 waited for the server with every minute it is made of on screen.
test("minutes on screen roll up into the bars the server would send", () => {
  const read = (points) => points.map(({ value, trades, hourly, ...point }) => ({ ...point, turnover: value, trades: trades ?? null, hourly: hourly === true }));
  const minutes = [...minuteTrades("2026-12-23", [...every(7, 600, 940), 947, 962, 962], 643), ...minuteTrades("2026-12-24", [600, 601, 601, 604, 605, 619], 642)];
  const hours = minuteTrades("2026-12-22", [610, 640, 700], 640);
  for (const size of [1, 3, 5, 10, 15, 30]) {
    assert.deepEqual(rollUp(read(withHours(minutes, hours, 1)), size), read(withHours(minutes, hours, size)), `M${size}`);
  }
  assert.equal(rolled(minutes, 5).filter((b) => b.date > "2026-12-24").length, 3);   // 10:00, 10:05, 10:15: none for a quiet one
});

test("a rolled up bar keeps the first open, the extremes and the last close, and counts trades only when all are known", () => {
  const minutes = [bar("2026-12-23", 604, 10, { open: 9, high: 12, trades: 2 }), bar("2026-12-23", 605, 11, { trades: 1 }),
    bar("2026-12-23", 607, 8, { low: 6, trades: 4 }), bar("2026-12-23", 610, 7, { trades: 3 }), bar("2026-12-23", 611, 7, { trades: null })];
  const before = structuredClone(minutes);
  assert.deepEqual(rollUp(minutes, 5), [
    { ...minutes[0], date: "2026-12-23T10:00" },
    { ...minutes[1], open: 11, high: 11, low: 6, close: 8, volume: 10, turnover: 95, trades: 5 },
    { ...minutes[3], volume: 10, turnover: 70, trades: null }]);
  assert.deepEqual(minutes, before);
});

test("each candle is drawn from the close before it and keeps its own prices", () => {
  const bars = [bar("2026-12-23", 600, 10), bar("2026-12-23", 601, 12), { ...bar("2026-12-23", 602, 11), open: 13, high: 14 }];
  const drawn = joinedCandles(bars);
  assert.deepEqual(drawn.map((b) => [b.open, b.high, b.low, b.close]), [[10, 10, 10, 10], [10, 12, 10, 12], [12, 14, 11, 11]]);
  assert.equal(bars[2].open, 13);
});

test("the view is made of filled sessions, and the hours standing in for a day are left as they are", () => {
  const traded = [bar("2026-12-22", 700, 1), bar("2026-12-23", 600, 2), bar("2026-12-23", 700, 3)];
  const stood = [600, 720].map((m) => bar("2026-12-21", m, 1, { hourly: true }));
  const at = (iso, interval = "m1") => intradayView({ bars: [...stood, ...traded], interval, period: null, asOf: "2026-12-23", now: new Date(iso) });
  const evening = at("2026-12-23T13:00:00Z");
  assert.equal(evening.to - evening.from + 1, 360);
  assert.deepEqual(evening.source.filter((b) => b.hourly), stood);
  assert.equal(evening.source.filter((b) => b.date.startsWith("2026-12-22")).length, 360);
  // Still trading: nothing is claimed after the latest trade there is.
  const during = at("2026-12-23T07:20:00Z");
  assert.equal(during.source[during.to].date, "2026-12-23T11:40");
  assert.equal(during.to - during.from + 1, 101);
});

// UZNF, 24.12.2026 at 10:20: M1 opened on the twenty minutes of the morning, with seven full sessions loaded.
const MORNING = new Date("2026-12-24T05:20:00Z");
const run = (day, from, to) => Array.from({ length: to - from }, (_, i) => bar(day, from + i, 6.43));
const full = (day) => run(day, 600, 960);
const uznf = (count, before = workdays("2026-12-23", 7).flatMap(full)) => [...before, ...run("2026-12-24", 600, 600 + count)];
const morning = (interval, minutes, more = {}) => intradayView({ bars: rollUp(minutes.map((b) => ({ ...b })), Number(interval.slice(1))),
  interval, period: null, asOf: "2026-12-24", now: MORNING, ...more });
const edges = (view) => [view.source[view.from].date, view.source[view.to].date];

test("a morning too short to read opens with the traded day before it, 1Д stays one day", () => {
  assert.deepEqual(edges(morning("m1", uznf(20))), ["2026-12-23T10:00", "2026-12-24T10:19"]);
  assert.deepEqual(edges(morning("m3", uznf(20))), ["2026-12-23T10:00", "2026-12-24T10:18"]);
  for (const interval of ["m1", "m3", "m5"]) assert.deepEqual(daysIn(morning(interval, uznf(20), { period: "1d" })), ["2026-12-24"], interval);
  assert.deepEqual(daysIn(morning("m5", uznf(20))), ["2026-12-23", "2026-12-24"]);
  assert.deepEqual(daysIn(morning("m10", uznf(20))), ["2026-12-22", "2026-12-23", "2026-12-24"]);
  // A week is still a week, and a date the reader was looking at is not widened.
  assert.equal(daysIn(morning("m1", uznf(20), { period: "1w" })).length, 5);
  assert.deepEqual(daysIn(morning("m1", uznf(20), { anchor: "2026-12-24T10:10" })), ["2026-12-24"]);
});

test("sixty candles are enough to open on, fifty-nine are not", () => {
  assert.deepEqual(daysIn(morning("m1", uznf(59))), ["2026-12-23", "2026-12-24"]);
  assert.deepEqual(daysIn(morning("m1", uznf(60))), ["2026-12-24"]);
  // One early trade is one candle; the day before it is the last one traded on, not yesterday.
  const rare = [...full("2026-11-30"), ...full("2026-12-02"), bar("2026-12-24", 605, 6.44)];
  assert.deepEqual(daysIn(morning("m1", rare)), ["2026-12-02", "2026-12-24"]);
});

test("only days with minutes of their own are added to a short morning", () => {
  const hours = [600, 660, 720].map((m) => bar("2026-12-23", m, 6.43, { hourly: true }));
  assert.deepEqual(daysIn(morning("m1", uznf(20, [...full("2026-12-22"), ...hours]))), ["2026-12-24"]);
  assert.deepEqual(daysIn(morning("m1", uznf(20, []))), ["2026-12-24"]);
});

test("the day a view opened on is kept while the session grows, and chosen again on a new one", () => {
  const opened = { first: "2026-12-23", last: "2026-12-24" };
  assert.deepEqual(daysIn(morning("m1", uznf(75), { opened })), ["2026-12-23", "2026-12-24"]);
  assert.deepEqual(daysIn(morning("m1", uznf(75))), ["2026-12-24"]);
  // Left open since yesterday evening, or on a day that is not loaded: decided afresh.
  assert.deepEqual(daysIn(morning("m1", uznf(75), { opened: { first: "2026-12-22", last: "2026-12-23" } })), ["2026-12-24"]);
  assert.deepEqual(daysIn(morning("m1", uznf(75), { opened: { first: "2026-11-02", last: "2026-12-24" } })), ["2026-12-24"]);
  assert.deepEqual(daysIn(morning("m1", uznf(75), { opened, period: "1d" })), ["2026-12-24"]);
});

test("the line above the chart says that nobody traded instead of repeating a price", () => {
  const quiet = { ...bar("2026-12-23", 610, 13200), volume: 0, turnover: 0, quiet: true };
  for (const [lang, says] of [["ru", "Сделок не было"], ["uz", "Bitim bo‘lmagan"], ["en", "No trades"]]) {
    const parts = candleParts({ ticker: "URTS", interval: "m1", bar: quiet, previous: 13200, lang });
    assert.deepEqual(parts.map((p) => p.key), ["time", "close", "quiet"]);
    assert.equal(parts.at(-1).text, says);
  }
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
  // The day before may have to be shown beside a short morning (it can be weeks back).
  for (const interval of ["m1", "m3"]) {
    assert.deepEqual(loadNeed({ interval, period: null, asOf: "2026-12-23" }), { sessions: 2, from: null });
    assert.deepEqual(loadNeed({ interval, period: "1d", asOf: "2026-12-23" }), { sessions: 1, from: null });
  }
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
  for (const lang of ["ru", "uz", "en"]) assert.doesNotMatch(minuteNote("2026-12-23", lang, minutes, null), /\.\./);
  assert.match(all, /часовыми свечами; минуты за прошлые сессии ещё загружаются/);
  assert.doesNotMatch(all, /дневными|не рисуются/);
  assert.match(all, /свеча плоская — по последней цене, а её цвет — по последнему изменению цены/);
  assert.doesNotMatch(minuteNote("2026-12-23", "ru", minutes, null), /часовыми/);
  for (const lang of ["uz", "en"]) assert.notEqual(minuteNote("2026-12-23", lang, [...hours, ...minutes], market), all);
});

test("the shortest candles go from the share that seldom trades, not from the busy one", () => {
  const days = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
  const settings = { liquidity: { window_days: 60, levels: { turnover: [1e8, 1e7], share: [90, 60], trades: [20, 5] } } };
  const least = (turnover, trades) => leastMinutes(levelAt({ market_days: days, candles: days.map((day) => [day, 1, 1, 1, 1, 1, turnover, trades]) }, null, settings).level);
  assert.equal(least(5e8, 60), 0);
  assert.equal(least(7e5, 1), 15);
});
