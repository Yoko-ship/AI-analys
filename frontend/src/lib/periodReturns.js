// The periods under a price chart and what the security did over each.
//
// Every period is measured by the one rule the board and «за период» use
// (lib/periods.js): its BASE is the last close at or before the period's cutoff, and
// it ends on the market's latest session. A security that did not trade in the period
// simply did not move: 0 %. A series that BEGINS inside the period has no base and
// the period gets no figure. Two periods end elsewhere, where the chart draws them:
// «1Д» is the last session somebody traded, and «Макс» starts at the first close.
import { isoDay, periodCutoff } from "./periods.js";

export const RETURN_PERIODS = [
  { key: "1d", label: ["1Д", "1K", "1D"], name: ["1 день", "1 kun", "1 day"] },
  { key: "1w", label: ["1Н", "1H", "1W"], name: ["1 неделя", "1 hafta", "1 week"] },
  { key: "1m", label: ["1М", "1O", "1M"], name: ["1 месяц", "1 oy", "1 month"] },
  { key: "3m", label: ["3М", "3O", "3M"], name: ["3 месяца", "3 oy", "3 months"] },
  { key: "6m", label: ["6М", "6O", "6M"], name: ["6 месяцев", "6 oy", "6 months"] },
  { key: "ytd", label: ["YTD", "YTD", "YTD"], name: ["С начала года", "Yil boshidan", "Year to date"] },
  { key: "1y", label: ["1Г", "1Y", "1Y"], name: ["1 год", "1 yil", "1 year"] },
  { key: "3y", label: ["3Г", "3Y", "3Y"], name: ["3 года", "3 yil", "3 years"] },
  { key: "5y", label: ["5Л", "5Y", "5Y"], name: ["5 лет", "5 yil", "5 years"] },
  { key: "max", label: ["Макс", "Maks", "Max"], name: ["Вся история", "Butun tarix", "Whole history"] },
];
export const PERIOD_KEYS = RETURN_PERIODS.map(({ key }) => key);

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
  const end = isoDay(anchor) || series.at(-1)?.day || null;
  const known = series.filter((p) => p.day <= end);
  const last = known.at(-1);
  const change = (base) => (base && last ? (last.close / base.close - 1) * 100 : null);
  return Object.fromEntries(PERIOD_KEYS.map((key) => {
    if (key === "max") return [key, known.length > 1 ? change(known[0]) : null];
    if (key === "1d") return [key, change(known.at(-2))];
    const cutoff = end && periodCutoff(key, end);
    return [key, change(known.findLast((p) => p.day <= cutoff))];
  }));
}
