// Zooming and panning as arithmetic on the canvas's logical range, where bar i
// covers i − ½ … i + ½ and a range { from, to } is to − from + 1 bars wide.

/** Candles' worth of air after the last one, at the least. */
export const RIGHT_GAP = 4;
// Over years four candles are a few pixels, and a label on the last one would be cut.
const AIR_PX = 36, AIR_MOST = 0.06;
const airShare = (plot) => (plot > 0 ? Math.min(AIR_PX / plot, AIR_MOST) : 0);
/** The air after `candles` of them on a plot `plot` pixels wide, and within a range of `bars` with its air. */
export const gapAfter = (candles, plot) => Math.max(RIGHT_GAP, candles * airShare(plot) / (1 - airShare(plot)));
export const gapWithin = (bars, plot) => Math.max(RIGHT_GAP, bars * airShare(plot));
export const MIN_BARS = 10;

export const isAtEnd = (range, last) => range.to >= last - 0.5;

// The first and last whole bars in a range: a bar is in view when its centre is.
const leftBar = (range) => Math.max(0, Math.ceil(range.from - 0.5));
const rightBar = (range, last) => Math.min(last, Math.floor(range.to + 0.5));

/**
 * `range` made `factor` times wider around bar `anchor` (a fraction is a place
 * within it), or around the right edge while the last candle is in sight.
 * `floor(right)` is the first bar that may be in view with `right` the last one.
 * `plot`: the width in pixels, for the air after the last candle.
 * `limited`: that floor, not the reader, decided where it stopped.
 */
export function zoomRange(range, { last, anchor, factor, floor = null, plot = 0 }) {
  const width = range.to - range.from + 1;
  const end = isAtEnd(range, last);
  const air = (range.to - last) / gapWithin(width, plot);      // 1 where the reader left it alone
  const at = (f) => {
    // Air after the last candle does not count towards the ten.
    const least = Math.min(width, MIN_BARS + (end ? Math.max(0, air) * RIGHT_GAP : 0));
    const wide = Math.max(least, width * f);
    if (end) {
      const to = last + air * gapWithin(wide, plot), from = to - wide + 1;
      return from > 0 ? { from, to } : { from: 0, to: last + air * gapAfter(last + 1, plot) };
    }
    const share = (anchor - range.from + 0.5) / width;
    const from = anchor + 0.5 - share * wide;
    const left = Math.max(0, from);
    return { from: left, to: Math.min(last + gapAfter(last - left + 1, plot), left + wide - 1) };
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
export function panRange(range, bars, last, plot = 0) {
  const right = Math.max(range.to, last + gapWithin(range.to - range.from + 1, plot));
  const by = Math.max(-range.from, Math.min(right - range.to, bars));
  return { from: range.from + by, to: range.to + by };
}

/** `range` on a plot of another width: the same candles, with the air this width asks for. */
export function refit(range, last, before, plot) {
  if (range.to <= last) return range;
  const candles = last - range.from + 1;
  return { from: range.from, to: last + (range.to - last) * gapAfter(candles, plot) / gapAfter(candles, before) };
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
