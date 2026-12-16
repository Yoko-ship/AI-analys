// A row wider than its place on the page: where the cursor takes it, and what is in sight.

// Near each edge the row already stands at its end, so the last card does not jump under the cursor.
const STILL_EDGE = .14;

/** The scroll position that answers a cursor at `x`: left end, right end, or in between. */
export function stripTarget(x, { left, width, scroll }) {
  const margin = width * STILL_EDGE, hidden = Math.max(0, scroll - width);
  const share = Math.min(1, Math.max(0, (x - left - margin) / (width - margin * 2)));
  return share * hidden;
}

export function stripSight(at, width, scroll) {
  const hidden = scroll - width;
  if (hidden <= 1) return { earlier: false, later: false, start: 0, size: 1 };
  return { earlier: at > 1, later: at < hidden - 1, start: at / scroll, size: width / scroll };
}
