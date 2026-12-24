// What the reader chose on a price chart: the interval, the period and the look,
// kept for every security apart and shared by «Обзор», «История цен» and the
// extended chart. A period never changes the interval.
import { intervalMinutes, linkedInterval, parseInterval, periodAllowed } from "./chartIntervals.js";

const TYPES = new Set(["line", "area", "baseline", "candle", "bars", "columns", "kagi", "point_figure", "heikin_ashi", "renko"]);
const FIRST_PERIOD = "1y";
const keyOf = (ticker) => `uz_chart_view:${String(ticker || "").toUpperCase()}`;
const sideOf = (interval) => (intervalMinutes(interval) ? "intraday" : "daily");
const typeOr = (value, fallback = null) => (TYPES.has(value) ? value : fallback);
const fitting = (interval, period, day) => (periodAllowed(interval, period, day) ? period : null);

function browserStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

/** The saved choice, or null. Anything the charts do not offer is dropped. */
export function readSavedView(ticker, storage = browserStorage(), day) {
  try {
    const saved = JSON.parse(storage.getItem(keyOf(ticker)));
    const interval = parseInterval(saved?.interval);
    if (!interval) return null;
    return { interval, period: fitting(interval, saved.period, day),
      types: { intraday: typeOr(saved.types?.intraday), daily: typeOr(saved.types?.daily) } };
  } catch {
    return null;
  }
}

export function saveView(ticker, { interval, period, types }, storage = browserStorage()) {
  try { storage.setItem(keyOf(ticker), JSON.stringify({ interval, period, types })); } catch { /* storage blocked or full */ }
}

/**
 * `period` is the button lit, `opened` the one the view was opened with (null: the
 * interval's own view), and `lastPeriod` what the figures beside the chart cover.
 * A new `token` opens the view again; `anchor` is the date it opens around.
 */
export function openView(ticker, link = null, storage = browserStorage(), day) {
  const saved = readSavedView(ticker, storage, day);
  const named = link && (link.range || link.interval || link.type || (link.from && link.to));
  const interval = named ? parseInterval(link.interval) || linkedInterval(link.range) : saved?.interval || "D";
  const period = named ? fitting(interval, link.range || FIRST_PERIOD, day) : saved ? saved.period : FIRST_PERIOD;
  const types = { intraday: null, daily: null, ...saved?.types, ...(named && link.types) };
  if (named && typeOr(link.type)) types[sideOf(interval)] = link.type;
  return { interval, period, opened: period, lastPeriod: period || FIRST_PERIOD, token: 0, anchor: null, types };
}

const opening = (view, change) => ({ ...view, anchor: null, ...change, token: view.token + 1 });

/** `anchor` is the date in the middle of the view, or null with the last candle in sight. */
export function pickInterval(view, interval, anchor, day) {
  if (interval === view.interval || !parseInterval(interval)) return view;
  const period = anchor ? null : fitting(interval, view.period, day);
  return opening(view, { interval, period, opened: period, anchor: anchor || null });
}

/** `interval` is the one on screen: a comparison is daily whatever was picked. */
export function pickPeriod(view, period, day, interval = view.interval) {
  if (!periodAllowed(interval, period, day)) return view;
  if (view.period === period) return restoreView(view);
  return opening(view, { period, opened: period, lastPeriod: period });
}

/** Both at once, for a period pressed while the chart shows dates typed by hand. */
export const showPeriod = (view, interval, period) => opening(view, { interval, period, opened: period, lastPeriod: period });

// Built from moves of the price alone: no day to hang anything on.
const WITHOUT_CALENDAR = new Set(["kagi", "point_figure", "renko"]);

/**
 * Daily candles, for what is read off them alone (chart patterns). From within the
 * day a year of them: a shorter period seldom holds a finished figure. Weeks and
 * months go to days as the D button does. A look that can carry a date is kept.
 */
export function openDaily(view, anchor = null, day) {
  const within = Boolean(intervalMinutes(view.interval));
  const next = within ? showPeriod(view, "D", FIRST_PERIOD) : pickInterval(view, "D", anchor, day);
  const type = next.types.daily;
  return WITHOUT_CALENDAR.has(type) || (within && !type) ? pickType(next, "candle", "D") : next;
}

/** The interval's own view. */
export const restoreView = (view) => opening(view, { period: null, opened: null });

/** The view as it was opened. */
export const reopenView = (view) => ({ ...opening(view, { period: view.opened }), anchor: view.anchor });

export const clearPeriod = (view) => (view.period ? { ...view, period: null } : view);

export const pickType = (view, type, interval) => ({ ...view, types: { ...view.types, [sideOf(interval)]: type } });

/** Candles within the day; days, weeks and months keep the look of the page they are on. */
export const shownType = (view, interval, daily) => view.types[sideOf(interval)] || (intervalMinutes(interval) ? "candle" : daily);
