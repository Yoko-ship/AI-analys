// The shares of a portfolio as one bar (acceptance document, Б.9).
const COLOURS = ["#8b7cff", "#3cc2b2", "#f5c04a", "#e0806f", "#6aa5e8", "#c77bd6", "#8fbf5a"];
const REST = "#8a879b";

/**
 * Segments, the largest first; past seven the small ones are one «rest» segment, so that
 * each can still be seen. Null while any holding has no price: part of a whole is not
 * known until the whole is.
 */
export function distribution(items, complete) {
  const parts = (items || []).map(item => ({ ticker: item.ticker, percent: item.allocation_pct == null ? NaN : Number(item.allocation_pct) }));
  if (!complete || !parts.length || parts.some(({ percent }) => !Number.isFinite(percent) || percent < 0)) return null;
  if (Math.abs(parts.reduce((sum, { percent }) => sum + percent, 0) - 100) >= .1) return null;
  const sorted = parts.filter(({ percent }) => percent > 0).sort((a, b) => b.percent - a.percent);
  const shown = sorted.length > COLOURS.length + 1 ? sorted.slice(0, COLOURS.length) : sorted;
  const rest = sorted.slice(shown.length);
  const segments = shown.map((part, i) => ({ ...part, colour: COLOURS[i] || REST }));
  if (rest.length) segments.push({ ticker: null, count: rest.length, percent: rest.reduce((sum, { percent }) => sum + percent, 0), colour: REST });
  return segments;
}
