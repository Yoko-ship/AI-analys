// How high the volume scale goes. A single block deal is hundreds of usual days: drawn to its
// size it leaves the others a pixel. So the scale ends a little over the usual busy days, the
// few above it are cut and marked (charts/cutColumns.js), and every other column is to scale.
const BUSY = 0.95, OVER = 1.25;
/** Fewer candles than this have no usual day: the highest is the top. */
const LEAST = 20;

/** The top of the scale for these volumes; null when nothing was traded. At most one in twenty is above it. */
export function volumeCeiling(volumes) {
  const traded = Float64Array.from(volumes.filter((value) => value > 0)).sort(), most = traded.at(-1);
  if (!traded.length) return null;
  return traded.length < LEAST ? most : Math.min(most, OVER * traded[Math.ceil(BUSY * traded.length) - 1]);
}

/** That top as a function of the candles in view, a logical range of the chart. It is asked for on every frame. */
export function volumeTop(volumes) {
  let known = "", top = null;
  return (range) => {
    if (!range) return null;
    // A candle is in view when its middle is.
    const from = Math.max(0, Math.ceil(range.from - 0.5)), to = Math.floor(range.to + 0.5), key = `${from}|${to}`;
    if (key !== known) { known = key; top = volumeCeiling(to < from ? [] : volumes.slice(from, to + 1)); }
    return top;
  };
}
