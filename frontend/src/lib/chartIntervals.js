// The candle intervals both price charts offer, and what a chart shows at one.
// Keys go into links: the minute ones are lower case, so M is still the month.
import { aggregateCompanyPricePoints } from "../charts/aggregatePricePoints.js";
import { LOW } from "./liquidityLevels.js";
import { isoDay, periodCutoff } from "./periods.js";

const minute = (n, ru) => ({ key: `m${n}`, minutes: n, label: [`${n} мин`, `${n} daq`, `${n} min`],
  name: [`${n} ${ru}`, `${n} daqiqa`, n === 1 ? "1 minute" : `${n} minutes`] });

export const CHART_INTERVALS = [
  minute(1, "минута"), minute(3, "минуты"), minute(5, "минут"), minute(10, "минут"), minute(15, "минут"), minute(30, "минут"),
  { key: "H", minutes: 60, label: ["1 час", "1 soat", "1 hour"], name: ["1 час", "1 soat", "1 hour"] },
  { key: "D", minutes: null, label: ["День", "Kun", "Day"], name: ["День", "Kun", "Day"] },
  { key: "W", minutes: null, label: ["Неделя", "Hafta", "Week"], name: ["Неделя", "Hafta", "Week"] },
  { key: "M", minutes: null, label: ["Месяц", "Oy", "Month"], name: ["Месяц", "Oy", "Month"] },
];

const BY_KEY = new Map(CHART_INTERVALS.map((interval) => [interval.key, interval]));

export const chartInterval = (key) => BY_KEY.get(key) || null;

/** The key a link carries, or null for anything the charts do not offer. */
export const parseInterval = (value) => (BY_KEY.has(value) ? value : null);

/** Minutes in one bar; null for a day, a week or a month. */
export const intervalMinutes = (key) => BY_KEY.get(key)?.minutes ?? null;

/**
 * The one table of what an interval shows by itself, with no period chosen: it opens
 * on `sessions` days somebody traded on (more while they are too few candles,
 * LEAST_OPENED), or on the `opens` period; with neither, on everything there is. A
 * wheel cannot zoom out past `ceiling`. `page` is how many days of bars are asked
 * for at a time.
 */
const RULES = {
  m1: { sessions: 1, ceiling: "1w", page: 14 },
  m3: { sessions: 1, ceiling: "1m", page: 31 },
  m5: { sessions: 2, ceiling: "1m", page: 31 },
  m10: { sessions: 3, ceiling: "1m", page: 60 },
  m15: { sessions: 5, ceiling: "1m", page: 60 },
  m30: { sessions: 10, ceiling: "1m", page: 60 },
  H: { opens: "1m", ceiling: "3m", page: 60 },
  D: { opens: "1y" },
  W: {},
  M: {},
};

// A minute interval opens on no fewer candles than this, the least the
// specification calls readable: a morning begins with the traded day before it.
const LEAST_OPENED = 60;

const daysBetween = (from, to) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5;

const shifted = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

/** Since the start of the year is as long as the year is old: a day on its first, a week on its fifth. */
function lengthOf(period, day) {
  if (period !== "ytd") return period;
  const days = daysBetween(periodCutoff("ytd", day), day);
  return days <= 1 ? "1d" : days <= 7 ? "1w" : days <= 31 ? "1m" : days <= 92 ? "3m" : "1y";
}

// A security that hardly trades has nothing to show in shorter candles.
const LEAST_MINUTES = 15;
export const leastMinutes = (level) => (level === LOW ? LEAST_MINUTES : 0);

/** `interval`, or the shortest one offered where candles under `least` minutes are not. */
export const offeredInterval = (interval, least = 0) => {
  const minutes = intervalMinutes(interval);
  return minutes && minutes < least ? CHART_INTERVALS.find((one) => one.minutes >= least).key : interval;
};

/**
 * The interval and the period adjust to each other (specification of 25.12.2026, §3),
 * so that every pair is more than one candle and no more than can be read. `day` is
 * the market's latest session: YTD grows with the year.
 */
