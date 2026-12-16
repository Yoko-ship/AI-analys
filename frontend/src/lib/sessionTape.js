import { prepareMarketRows } from "./marketData.js";

const LONGEST = 12;
// Fewer would repeat the same names side by side as the tape loops.
const SHORTEST = 5;

/** The latest session's busiest shares with the move the board states for each. */
export function sessionTape({ marketRows, marketTradeStats }) {
  const traded = prepareMarketRows(marketRows, marketTradeStats)
    .filter((row) => row.ticker && row.type !== "bond" && row.tradedToday && Number.isFinite(row.changePercent));
  if (traded.length < SHORTEST) return [];
  return traded
    .sort((a, b) => (b.stockVolume || 0) - (a.stockVolume || 0) || a.ticker.localeCompare(b.ticker, "en"))
    .slice(0, LONGEST)
    .map((row) => ({ ticker: row.ticker, change: row.changePercent, tone: row.tone }));
}
