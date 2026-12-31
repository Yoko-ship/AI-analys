// How easily a security trades (§4а): over the last 60 trading days of the
// exchange before a date, so that a backtest never knows the days after it.
import { HIGH, LOW, MEDIUM } from "../liquidityLevels.js";
import { copy, countText, say } from "./copy.js";

export const LEVELS = { [LOW]: copy("Низкая", "Past", "Low"), [MEDIUM]: copy("Средняя", "O‘rta", "Medium"), [HIGH]: copy("Высокая", "Yuqori", "High") };
const FLOOR_NAMES = { [LOW]: "low", [MEDIUM]: "medium", [HIGH]: "high" };

export function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const grade = (value, [high, medium]) => (value >= high ? 3 : value >= medium ? 2 : 1);

/** The first index whose value is not below `target`; `read` gives an item's value. */
export function lowerBound(items, target, read = (item) => item) {
  let from = 0;
  let to = items.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (read(items[middle]) < target) from = middle + 1;
    else to = middle;
  }
  return from;
}

const dateOf = (candle) => candle[0];

function measure({ candles, market_days: marketDays }, date, { window_days: window, levels }) {
  const upTo = date ? lowerBound(marketDays, date) : marketDays.length;
  const days = marketDays.slice(Math.max(0, upTo - window), upTo);
  const traded = days.length ? candles.slice(lowerBound(candles, days[0], dateOf), date ? lowerBound(candles, date, dateOf) : candles.length) : [];
  const share = days.length ? traded.length / days.length : 0;
  // Days read from the archive carry no number of trades: unknown is not few.
  const counted = traded.map((candle) => candle[7]).filter((count) => count != null);
  const measured = { share: share * 100, turnover: median(traded.map((candle) => candle[6] || 0)) * share,
    trades: counted.length || !traded.length ? median(counted) * share : null };
  const graded = { share: grade(measured.share, levels.share), turnover: grade(measured.turnover, levels.turnover), trades: measured.trades === null ? null : grade(measured.trades, levels.trades) };
  return { ...measured, traded: traded.length, days: days.length, levels: graded, level: Math.min(...Object.values(graded).filter((level) => level !== null)) };
}

const kept = new WeakMap();                    // history -> settings and the dates already measured

/**
 * The liquidity known on the morning of `date`, or as of today without one:
 * { level: 1 low | 2 medium | 3 high, share (%), turnover, trades, levels, traded, days };
 * `trades` and its level are null when no day tells how many there were.
 */
export function levelAt(history, date, settings) {
  let known = kept.get(history);
  if (known?.settings !== settings) kept.set(history, known = { settings, dates: new Map() });
  if (!known.dates.has(date)) known.dates.set(date, measure(history, date, settings.liquidity));
  return known.dates.get(date);
}

/** The least slippage, %, a level of liquidity costs. */
export const slippageFloor = (level, settings) => settings.liquidity.slippage_pct[FLOOR_NAMES[level]];

/** Trading days needed to sell `amount` сум without taking more than the share allowed. */
export function daysToSell({ amount, turnover, participationPct }) {
  if (!(turnover > 0)) return Infinity;
  return Math.max(1, Math.ceil(amount / (turnover * participationPct / 100) - 1e-9));
}

const YEAR = 250;
const OVER_A_YEAR = copy("год с лишним", "bir yildan ko‘p", "over a year");
export const daysToSellText = (days, lang) => say(days > YEAR ? OVER_A_YEAR : countText(days), lang);
