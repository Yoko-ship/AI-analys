// When a price chart turns logarithmic by itself (specification of 25.12.2026, §4).
import { plural } from "./plural.js";

/** On an ordinary scale the start of a move this large lies on the axis. */
export const LOG_RATIO = 5;

/** How many times the highest close of the period is its lowest, and which came first. */
export function priceSpread(bars) {
  let low = null, high = null;
  for (const bar of bars || []) {
    if (!(bar.close > 0)) continue;
    if (!low || bar.close < low.close) low = bar;
    if (!high || bar.close > high.close) high = bar;
  }
  return low ? { ratio: high.close / low.close, rose: low.date <= high.date } : { ratio: 1, rose: true };
}

/** The reader's own choice comes before the rule. */
export const usesLog = (choice, ratio) => (choice ? choice === "log" : ratio >= LOG_RATIO);

/** «12 раз» */
export function timesText(ratio, lang) {
  const times = Math.floor(ratio + 0.5);
  return lang === "en" ? `${times} times` : lang === "uz" ? `${times} barobar` : `${times} ${plural(times, "раз", "раза", "раз")}`;
}
