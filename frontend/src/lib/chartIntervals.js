// The candle intervals both price charts offer, and what a chart shows at one.
// Keys go into links: the minute ones are lower case, so M is still the month.
import { inPeriod } from "./periods.js";

const minute = (n, ru) => ({ key: `m${n}`, minutes: n, label: Array(3).fill(`M${n}`),
  name: [`${n} ${ru}`, `${n} daqiqa`, n === 1 ? "1 minute" : `${n} minutes`] });

export const CHART_INTERVALS = [
  minute(1, "минута"), minute(3, "минуты"), minute(5, "минут"), minute(10, "минут"), minute(15, "минут"), minute(30, "минут"),
  { key: "H", minutes: 60, label: ["1ч", "1s", "1h"], name: ["Час", "Soat", "Hour"] },
  { key: "D", minutes: null, label: ["D", "D", "D"], name: ["День", "Kun", "Day"] },
  { key: "W", minutes: null, label: ["W", "W", "W"], name: ["Неделя", "Hafta", "Week"] },
  { key: "M", minutes: null, label: ["M", "M", "M"], name: ["Месяц", "Oy", "Month"] },
];

const BY_KEY = new Map(CHART_INTERVALS.map((interval) => [interval.key, interval]));
const HOURLY_RANGES = new Set(["1d", "1w"]);

export const chartInterval = (key) => BY_KEY.get(key) || null;

/** The key a link carries, or null for anything the charts do not offer. */
export const parseInterval = (value) => (BY_KEY.has(value) ? value : null);

/** Minutes in one bar; null for a day, a week or a month. */
export const intervalMinutes = (key) => BY_KEY.get(key)?.minutes ?? null;

/** Whether a period can hold the interval. Dates the reader typed can lie
 * anywhere in the archive, and bars within a day exist for the last 60 only. */
export function intervalAllowed(key, range, custom = false) {
  const interval = BY_KEY.get(key);
  if (!interval) return false;
  if (custom) return !interval.minutes;
  if (interval.minutes) return true;
  return range === "1d" ? false : range === "1w" ? key === "D" : true;
}

export const defaultInterval = (range, custom = false) => (!custom && HOURLY_RANGES.has(range) ? "H" : "D");

/** What the company chart keeps when the period changes: an interval within the
 * day between 1Д and 1Н, and the new period's own one everywhere else. */
export const carriedInterval = (key, range) => (HOURLY_RANGES.has(range) && intervalMinutes(key) ? key : defaultInterval(range));

/** Days of bars to ask for: 1Н is five sessions, a longer period all that is stored. */
export const intradayDays = (range) => (HOURLY_RANGES.has(range) ? 8 : 60);

/** A period past 1М opens on this many of its latest bars; the rest are a drag away. */
const OPEN_BARS = 320;

const dayOf = (bar) => String(bar.date).slice(0, 10);

/** `bars` with the daily candle of every traded day they have nothing for. One
 * day is never drawn from both, so its volume is not counted twice.
 * "2026-08-17" < "2026-08-17T10:00" as strings, so one sort holds. */
function withDays(bars, daily) {
  const covered = new Set(bars.map(dayOf));
  return [...daily.filter((day) => (day.volume > 0 || day.turnover > 0) && !covered.has(dayOf(day))), ...bars]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/**
 * What a chart draws at an interval within the day. `source` is every bar on
 * the canvas, `period` those of the chosen period, `opened` the ones in view at
 * first, and `browse` whether there is anything to drag to. A bar marked
 * `hourly` stands in for a day that has no minutes, and one dated without a
 * time is the candle of a day that has neither: bars within the day are kept
 * for 60 days, and the periods are longer than that.
 */
export function intradayView({ bars, daily, range, minutes, cutoff }) {
  const whole = (list) => ({ source: list, period: list, opened: list, browse: false });
  if (range === "1d") {
    // The newest stored session, not the last 24 hours: on a Sunday 1Д is Friday.
    // One day of hours is not a minute chart, so the hours standing in are left out.
    const own = bars.filter((bar) => !bar.hourly);
    const last = dayOf(own.at(-1) || { date: "" });
    return whole(last ? own.filter((bar) => dayOf(bar) === last) : []);
  }
  const source = withDays(bars, daily);
  if (range === "1w") return whole(inPeriod(source, cutoff));
  const inside = inPeriod(source, cutoff);
  // Nobody traded in the period: the latest bars there are, not the whole archive.
  const period = inside.length ? inside : source.slice(-OPEN_BARS);
  return { source, period, opened: range === "1m" ? period : period.slice(-OPEN_BARS), browse: source.length > 0 };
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
  && Boolean(a.hourly) === Boolean(b.hourly);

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
