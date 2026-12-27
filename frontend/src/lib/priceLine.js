// Small price lines: the cards of the home page and the card beside the board.
import { inPeriod, isoDay, periodCutoff } from "./periods.js";
import { roundedDisplayValue } from "./format.js";

/**
 * The SVG path of a series of closes in a width × height box, `pad` away from its
 * edges so that the stroke is never cut. A price that did not move is a flat line
 * through the middle. Fewer than two closes make no line.
 */
export function linePath(closes, width, height, pad = 3) {
  const values = (closes || []).map(Number).filter(value => Number.isFinite(value) && value > 0);
  if (values.length < 2) return "";
  const low = Math.min(...values), high = Math.max(...values);
  const round = number => roundedDisplayValue(number, 2);
  return values.map((value, i) => {
    const x = i / (values.length - 1) * width;
    const y = high === low ? height / 2 : pad + (high - value) / (high - low) * (height - pad * 2);
    return `${i ? "L" : "M"}${round(x)} ${round(y)}`;
  }).join("");
}

/** /api/quotes/series rows [day, close, turnover] as points, oldest first. */
export function seriesPoints(rows) {
  return (rows || []).map(([day, close]) => ({ date: isoDay(day), close: Number(close) }))
    .filter(point => point.date && Number.isFinite(point.close) && point.close > 0);
}

/**
 * A period as the board measures it: every session after the cutoff, opened by the
 * last close before it, which the change is counted from (lib/periods.js).
 */
export function periodPoints(points, period, anchor) {
  const cutoff = periodCutoff(period, anchor);
  const window = inPeriod(points, cutoff, anchor);
  const base = (points || []).filter(point => cutoff && point.date <= cutoff).at(-1);
  return base && window.length ? [base, ...window] : window;
}