export function intervalFor(period, interval, { day = tashkentDay(new Date()), least = 0 } = {}) {
  const length = lengthOf(period, day), minutes = intervalMinutes(interval);
  const pick = () => {
    if (length === "1d") return minutes ? interval : "m5";
    if (length === "1w") return minutes ? interval : "m30";
    if (length === "1m") return minutes && minutes < 10 ? "m30" : minutes ? interval : "D";
    if (minutes) return "D";
    return length === "3m" ? "D" : interval;
  };
  return offeredInterval(pick(), least);
}

/** The period to show at an interval just picked: the one on screen while it can be read. */
export function periodFor(interval, period, day = tashkentDay(new Date())) {
  const length = lengthOf(period, day), minutes = intervalMinutes(interval);
  const short = length === "1d" || length === "1w";
  if (!minutes) return short || (interval !== "D" && (length === "1m" || length === "3m")) ? "1y" : period;
  if (minutes < 10) return short ? period : "1d";
  if (minutes < 60) return short || length === "1m" ? period : "1w";
  return length === "1w" || length === "1m" ? period : "1m";
}

/** The interval of a link made before links always named one. */
export const linkedInterval = (range) => (range === "1d" || range === "1w" ? "H" : "D");

/** The first day a wheel may reach with `day` on the right edge; null: no limit. */
export const zoomFloor = (key, day) => (RULES[key]?.ceiling ? periodCutoff(RULES[key].ceiling, day) : null);

export const barsPage = (key) => RULES[key].page;

const dayOf = (bar) => String(bar.date).slice(0, 10);

const firstAfter = (source, day) => source.findIndex((bar) => dayOf(bar) > day);

/** The bars in the `half` days to either side of the anchor; the nearest one if there are none. */
function aroundDay(source, anchor, half) {
  const from = firstAfter(source, shifted(anchor, -half - 1));
  const after = firstAfter(source, shifted(anchor, half));
  const to = after < 0 ? source.length - 1 : after - 1;
  if (from < 0) return { from: source.length - 1, to: source.length - 1 };
  return from > to ? { from, to: from } : { from, to };
}

const minuteOf = (bar) => Number(bar.date.slice(11, 13)) * 60 + Number(bar.date.slice(14, 16));
const standsIn = (day) => Boolean(day[0].hourly);
const pad = (n) => String(n).padStart(2, "0");
const barTime = (day, at) => `${day}T${pad(Math.floor(at / 60))}:${pad(at % 60)}`;

// Trading hours in Tashkent; the closing auction prints a few minutes after 16:00.
const OPENS = 600;
const CLOSES = 960;

/**
 * One-minute `bars` rolled up to `minutes`, the bars the server answers with at
 * that interval (get_interval_history): buckets on the clock, none for a quiet
 * one, `trades` only when every minute's are known. Hours standing in for a day
 * without minutes stay as they are.
 */
export function rollUp(bars, minutes) {
  const rolled = [];
  for (const bar of bars) {
    if (bar.hourly) { rolled.push(bar); continue; }
    const at = minuteOf(bar);
    const date = barTime(dayOf(bar), at - (at % minutes));
    const into = rolled.at(-1);
    if (into?.date !== date) { rolled.push({ ...bar, date }); continue; }
    into.high = Math.max(into.high ?? into.close, bar.high ?? bar.close);
    into.low = Math.min(into.low ?? into.close, bar.low ?? bar.close);
    into.close = bar.close;
    into.volume += bar.volume;
    into.turnover += bar.turnover;
    into.trades = into.trades && bar.trades ? into.trades + bar.trades : null;
  }
  return rolled;
}

