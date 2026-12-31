// The candles a backtest runs on: the chosen interval over the whole history,
// and where the chosen period begins in it.
import { aggregateCompanyPricePoints } from "../../charts/aggregatePricePoints.js";
import { intervalMinutes, withQuietBars } from "../chartIntervals.js";
import { periodCutoff } from "../periods.js";

const WITHIN_DAY = ["1d", "1w", "1m"];

/** The periods each interval can be tested over (§5а); the rest are greyed out. */
export const ALLOWED = {
  m1: ["1d", "1w"],
  m3: WITHIN_DAY, m5: WITHIN_DAY, m10: WITHIN_DAY, m15: WITHIN_DAY, m30: WITHIN_DAY, H: WITHIN_DAY,
  D: ["1d", "1w", "1m", "3m", "6m", "ytd", "1y", "3y", "5y", "max"],
  W: ["6m", "ytd", "1y", "3y", "5y", "max"],
  M: ["1y", "3y", "5y", "max"],
};

export const DEFAULT_PERIOD = { m1: "1d", m3: "1w", m5: "1w", m10: "1w", m15: "1m", m30: "1m", H: "1m", D: "1y", W: "3y", M: "max" };

/** The period to show at an interval: the one asked for, or the interval's own. */
export const periodFor = (interval, period) => (ALLOWED[interval]?.includes(period) ? period : DEFAULT_PERIOD[interval]);

const SESSION_MINUTES = 360;
const DAYS_PER_YEAR = 250;

export function barsPerYear(interval) {
  const minutes = intervalMinutes(interval);
  if (minutes) return (DAYS_PER_YEAR * SESSION_MINUTES) / minutes;
  return { D: DAYS_PER_YEAR, W: 52, M: 12 }[interval];
}

/** Exchange time read as UTC, the way the site's charts draw it. */
export const secondsOf = (date) => Date.parse(date.length > 10 ? `${date}Z` : `${date}T00:00:00Z`) / 1000;
export const isoOf = (time) => new Date(time * 1000).toISOString().slice(0, 10);

/** When a bar began: a week's or a month's `time` is the last day traded in it. */
export const startOf = (bar) => bar.start ?? bar.time;

/** The day a security's periods end on: the market's last one, or its own last trade once trading stopped. */
export const lastDayOf = (history) => (history.halted && history.last_trade) || history.as_of || history.market_days?.at(-1) || null;

export const pointsOf = (history) => (history.candles || []).map(([date, open, high, low, close, volume, turnover, trades]) => (
  { date, open, high, low, close, volume, turnover, trades }));

function dailyBars(history, interval) {
  return aggregateCompanyPricePoints(pointsOf(history), interval).map(({ date, start, open, high, low, close, volume, turnover, trades }) => ({
    time: secondsOf(date), ...(start ? { start: secondsOf(start) } : null), open, high, low, close, volume, turnover, trades }));
}

function minuteBars(history, intraday, interval) {
  const minutes = intervalMinutes(interval);
  const traded = (intraday?.points || []).filter((point) => minutes === 60 || !point.hourly)
    .map(({ value, volume, trades = null, ...point }) => ({ ...point, volume: volume || 0, turnover: value || 0, trades }));
  return withQuietBars(traded, minutes, pointsOf(history), intraday?.openDay || null)
    .map(({ date, open, high, low, close, volume, turnover, trades = null, quiet }) => ({ time: secondsOf(date),
      open: open ?? close, high: high ?? close, low: low ?? close, close, volume, turnover, trades, ...(quiet ? { quiet } : null) }));
}

function periodOffset(full, period, until) {
  if (period === "max") return 0;
  const cutoff = period === "1d" ? null : periodCutoff(period, until);
  const inside = cutoff ? (bar) => isoOf(bar.time) > cutoff : (bar) => isoOf(bar.time) === isoOf(full.at(-1).time);
  const first = full.findIndex(inside);
  return first < 0 ? full.length : first;
}

/** A test on the reader's own dates needs at least this many trading days. */
export const LEAST_DAYS = 5;
export const isIsoDay = (text) => /^\d{4}-\d\d-\d\d$/.test(text || "") && !Number.isNaN(Date.parse(text)) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;

/** How many days with trades there are from `from` to `to` at the interval of `set`. */
export function daysWithin(history, { interval, all }, { from, to }) {
  const days = intervalMinutes(interval) ? [...new Set(all.filter((bar) => !bar.quiet).map((bar) => isoOf(bar.time)))] : (history.candles || []).map(([date]) => date);
  return days.filter((day) => day >= from && day <= to).length;
}

/**
 * `full` is every candle there is, `bars` those of the period, `offset` where they
 * begin. `intraday` is the answer of /api/intraday with all its pages joined
 * (`openDay`: a session still on). `until` ends the period on a common day when
 * several securities are compared. `range` ({ from, to }) are the reader's own dates in place
 * of the period: whole candles within them, from the next one traded to the one before. Nothing
 * after them is in `full`; `all` keeps it for the chart.
 */
export function barsFor(history, intraday, interval, period, { until = null, range = null } = {}) {
  const last = until || lastDayOf(history), own = range && (!last || range.to < last) ? range.to : null, end = own || last;
  const all = intervalMinutes(interval) ? minuteBars(history, intraday, interval) : dailyBars(history, interval);
  const full = own || until ? all.filter((bar) => isoOf(bar.time) <= end) : all;
  const begin = range ? full.findIndex((bar) => isoOf(startOf(bar)) >= range.from) : full.length ? periodOffset(full, period, end) : 0;
  const offset = begin < 0 ? full.length : begin;
  return { interval, period, range, until: end, all, full, offset, bars: full.slice(offset) };
}
