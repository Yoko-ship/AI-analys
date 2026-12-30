// How much of a result was luck (§6г): the strategy's own returns, cut into blocks
// of 20 candles and put together again in a thousand other orders.

const QUANTILES = { p5: 0.05, p25: 0.25, p50: 0.5, p75: 0.75, p95: 0.95 };
const BINS = 24;
const LUCKY = 85;
const UNLUCKY = 15;

/** A repeatable stream of numbers from 0 to 1. */
function random(seed) {
  let x = (9973 * seed) >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}

const quantile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
const shareOf = (values, holds) => (values.reduce((count, value) => count + (holds(value) ? 1 : 0), 0) / values.length) * 100;

function histogram(sorted) {
  const from = quantile(sorted, 0.01);
  const to = quantile(sorted, 0.99);
  const width = (to - from) / BINS || 1;
  const bins = Array(BINS).fill(0);
  for (const value of sorted) bins[Math.min(BINS - 1, Math.max(0, Math.floor((value - from) / width)))] += 1;
  return { from, to, bins };
}

function corridor(paths, runs, length) {
  const bands = Object.fromEntries(Object.keys(QUANTILES).map((name) => [name, new Float64Array(length)]));
  const column = new Float64Array(runs);
  for (let i = 0; i < length; i += 1) {
    for (let run = 0; run < runs; run += 1) column[run] = paths[run * length + i];
    column.sort();
    for (const [name, share] of Object.entries(QUANTILES)) bands[name][i] = quantile(column, share);
  }
  return bands;
}

/**
 * `equity`: the capital at each candle. Results are in percent: { final, drawdown:
 * { median, worst5 }, lossPct, real, rankPct (histories it beat), verdict: "lucky" |
 * "unlucky" | "typical", bands: { p5 … p95 } in money, histogram, runs }; null
 * when there is nothing to shuffle.
 */
export function monteCarlo(equity, { seed = 1, runs = 1000, block = 20, keepPath = false } = {}) {
  const length = equity.length;
  if (length < 2) return null;
  const returns = equity.slice(1).map((value, i) => value / equity[i] - 1);
  const size = Math.min(block, returns.length);
  const next = random(seed);
  const paths = new Float64Array(runs * length);
  const finals = new Float64Array(runs);
  const falls = new Float64Array(runs);
  for (let run = 0; run < runs; run += 1) {
    let value = equity[0];
    let peak = value;
    let fall = 0;
    paths[run * length] = value;
    for (let step = 1; step < length;) {
      const start = Math.floor(next() * (returns.length - size + 1));
      for (let i = 0; i < size && step < length; i += 1, step += 1) {
        value *= 1 + returns[start + i];
        paths[run * length + step] = value;
        peak = Math.max(peak, value);
        fall = Math.min(fall, value / peak - 1);
      }
    }
    finals[run] = (value / equity[0] - 1) * 100;
    falls[run] = fall * 100;
  }
  finals.sort();
  falls.sort();
  const real = (equity.at(-1) / equity[0] - 1) * 100;
  const rankPct = shareOf(finals, (value) => value <= real);
  return {
    runs, real, rankPct, verdict: rankPct > LUCKY ? "lucky" : rankPct < UNLUCKY ? "unlucky" : "typical",
    final: { median: quantile(finals, 0.5), worst5: quantile(finals, 0.05) },
    drawdown: { median: quantile(falls, 0.5), worst5: quantile(falls, 0.05) },
    lossPct: shareOf(finals, (value) => value < 0),
    bands: corridor(paths, runs, length), histogram: histogram(finals),
    ...(keepPath ? { path: [...paths.subarray(0, length)] } : null),
  };
}
