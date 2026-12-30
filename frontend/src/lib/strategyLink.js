// The way from a price chart to the strategy test and back (docs/chart-backtest/contract.md).
import { localizedPath, locationLanguage } from "./languagePath.js";

export const RETURN_KEY = "uz_chart_return";
const STATE_KEY = "uz_chart_state";

export function strategyAddress({ ticker, interval, period }) {
  const query = new URLSearchParams({ t: String(ticker).toUpperCase(), iv: interval, per: period, from: "chart" });
  return `/backtest?${query}`;
}

const pathOf = (address) => String(address || "").split("?")[0];

/**
 * Remembers where the reader is and what of the chart its address does not say
 * (`state`), and opens the strategy test in the same language.
 */
export function openStrategy(chart, state = {}, { win = globalThis.window } = {}) {
  const { pathname, search } = win.location;
  try {
    win.sessionStorage.setItem(RETURN_KEY, `${pathname}${search}`);
    win.sessionStorage.setItem(STATE_KEY, JSON.stringify({ at: pathname, ...state }));
  } catch { /* storage blocked: the way back is the browser's own */ }
  win.history.pushState({ view: "backtest" }, "", localizedPath(strategyAddress(chart), locationLanguage()));
  win.dispatchEvent(new win.PopStateEvent("popstate"));
}

/** What was put aside for this very page; null on any other visit. */
export function keptChartState({ win = globalThis.window } = {}) {
  try {
    const kept = JSON.parse(win.sessionStorage.getItem(STATE_KEY));
    return kept && pathOf(kept.at) === win.location.pathname ? kept : null;
  } catch {
    return null;
  }
}

/** It serves one return: later visits open the chart as any other. */
export function dropChartState({ win = globalThis.window } = {}) {
  try { win.sessionStorage.removeItem(STATE_KEY); } catch { /* storage blocked */ }
}
