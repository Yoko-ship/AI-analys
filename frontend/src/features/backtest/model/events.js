// Reports, dividends and splits on the price chart: where each stands and which share a badge.
import { splitRatio } from "../../../lib/chartEvents.js";
import { isoOf, startOf } from "../../../lib/backtest/bars.js";

/** The dated events of a history, each on the first candle of the period that is not before it. */
export function eventsOn(history, bars, { reports, dividends }) {
  if (!history || !bars.length) return [];
  const all = [
    ...(reports ? history.reports || [] : []).map((report) => ({ type: "report", date: report.date, report })),
    ...(dividends ? history.dividends || [] : []).map((dividend) => ({ type: "dividend", date: dividend.decision, dividend })),
    ...(history.adjustments || []).map((split) => ({ type: "split", date: split.ex_date, ratio: splitRatio(split.ratio) || String(split.ratio), kind: split.kind })),
  ].filter((event) => event.date);
  const first = isoOf(startOf(bars[0])), last = isoOf(bars.at(-1).time), days = bars.map((bar) => isoOf(bar.time));
  return all.filter((event) => event.date >= first).flatMap((event) => {
    const index = days.findIndex((day) => day >= event.date);
    // A report later than the last trade stands on it until there is another; a security
    // that has stopped trading will have none, and a later split has no price to explain yet.
    if (index < 0 && (event.type === "split" || history.halted || event.date < last)) return [];
    const bar = bars[index < 0 ? bars.length - 1 : index];
    return [{ ...event, key: `${event.type}:${event.date}`, time: bar.time }];
  });
}

export const MERGE_PX = 22;

/** The right edge of the library's logo in the corner of a chart's last pane (lwCanvas.css), and half a badge. */
const LOGO = 44, HALF = 12;
export const overLogo = (x) => x - HALF < LOGO;

/** Badges from [{ x, event }]: one nearer than 22 px to the badge before it joins that badge. */
export function mergeEvents(placed) {
  const badges = [];
  for (const { x, event } of [...placed].sort((a, b) => a.x - b.x)) {
    const before = badges.at(-1);
    if (before && x - before.x < MERGE_PX) before.events.push(event);
    else badges.push({ x, events: [event] });
  }
  return badges;
}
