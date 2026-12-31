// The rows of «Сравнение» as its table sorts and draws them.
import { sortRows } from "../model/sorting.js";

/** Told apart on both themes; taken round again when there are more rows. */
export const LINES = ["#7c6cf0", "#e0962a", "#2aa876", "#e5605a", "#3f8fe8", "#d64f9a", "#2aa8a8", "#a3a02a", "#a070e0", "#c97a4a", "#5b7f9e", "#6fae3a"];

// A factor without a losing trade is endless, and first.
const endless = (value) => (value === Infinity ? Number.MAX_VALUE : value);

/** `count` is how many trades a row made; an industry's own count, of its shares with a result, is `shares`. */
export function tableRow(row, index, nameOf) {
  const { stats, measures } = row;
  return {
    ...row, title: nameOf(row), color: LINES[index % LINES.length],
    name: nameOf(row), net: stats?.netPct, hold: row.buyHoldPct, diff: row.difference, drawdown: stats?.maxDrawdownPct, cagr: stats?.cagr, count: stats?.trades, shares: row.count,
    won: stats?.trades ? stats.winRate : null, profitFactor: endless(stats?.profitFactor), sharpe: stats?.sharpe,
    turnover: measures?.turnover, rsi: measures?.rsi, trend: measures?.trendPct,
  };
}

/** Sorted by a column; what has no result stays under everything that has one. */
export function ordered(rows, key, direction) {
  return [...sortRows(rows.filter((row) => row.stats), key, direction), ...sortRows(rows.filter((row) => !row.stats), "name", 1)];
}

/** The highest result; none while no row has bought anything. */
export const bestOf = (rows) => (!rows.some((row) => row.count) ? null : rows.reduce((best, row) => (row.stats && (!best || row.net > best.net) ? row : best), null));
