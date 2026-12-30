// The arithmetic of the indicators. Each function returns as many values as it was
// given, null where there are not enough before it. Checked against an independent
// calculation in tests/backtest-reference.test.js.

export function sma(values, length) {
  const out = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= length) sum -= values[i - length];
    if (i >= length - 1) out[i] = sum / length;
  }
  return out;
}

/** Starts from the average of its first `length` values, as TradingView's does. */
export function ema(values, length) {
  const out = Array(values.length).fill(null);
  const first = values.findIndex((value) => value != null);
  if (first < 0) return out;
  const start = first + length - 1;
  const weight = 2 / (length + 1);
  for (let i = start; i < values.length; i += 1) {
    out[i] = i === start ? values.slice(first, start + 1).reduce((sum, value) => sum + value, 0) / length
      : values[i] * weight + out[i - 1] * (1 - weight);
  }
  return out;
}

/** Wilder's. */
export function rsi(closes, length) {
  const out = Array(closes.length).fill(null);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < closes.length; i += 1) {
    const change = closes[i] - closes[i - 1];
    const up = Math.max(change, 0);
    const down = Math.max(-change, 0);
    const settled = i > length;
    gain = settled ? (gain * (length - 1) + up) / length : gain + up / length;
    loss = settled ? (loss * (length - 1) + down) / length : loss + down / length;
    if (i >= length) out[i] = loss ? 100 - 100 / (1 + gain / loss) : 100;
  }
  return out;
}

/** The middle line plus `width` standard deviations of the population. */
export function band(closes, length, width) {
  return sma(closes, length).map((middle, i) => {
    if (middle == null) return null;
    let squares = 0;
    for (let j = i - length + 1; j <= i; j += 1) squares += (closes[j] - middle) ** 2;
    return middle + width * Math.sqrt(squares / length);
  });
}

/** The highest (`sign` 1) or lowest (-1) of `length` values ending with this one. */
export function extreme(values, length, sign) {
  const out = Array(values.length).fill(null);
  const queue = [];
  let head = 0;
  for (let i = 0; i < values.length; i += 1) {
    while (queue.length > head && sign * values[queue.at(-1)] <= sign * values[i]) queue.pop();
    queue.push(i);
    if (queue[head] <= i - length) head += 1;
    if (i >= length - 1) out[i] = values[queue[head]];
  }
  return out;
}

/** The same without the value itself: what stood before today. */
export const before = (values) => [null, ...values.slice(0, -1)];

export function stochastic(bars, length) {
  const top = extreme(bars.map((bar) => bar.high), length, 1);
  const bottom = extreme(bars.map((bar) => bar.low), length, -1);
  return bars.map((bar, i) => {
    if (top[i] == null) return null;
    return top[i] === bottom[i] ? 50 : ((bar.close - bottom[i]) / (top[i] - bottom[i])) * 100;
  });
}
