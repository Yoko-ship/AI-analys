// The end of a simulation: what SMA 20/50 would have made of the same days.
import { barsFor, isoOf } from "../../../lib/backtest/bars.js";
import { runBacktest } from "../../../lib/backtest/engine.js";
import { statistics } from "../../../lib/backtest/stats.js";
import { templateById } from "../../../lib/backtest/templates.js";

/** Its figures (stats.js), with the reader's account and dividends; null when the history has not those days. */
export function strategyEnd({ history, dates, sim, settings }) {
  const all = barsFor(history, null, "D", "max", { until: dates.at(-1) });
  const offset = all.full.findIndex((bar) => isoOf(bar.time) >= dates[sim.start]);
  if (offset < 0) return null;
  const set = { ...all, offset, bars: all.full.slice(offset) };
  const result = runBacktest({ set, strategy: templateById("sma").strategy, account: { ...sim.account, sizePct: 100, dividends: true }, history, settings });
  return statistics(result, { capital: sim.account.capital, interval: "D" });
}
