// Hand-made price histories for the backtest tests, in the shape of
// GET /api/backtest/history/{ticker} (docs/chart-backtest/contract.md).
export const SETTINGS = {
  liquidity: { window_days: 60, participation_pct: 10, buy_days: 14,
    levels: { turnover: [1e8, 1e7], share: [90, 60], trades: [20, 5] }, slippage_pct: { high: 0, medium: 1, low: 2.5 } },
  record_lag_days: 3, pay_lag_days: 60, settlement_days: 0, dividend_tax_pct: null,
  min_traded_of_60: 20, min_history_days: 60, jump_pct: 40,
};

const DAY = 864e5;

/** `count` weekdays from `start` on. */
export function weekdays(count, start = "2024-01-01") {
  const days = [];
  for (let at = Date.parse(`${start}T00:00:00Z`); days.length < count; at += DAY) {
    if (new Date(at).getUTCDay() % 6) days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

/** A row is a close, or [open, high, low, close, quantity, turnover, trades] cut short anywhere. */
export function historyOf(rows, { start = "2024-01-01", days = weekdays(rows.length, start), quantity = 1e6, trades = 50, ...rest } = {}) {
  const candles = rows.flatMap((row, i) => {
    if (row == null) return [];
    const [open, high = open, low = open, close = open, qty = quantity, turnover = qty * close, deals = trades] = [].concat(row);
    return [[days[i], open, high, low, close, qty, turnover, deals]];
  });
  return { ok: true, ticker: "TEST", name: "Test", sector: "banks", type: "ordinary", as_of: days.at(-1), stale: false,
    candles, market_days: days, adjustments: [], unverified_days: [], rejected: 0, halted: false,
    last_trade: candles.at(-1)?.[0] ?? null, dividends: [], reports: [], ...rest };
}

/** A repeatable random walk with highs and lows around it. */
export function walk(count, seed = 7, { price = 1000, drift = 0.0005, step = 0.02 } = {}) {
  let state = seed;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  let last = price;
  return Array.from({ length: count }, () => {
    const open = last * (1 + (random() - 0.5) * step * 0.4);
    const close = last * (1 + drift + (random() - 0.5) * step * 2);
    const high = Math.max(open, close) * (1 + random() * step * 0.5);
    const low = Math.min(open, close) * (1 - random() * step * 0.5);
    last = close;
    return [open, high, low, close].map((value) => Number(value.toFixed(2)));
  });
}

/** No costs, no liquidity limits: the bare rules of §4. */
export const PLAIN = { capital: 1e6, sizePct: 100, feePct: 0, minFee: null, slippagePct: 0,
  dividends: false, dividendTaxPct: null, liquidity: false, participationPct: 10 };

export const close = (actual, expected, by = 1e-6) => {
  if (!(Math.abs(actual - expected) <= by)) throw new Error(`${actual} is not within ${by} of ${expected}`);
};
