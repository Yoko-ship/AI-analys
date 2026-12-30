/**
 * Chart indicators for the price charts.
 *
 * Everything here is pure and counts TRADING CANDLES, as TradingView and the strategy
 * test do (specification of 25.12.2026, §5): a day or a minute nobody traded in is not
 * an observation. Averages the server publishes keep their calendar window; they are
 * another figure under another name.
 *
 * Every function returns an array the same length as its input, `null` where
 * the window is not yet full. Nothing is back-filled or extrapolated.
 */

/** Simple moving average over `n` values. */
export function sma(values, n) {
  const out = new Array(values.length).fill(null);
  if (!(n > 0)) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/**
 * Exponential moving average, seeded with the first full simple average.
 * Seeding on the SMA rather than on the first observation keeps the first
 * drawn value from being a single day dressed up as an average.
 */
export function ema(values, n) {
  const out = new Array(values.length).fill(null);
  if (!(n > 0) || values.length < n) return out;
  const k = 2 / (n + 1);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  let prev = sum / n;
  out[n - 1] = prev;
  for (let i = n; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Population standard deviation over a rolling window — the Bollinger convention. */
function rollingStd(values, n, means) {
  const out = new Array(values.length).fill(null);
  for (let i = n - 1; i < values.length; i++) {
    const m = means[i];
    if (m == null) continue;
    let acc = 0;
    for (let j = i - n + 1; j <= i; j++) acc += (values[j] - m) ** 2;
    out[i] = Math.sqrt(acc / n);
  }
  return out;
}

/** Bollinger bands: an `n`-day average with a ±k·σ envelope. */
export function bollinger(values, n = 20, k = 2) {
  const mid = sma(values, n);
  const sd = rollingStd(values, n, mid);
  return {
    mid,
    upper: mid.map((m, i) => (m == null || sd[i] == null ? null : m + k * sd[i])),
    lower: mid.map((m, i) => (m == null || sd[i] == null ? null : m - k * sd[i])),
  };
}

/**
 * Relative strength index, Wilder's smoothing.
 *
 * A price that has not moved has neither gains nor losses: 50, not weakness.
 */
export function rsi(values, n = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= n) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= n; i++) {
    const d = values[i] - values[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  gain /= n; loss /= n;
  // A window with no losses at all is not "infinitely strong" — it is 100 by
  // definition, and dividing by zero would put a hole in the line instead.
  // One with no moves at all is neither strong nor weak.
  out[n] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  for (let i = n + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (n - 1) + (d > 0 ? d : 0)) / n;
    loss = (loss * (n - 1) + (d < 0 ? -d : 0)) / n;
    out[i] = loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** MACD: the gap between two EMAs, its own average, and the difference. */
export function macd(values, fast = 12, slow = 26, signalN = 9) {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => (f[i] == null || s[i] == null ? null : f[i] - s[i]));
  // The signal is an EMA of the MACD line, which only exists from the slow
  // EMA onwards — feed it the defined tail and put the result back in place.
  const start = line.findIndex((v) => v != null);
  const signal = new Array(values.length).fill(null);
  if (start >= 0) {
    const tail = line.slice(start).map((v) => v ?? 0);
    ema(tail, signalN).forEach((v, i) => { signal[start + i] = v; });
  }
  return {
    line,
    signal,
    hist: line.map((v, i) => (v == null || signal[i] == null ? null : v - signal[i])),
  };
}

/** Stochastic oscillator: where the close sits inside its `n`-day range. */
export function stochastic(high, low, close, n = 14, d = 3) {
  const k = new Array(close.length).fill(null);
  for (let i = n - 1; i < close.length; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      if (high[j] > hi) hi = high[j];
      if (low[j] < lo) lo = low[j];
    }
    // A range of zero is a price that did not move all window. Calling that
    // 0 % (bottom of the range) or 100 % (top) would both be a claim; 50 is
    // the only reading the data supports.
    k[i] = hi === lo ? 50 : ((close[i] - lo) / (hi - lo)) * 100;
  }
  const start = k.findIndex((v) => v != null);
  const dLine = new Array(close.length).fill(null);
  if (start >= 0) {
    sma(k.slice(start).map((v) => v ?? 0), d).forEach((v, i) => { dLine[start + i] = v; });
  }
  return { k, d: dLine };
}

// What the extended chart offers, by the key its menu and links use.
const FORMULAS = {
  sma20: (s) => sma(s.close, 20),
  sma50: (s) => sma(s.close, 50),
  sma200: (s) => sma(s.close, 200),
  ema20: (s) => ema(s.close, 20),
  ema50: (s) => ema(s.close, 50),
  ema200: (s) => ema(s.close, 200),
  bb: (s) => bollinger(s.close, 20, 2),
  rsi: (s) => rsi(s.close, 14),
  macd: (s) => macd(s.close, 12, 26, 9),
  stoch: (s) => stochastic(s.high, s.low, s.close, 14, 3),
};

/** `each` over a result's line, or over every line of one that has several. */
const mapLines = (result, each) => (Array.isArray(result) ? each(result)
  : Object.fromEntries(Object.entries(result).map(([name, line]) => [name, each(line, name)])));

const calculated = (keys, calculate) => Object.fromEntries([...keys].filter((key) => Object.hasOwn(FORMULAS, key))
  .map((key) => [key, calculate(FORMULAS[key])]));

/**
 * Indicators over candles, one value for each. A candle nobody traded in (`quiet`)
 * repeats the value before it. Hours standing in for a day without minutes (`hourly`)
 * are candles of another length: every unbroken run of one kind is calculated by
 * itself, and starts with an empty window.
 */
export function barIndicators(keys, bars) {
  const runs = [];
  let kind = null;
  for (const bar of bars) {
    if (!runs.length || Boolean(bar.hourly) !== kind) {
      kind = Boolean(bar.hourly);
      runs.push({ close: [], high: [], low: [], at: [] });
    }
    const run = runs.at(-1);
    if (!bar.quiet) {
      const close = Number(bar.close);
      run.close.push(close);
      run.high.push(Number(bar.high) > 0 ? Number(bar.high) : close);
      run.low.push(Number(bar.low) > 0 ? Number(bar.low) : close);
    }
    run.at.push(run.close.length - 1);
  }
  if (!runs.length) runs.push({ close: [], high: [], low: [], at: [] });
  return calculated(keys, (formula) => {
    const parts = runs.map((run) => mapLines(formula(run), (line) => run.at.map((index) => line[index] ?? null)));
    return mapLines(parts[0], (_, name) => parts.flatMap((part) => (name ? part[name] : part)));
  });
}
