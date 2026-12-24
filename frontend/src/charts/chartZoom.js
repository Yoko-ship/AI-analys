// Zooming and panning as arithmetic on the canvas's logical range, where bar i
// covers i − ½ … i + ½ and a range { from, to } is to − from + 1 bars wide.

/** Candles' worth of air after the last one. */
export const RIGHT_GAP = 4;
export const MIN_BARS = 10;

export const isAtEnd = (range, last) => range.to >= last - 0.5;

// The first and last whole bars in a range: a bar is in view when its centre is.
const leftBar = (range) => Math.max(0, Math.ceil(range.from - 0.5));
const rightBar = (range, last) => Math.min(last, Math.floor(range.to + 0.5));

/**
 * `range` made `factor` times wider around bar `anchor` (a fraction is a place
 * within it), or around the right edge while the last candle is in sight.
 * `floor(right)` is the first bar that may be in view with `right` the last one.
 * `limited`: that floor, not the reader, decided where it stopped.
 */
export function zoomRange(range, { last, anchor, factor, floor = null }) {
  const width = range.to - range.from + 1;
  const end = isAtEnd(range, last);
  const at = (f) => {
    // Air after the last candle does not count towards the ten.
    const least = Math.min(width, MIN_BARS + Math.max(0, range.to - last));
    const wide = Math.max(least, width * f);
    if (end) return { from: Math.max(0, range.to - wide + 1), to: range.to };
    const share = (anchor - range.from + 0.5) / width;
    const from = anchor + 0.5 - share * wide;
    return from < 0 ? { from: 0, to: Math.min(last + RIGHT_GAP, wide - 1) }
      : { from, to: Math.min(last + RIGHT_GAP, from + wide - 1) };
  };
  const whole = at(factor);
  const fits = (r) => leftBar(r) >= floor(rightBar(r, last));
  if (factor <= 1 || !floor || fits(whole)) return { ...whole, limited: false };
  let low = 1, high = factor;
  for (let i = 0; i < 20; i += 1) {
    const middle = (low + high) / 2;
    if (fits(at(middle))) low = middle; else high = middle;
  }
  return { ...(low > 1 ? at(low) : { from: range.from, to: range.to }), limited: true };
}

/** `range` moved by `bars` (older is negative), no further than the data goes. */
export function panRange(range, bars, last) {
  const right = Math.max(range.to, last + RIGHT_GAP);
  const by = Math.max(-range.from, Math.min(right - range.to, bars));
  return { from: range.from + by, to: range.to + by };
}

/** How much wider one wheel event makes the view. A trackpad pinch arrives as a
 * wheel with Ctrl and a few pixels at a time, a mouse as a hundred at once. */
export function wheelFactor({ deltaY, deltaMode, ctrlKey }) {
  const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1);
  const step = Math.max(-120, Math.min(120, pixels));
  return Math.exp(step * (ctrlKey && Math.abs(step) < 40 ? 0.01 : 0.002));
}

// A page counts as being scrolled this long after a wheel event of its own, and
// a hand resting on the mouse moves it no further than this.
const SCROLL_REST_MS = 250;
const TREMBLE_PX = 4;

/** `paged`, moved along with a hand that drifts while the page's scroll ends. */
export const restingPlace = (paged, at) => (paged && at.time - paged.time < SCROLL_REST_MS ? { ...at, time: paged.time } : paged);

/**
 * Whether a pointer move hands the plain wheel to a chart in the middle of a
 * page: a mouse really moved over the plot does, a chart that a page scroll
 * brought under the mouse does not. `at` { x, y, time } is this move, `seen` the
 * pointer's place before it, `paged` { x, y, time } the last wheel event the
 * page kept (restingPlace); `pan` is off while a line is drawn, `refused` is on after Esc.
 */
export function takesWheel({ type, pan, inPlot, refused, at, seen, paged }) {
  if (type !== "mouse" || !pan || !inPlot || refused) return false;
  // After a scroll the browser reports a move of its own, to the same place.
  if (!seen || (seen.x === at.x && seen.y === at.y)) return false;
  return !paged || (at.time - paged.time >= SCROLL_REST_MS && Math.hypot(at.x - paged.x, at.y - paged.y) > TREMBLE_PX);
}