/**
 * Minute or hourly `bars` with a flat candle at the last price for every slot of a session in
 * which nobody traded, marked `quiet`. Without them the axis closes up over the
 * pauses and candles hang apart. Only days the share traded are filled. A day
 * starts at 10:00 when the price before it is known (the day before among
 * `bars`, or in `daily`), else at its first trade. `openDay` is a session still
 * on: it ends at its latest trade, because newer ones may not have arrived. Hours
 * standing in for a day without minutes are left as they are.
 */
export function withQuietBars(bars, minutes, daily = [], openDay = null) {
  const days = new Map();
  for (const bar of bars) {
    const day = dayOf(bar);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(bar);
  }
  const filled = [];
  let last = null;                             // the bar the next slot follows
  let next = 0;
  for (const [day, traded] of days) {
    let close = last;
    for (; next < daily.length && dayOf(daily[next]) < day; next += 1) {
      if (!last || dayOf(daily[next]) > dayOf(last)) close = daily[next];
    }
    if (standsIn(traded)) { filled.push(...traded); last = traded.at(-1); continue; }
    const first = minuteOf(traded[0]);
    const end = day === openDay ? minuteOf(traded.at(-1)) : CLOSES;
    const slots = new Map(traded.map((bar) => [minuteOf(bar), bar]));
    for (let at = close ? OPENS : first; at < end; at += minutes) if (!slots.has(at)) slots.set(at, null);
    for (const [at, bar] of [...slots].sort((a, b) => a[0] - b[0])) {
      last = bar || { date: barTime(day, at), open: close.close, high: close.close,
        low: close.close, close: close.close, volume: 0, turnover: 0, change: null, quiet: true };
      close = last;
      filled.push(last);
    }
  }
  return filled;
}

/** The candles as drawn: each opens where the one before it closed, so the
 * price reads as one line. What traded stays on the bars themselves. */
export function joinedCandles(bars) {
  return bars.map((bar, i) => {
    if (!i) return bar;
    const open = bars[i - 1].close;
    return { ...bar, open, high: Math.max(bar.high ?? bar.close, open, bar.close), low: Math.min(bar.low ?? bar.close, open, bar.close) };
  });
}

/**
 * What a chart draws at an interval within the day: `source` is every bar loaded,
 * quiet ones added,
 * and `from`…`to` those in view at first. A bar marked `hourly` stands in for a
 * day that has no minutes. Such a day is never shown as the one day asked for:
 * 1Д, M1 and M3 are the latest session that has minutes of its own.
 * A period nobody traded in opens as the interval does by itself: on its own
 * number of sessions and, while those are under LEAST_OPENED candles, on whole
 * earlier ones that have minutes of their own. `opened` is the { first, last } day
 * this view opened on: until a later day trades it keeps its first one, so a
 * refresh that makes today long enough does not move the chart.
 */
export function intradayView({ bars: traded, daily = [], interval, period, asOf, anchor = null, opened = null, now = new Date() }) {
  const rule = RULES[interval];
  const bars = withQuietBars(traded, intervalMinutes(interval), daily, sessionIsOpen(now) ? tashkentDay(now) : null);
  const own = bars.filter((bar) => !bar.hourly);
  const oneDay = !anchor && (period === "1d" || (!period && rule.sessions === 1));
  if (period === "1d" && !own.length) return { source: [], from: 0, to: -1 };
  const lastOwn = own.length ? dayOf(own.at(-1)) : null;
  const source = oneDay && lastOwn && lastOwn < dayOf(bars.at(-1)) ? bars.filter((bar) => dayOf(bar) <= lastOwn) : bars;
  const to = source.length - 1;
  if (to < 0) return { source, from: 0, to };
  const last = dayOf(source[to]);
  if (anchor && rule.opens) return { source, ...aroundDay(source, dayOf({ date: anchor }), 15) };
  if (period && !anchor) {
    const day = isoDay(asOf);
    const from = firstAfter(source, period === "1d" ? shifted(last, -1) : periodCutoff(period, day > last ? day : last));
    if (from >= 0) return { source, from, to };
  }
  if (rule.opens) return { source, from: firstAfter(source, periodCutoff(rule.opens, last)), to };
  const days = [...new Set(source.map(dayOf))];
  // Hours alone are a few candles a day, whatever the interval is called.
  const count = Math.min(days.length, own.length ? rule.sessions : 10);
  const startOf = (index) => source.findIndex((bar) => dayOf(bar) === days[index]);
  let first = days.length - count;
  if (!anchor) {
    const held = opened?.last === last ? days.indexOf(opened.first) : -1;
    if (held >= 0) first = held;
    else while (first > 0 && source.length - startOf(first) < LEAST_OPENED && !source[startOf(first) - 1].hourly) first -= 1;
    return { source, from: startOf(first), to };
  }
  const viewed = days.findIndex((day) => day >= dayOf({ date: anchor }));
  first = Math.max(0, Math.min(first, (viewed < 0 ? days.length - 1 : viewed) - Math.floor(count / 2)));
  const after = firstAfter(source, days[first + count - 1]);
  return { source, from: startOf(first), to: after < 0 ? to : after - 1 };
}

