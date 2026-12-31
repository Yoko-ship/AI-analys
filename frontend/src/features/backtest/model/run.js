// From the settings and the data to the result, or to the reason there is none.
import { eligibility, missingHistory } from "../../../lib/backtest/eligibility.js";
import { runBacktest } from "../../../lib/backtest/engine.js";
import { levelAt } from "../../../lib/backtest/liquidity.js";
import { reportReaction, statistics, trust } from "../../../lib/backtest/stats.js";

const NONE = { result: null, stats: null, holdStats: null, trust: null, reaction: null, obstacle: null };

/** { result, stats, holdStats, trust, reaction, obstacle: null | { code, … } } for the period's candles. */
export function outcomeOf({ set, strategy, account, history, settings }) {
  if (!set) return { ...NONE, obstacle: { code: "loading" } };
  const why = eligibility({ history, set, settings });
  if (why) return { ...NONE, obstacle: { code: why.code } };
  try {
    const result = runBacktest({ set, strategy, account, history, settings });
    const figures = { capital: account.capital, interval: set.interval };
    return { result, stats: statistics(result, figures), holdStats: statistics(result.buyHold, figures), trust: trust(result, { set, history, levelNow: levelAt(history, null, settings).level }), reaction: reportReaction(history), obstacle: null };
  } catch (error) {
    console.error("backtest", error);
    return { ...NONE, obstacle: { code: "error" } };
  }
}

/** The rules whose indicators have too little history, by side. */
export const missingOf = (set, strategy) => (set && !strategy.hold ? { buy: missingHistory(set, strategy.buy), sell: missingHistory(set, strategy.sell) } : { buy: [], sell: [] });

/** What a first visit opens with: the most easily traded security of the list that still trades. */
export function firstSecurity(items) {
  const trading = items.filter((item) => !item.halted);
  return [3, 2, 1].map((level) => trading.find((item) => item.level === level)).find(Boolean) || trading[0] || items[0] || null;
}

/** Days with trades of the exchange's last `window` up to `until`, for the message of a security that hardly trades. */
export function tradedLately(history, window, until) {
  const days = history.market_days.filter((day) => day <= until).slice(-window);
  return { traded: days.length ? history.candles.filter(([date]) => date >= days[0] && date <= until).length : 0, of: days.length };
}
