// What the pill under the header tells (acceptance document, Б.1): a price alert that has
// fired, or a favourite whose session move is larger than five percent.
import { marketRowDay } from "./valuation.js";

export const BIG_MOVE = 5;
const upper = ticker => String(ticker || "").trim().toUpperCase();

/**
 * News for the pill, alerts first, then the largest moves. `told` holds the keys already
 * shown: a share speaks once a session for its move, and an alert once for each firing.
 * Only the board's own latest session counts: an old move is not news.
 */
export function islandNews({ notifications = [], favorites = [], rows = [], session = null, told = new Set() }) {
  const byTicker = new Map(rows.map(row => [upper(row.ticker), row]));
  const alerts = notifications.filter(item => item.kind === "price_threshold" && !item.read).map(item => ({
    key: `price:${item.id}`, kind: "price", ticker: upper(item.ticker), price: item.price, threshold: item.threshold,
    percent: byTicker.get(upper(item.ticker))?.latestTradeChange?.percent ?? null, id: item.id,
  }));
  const moves = favorites.map(item => byTicker.get(upper(item.ticker))).filter(row => {
    const move = row?.latestTradeChange;
    return move && session && move.day === session && marketRowDay(row) === session && Math.abs(move.percent) > BIG_MOVE;
  }).map(row => ({
    key: `move:${upper(row.ticker)}:${session}`, kind: "move", ticker: upper(row.ticker), price: row.last_price ?? null, row,
    percent: row.latestTradeChange.percent,
  })).sort((a, b) => Math.abs(b.percent) - Math.abs(a.percent));
  return [...alerts, ...moves].filter(item => !told.has(item.key));
}

/** The keys to remember: the newest `limit`, so the list cannot grow for ever. */
export const remember = (told, key, limit = 200) => [...told].filter(item => item !== key).concat(key).slice(-limit);
