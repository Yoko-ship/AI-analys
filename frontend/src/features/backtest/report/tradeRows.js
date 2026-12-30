const two = (value) => Number(value.toFixed(2));
const when = (time, minutes) => new Date(time * 1000).toISOString().slice(0, minutes ? 16 : 10).replace("T", " ");

/** The rows of the file: figures as numbers, for the reader's own spreadsheet. */
export const tradeRows = (trades, copy, minutes) => [copy.trades.file, ...trades.map((trade) => [
  trade.n, when(trade.entryTime, minutes), two(trade.entryPrice), when(trade.exitTime, minutes), two(trade.exitPrice), copy.trades.reasons[trade.reason], trade.quantity,
  two(trade.pnl), two(trade.pnlPct), Number((trade.seconds / 86400).toFixed(minutes ? 3 : 0)), two(trade.worst), two(trade.best)])];
