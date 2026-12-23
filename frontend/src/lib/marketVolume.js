import { marketRowDay } from "./valuation.js";

export function avgSharePrice(row) {
  const vol = row?.stockVolume, qty = row?.stockQuantity;
  return Number.isFinite(vol) && Number.isFinite(qty) && qty > 0 ? vol / qty : null;
}

// While its session is still trading a row is a last print, which counts no deals.
// The deals counted so far stand beside it with their own turnover: the board's
// is read apart from them, and over an earlier count it would overstate the
// average.
function sessionDeals(row) {
  return row?.last_trade_only === true && row.session_deals?.trade_count > 0 ? row.session_deals : null;
}

// Over a period the server states the average deal itself (`avgTrade`), over the
// sessions that counted their deals. Dividing the whole period's сумы by those
// sessions' deals overstated it whenever the archive could not count some days —
// BNGPP over a month read 491 226 against 453 719, and 291 cells did likewise.
export function avgTradeValue(row) {
  if (Number.isFinite(row?.avgTrade)) return row.avgTrade;
  const vol = row?.stockVolume, count = row?.stockTradeCount;
  if (Number.isFinite(vol) && Number.isFinite(count) && count > 0) return vol / count;
  const deals = sessionDeals(row);
  return deals ? deals.turnover / deals.trade_count : null;
}

/** The largest deal of the session or period: сумы, shares and its part of the turnover. */
export function largestTrade(row) {
  const finite = (value) => Number.isFinite(value) ? value : null;
  if (Number.isFinite(row?.ts?.largest_value)) {
    return { value: row.ts.largest_value, qty: finite(row.ts.largest_qty), percent: finite(row.ts.largest_pct_value) };
  }
  const deals = sessionDeals(row);
  return deals ? { value: deals.largest_value, qty: finite(deals.largest_qty), percent: deals.largest_value / deals.turnover * 100 } : null;
}

/** The moment (HH:MM, Tashkent) the row's deals are counted up to; null once the day's statistics state them. */
export function dealsTime(row) {
  return Number.isFinite(row?.ts?.largest_value) ? null : String(sessionDeals(row)?.as_of || "").slice(11, 16) || null;
}

/** The same moment for the row's open, high and low; null when the quote or the day's statistics state them. */
export function rangeTime(row) {
  return row?.rangeSoFar ? String(sessionDeals(row)?.as_of || "").slice(11, 16) || null : null;
}

export function marketVolumeShare(row, stats) {
  if (stats?.boardDay && marketRowDay(row) !== stats.boardDay) return 0;
  return Number.isFinite(row?.stockVolume) && stats?.totalVolume > 0
    ? row.stockVolume / stats.totalVolume * 100 : null;
}

export function marketVolumeMetrics(row, stats) {
  const finite = (value) => Number.isFinite(value) ? value : null;
  return {
    volume: finite(row?.stockVolume),
    volQty: finite(row?.stockQuantity),
    avgShare: Number.isFinite(row?.avgPrice) ? row.avgPrice : avgSharePrice(row),
    avgTrade: avgTradeValue(row),
    bigTrade: largestTrade(row)?.value ?? null,
    volShare: marketVolumeShare(row, stats),
  };
}

// Columns that state how much traded IN A SESSION. A security that did not trade
// on the board's session keeps the figure of its own last one, which may be years old.
export const SESSION_ACTIVITY = new Set(["volume", "volQty", "avgTrade", "bigTrade", "volShare"]);

export function fromEarlierSession(row, boardDay) {
  const day = marketRowDay(row);
  return Boolean(boardDay && day && day !== boardDay);
}

// Turnovers of different days are not one ranking: whatever traded in the board's
// session comes first in either direction. Empty cells are left to the caller,
// which sinks them below everything.
export function compareSessionActivity(a, b, aValue, bValue, boardDay) {
  if (!Number.isFinite(aValue) || !Number.isFinite(bValue)) return 0;
  return Number(fromEarlierSession(a, boardDay)) - Number(fromEarlierSession(b, boardDay));
}