/** The same for days, weeks and months, whose whole history is always loaded.
 * `empty`: the period that was chosen has no prices. */
export function dailyView({ daily, interval, period, asOf, anchor = null }) {
  const source = aggregateCompanyPricePoints(daily, interval);
  const to = source.length - 1;
  if (to < 0) return { source, from: 0, to, empty: true };
  const rule = RULES[interval];
  if (anchor && rule.opens) return { source, ...aroundDay(source, dayOf({ date: anchor }), 183), empty: false };
  const last = dayOf(source[to]);
  if (period === "1d") return { source, from: to, to, empty: false };
  const code = anchor ? null : period || rule.opens;
  if (!code || code === "max") return { source, from: 0, to, empty: false };
  const from = firstAfter(source, periodCutoff(code, (period && isoDay(asOf)) || last));
  return { source, from: Math.max(0, from), to, empty: from < 0 };
}

/** The bars a view within the day cannot open without: `sessions` traded days,
 * and every day after `from`. By itself no interval is sure of one session being
 * enough (LEAST_OPENED), so the day before it is asked for too. */
export function loadNeed({ interval, period, asOf, anchor = null }) {
  const rule = RULES[interval];
  if (anchor) return { sessions: 1, from: shifted(dayOf({ date: anchor }), -(rule.sessions ? rule.sessions * 2 + 7 : 16)) };
  const code = period || rule.opens;
  if (!code || code === "1d") return { sessions: period ? 1 : Math.max(2, rule.sessions), from: null };
  return { sessions: 1, from: periodCutoff(code, asOf || tashkentDay(new Date())) };
}

const tashkent = (date) => new Date(date.getTime() + 5 * 3_600_000);

export const tashkentDay = (date) => tashkent(date).toISOString().slice(0, 10);

/** Whether the exchange can be printing new trades: 10:00 to 16:30 in Tashkent
 * (the last ones settle after the 16:00 close), any day but Sunday. */
export function sessionIsOpen(date) {
  const local = tashkent(date);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  return local.getUTCDay() !== 0 && minutes >= 600 && minutes < 990;
}

const sameBar = (a, b) => a.date === b.date && a.open === b.open && a.high === b.high
  && a.low === b.low && a.close === b.close && a.volume === b.volume && a.turnover === b.turnover
  && a.trades === b.trades && Boolean(a.hourly) === Boolean(b.hourly);

/** `held` with the days a refresh read put in place of its own. The same array
 * comes back when nothing is new, so nothing is redrawn. */
export function withLatest(held, fresh) {
  if (!fresh.length) return held;
  const from = String(fresh[0].date).slice(0, 10);
  const kept = held.filter((bar) => String(bar.date) < from);
  const replaced = held.slice(kept.length);
  if (replaced.length === fresh.length && replaced.every((bar, i) => sameBar(bar, fresh[i]))) return held;
  return [...kept, ...fresh];
}
