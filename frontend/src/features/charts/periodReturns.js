// The strip of period returns under the advanced chart: 1 день … 5 лет.
//
// Every period is measured by the one rule the board and «за период» use
// (lib/periods.js): its BASE is the last close at or before the period's cutoff,
// and it ends on the market's latest session. A security that did not trade in
// the period simply did not move: its last close is the base, 0 %. A series that
// BEGINS inside the period has no base and the period gets no figure — a stock
// listed two years ago has no 3- or 5-year return, and inventing one from its
// first trade would be a different question under the same label.

import { isoDay, periodCutoff } from "../../lib/periods.js";

export const RETURN_PERIODS = [
  { key: "1d", label: ["1 день", "1 kun", "1 day"] },
  { key: "1w", label: ["1 неделя", "1 hafta", "1 week"] },
  { key: "1m", label: ["1 месяц", "1 oy", "1 month"] },
  { key: "3m", label: ["3 месяца", "3 oy", "3 months"] },
  { key: "6m", label: ["6 месяцев", "6 oy", "6 months"] },
  { key: "1y", label: ["1 год", "1 yil", "1 year"] },
  { key: "3y", label: ["3 года", "3 yil", "3 years"] },
  { key: "5y", label: ["5 лет", "5 yil", "5 years"] },
];

/**
 * @param {Array<{date:string, close:number}>} daily  daily closes, oldest first
 * @param {string|null} anchor  the market's latest session; the series' last day when absent
 * @returns {Record<string, number|null>} percent change per period key
 */
export function periodReturns(daily, anchor = null) {
  const series = (daily || [])
    .map((p) => ({ day: isoDay(p?.date), close: Number(p?.close) }))
    .filter((p) => p.day && Number.isFinite(p.close) && p.close > 0)
    .sort((a, b) => a.day.localeCompare(b.day));
  const out = {};
  const end = isoDay(anchor) || series.at(-1)?.day || null;
  const closeAtOrBefore = (day) => {
    let found = null;
    for (const p of series) {
      if (p.day > day) break;
      found = p.close;
    }
    return found;
  };
  const last = end ? closeAtOrBefore(end) : null;
  for (const { key } of RETURN_PERIODS) {
    const cutoff = end ? periodCutoff(key, end) : null;
    const base = cutoff ? closeAtOrBefore(cutoff) : null;
    out[key] = base != null && last != null ? (last / base - 1) * 100 : null;
  }
  return out;
}
