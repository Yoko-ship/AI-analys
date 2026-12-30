import { priceDigits } from "../model/format.js";

const rounded = (value, digits) => Number(value.toFixed(digits)), two = (value) => rounded(value, 2), price = (value) => rounded(value, priceDigits(value));
// A minute is 0.0007 of a day.
const DAY_DIGITS = 5;
const when = (time, minutes) => new Date(time * 1000).toISOString().slice(0, minutes ? 16 : 10).replace("T", " ");

/** The rows of the file, no figure of it rounded more than on the page: numbers, for the reader's own spreadsheet. */
export const tradeRows = (trades, copy, minutes) => [copy.trades.file, ...trades.map((trade) => [
  trade.n, when(trade.entryTime, minutes), price(trade.entryPrice), when(trade.exitTime, minutes), price(trade.exitPrice), copy.trades.reasons[trade.reason], trade.quantity,
  two(trade.pnl), two(trade.pnlPct), rounded(trade.seconds / 86400, minutes ? DAY_DIGITS : 0), two(trade.worst), two(trade.best)])];
