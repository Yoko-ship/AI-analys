// Market rows have one preparation path, shared by every screen.
// Callers supply quote rows and the stored trade-statistics map; session
// alignment, negotiated deals, and close-to-close changes stay inside here.
import { normalizeMarketDay, previousClose, tradeStatsApply } from "./valuation.js";
import { safeNumber } from "./numbers.js";

function marketChange(stock) {
  // last_price is null when no trade happened today; Number(null)=0 so we
  // must guard on the raw value, not the coerced number.
  if (stock?.last_price == null) return { value: null, percent: null };
  const last = safeNumber(stock.last_price);
  const close = safeNumber(stock.close_price);
  if (last === null || close === null || close === 0) {
    return { value: null, percent: null };
  }
  const value = last - close;
  return {
    value,
    percent: (value / Math.abs(close)) * 100,
  };
}

export function marketTone(percent) {
  if (percent === null || percent === undefined || !Number.isFinite(Number(percent))) return "neutral";
  if (Number(percent) > 0.05) return "good";
  if (Number(percent) < -0.05) return "danger";
  return "neutral";
}

function enrichMarketStock(stock) {
  const change = marketChange(stock);
  return {
    ...stock,
    lastPrice: safeNumber(stock?.last_price),
    closePrice: safeNumber(stock?.close_price),
    openPrice: safeNumber(stock?.open) || null,
    highPrice: safeNumber(stock?.high) || null,
    lowPrice: safeNumber(stock?.low) || null,
    stockVolume: safeNumber(stock?.volume),
    stockQuantity: safeNumber(stock?.quantity),
    stockTradeCount: safeNumber(stock?.trade_count),
    marketCap: safeNumber(stock?.market_cap) || null,
    nominal: safeNumber(stock?.nominal) || null,
    sharesOutstanding: safeNumber(stock?.shares_outstanding) || null,
    changeValue: change.value,
    changePercent: change.percent,
    // Quote activity is checked against the market session after reconciliation.
    tradedToday: stock?.last_trade_only === true || (safeNumber(stock?.trade_count) || 0) > 0
      || (safeNumber(stock?.volume) || 0) > 0
      || (safeNumber(stock?.quantity) || 0) > 0,
    tone: marketTone(change.percent),
  };
}

// The newest session any stored day-statistic describes.
export function latestTradeStatsDay(tmap) {
  return Object.values(tmap || {}).reduce((m, t) => {
    const d = String(t?.trade_date || "");
    return /^\d{8}$/.test(d) && (!m || d > m) ? d : m;
  }, null);
}

function hasRegularTrades(stats) {
  return stats?.trade_count > 0 || stats?.total_qty > 0;
}

// Reconcile ONE enriched board row against the stored per-trade day statistics.
//
// Per-trade stats (UZSE) are the complete, correct daily totals — the plain
// /stocks snapshot can be stale. When present, override turnover/qty/trades with
// them and expose the average trade price. The change stays close-to-close (the
// exchange's official convention — UZSE's daily bulletin computes O'zgarish from
// the closing price, not the day's average; and a backfilled older day's average
// vs the current close would fabricate a bogus "today's move" for an untraded
// security).
//
// Module-level because the market board and the company page's key-stats rail
// must describe the SAME session for the same security. The company header used
// to derive its move as a bare `last_price - close_price`, which is the exact
// two-days-in-one-day defect `previousClose` exists to prevent — so a security
// the board showed flat could lead the company page at +20 %.
function applyTradeStats(r, tmap) {
  const t = (tmap || {})[r.isin] || (tmap || {})[(r.isin || "").toUpperCase()];
  if (!t) return r;
  const rowDay = normalizeMarketDay(r.last_trade_date);
  const tsDay = normalizeMarketDay(t.trade_date);
  // A NEGOTIATED deal is dated, not current, and it belongs to the row whatever
  // the session guard below decides: the deals on this market in August 2026 were
  // struck on 02.07, 10.07, 07.08 and 13.08, all older than their securities' last
  // auction session, so the guard would have hidden every one of them from the
  // NEGO board. Carried on its own key so it can never be mistaken for session
  // turnover — which is the whole point of keeping the two boards apart.
  if (Number.isFinite(t.block_value) && t.block_value > 0) {
    r = {
      ...r,
      nego: {
        value: t.block_value,
        qty: Number.isFinite(t.block_qty) ? t.block_qty : null,
        count: Number.isFinite(t.block_count) ? t.block_count : null,
        date: tsDay || null,
      },
    };
  }
  // The day stats and the feed row must describe the SAME session — a stored
  // day older than the row's own last trade is a snapshot the nightly push
  // never refreshed, and its turnover belongs to no quote on the page. Fall
  // back to the feed's own figures for the row's day; an em-dash where the
  // feed has none is honest, a number from another week is not.
  if (!tradeStatsApply(r.last_trade_date, t.trade_date)) return r;
  const out = { ...r, ts: t };
  // A day whose only executions were negotiated deals is NOT a session: the
  // bulletin says nothing traded, so its zeros must not replace the row's own
  // last real session, and its price must not become the row's close. The
  // deal stays reachable through `ts.block_value` for its own line on the card.
  if (!hasRegularTrades(t)) return out;
  if (Number.isFinite(t.total_value)) out.stockVolume = t.total_value;
  if (Number.isFinite(t.total_qty)) out.stockQuantity = t.total_qty;
  if (Number.isFinite(t.trade_count)) out.stockTradeCount = t.trade_count;
  // «Ср. цена акции» is defined as turnover ÷ volume, and its tooltip says so.
  // `avg_price` is the plain mean of the trade prices — a different number, and
  // on 12.10.2026 it stood in for VWAP on 50 rows (AGMKP 31 360,78 against
  // 30 849,20). It is never shown under that name.
  const vwap = Number.isFinite(t.vwap) ? t.vwap
    : Number.isFinite(t.total_value) && t.total_qty > 0 ? t.total_value / t.total_qty : null;
  if (vwap !== null) out.avgPrice = vwap;
  if (Number.isFinite(t.vwap)) out.vwap = t.vwap;
  // The feed lags for thin names — SANE still carried its 13.07 trade
  // while today's executions existed (and sometimes last_price is null
  // outright) — so the official move vanished from the board. When the
  // day stats are newer than this security’s feed row, the
  // session's own OHLC is authoritative: price/date/OHLC come from it and
  // the change is close-to-close (session close vs the feed's stale
  // close, which IS the previous close — matching the daily bulletin).
  const tsIsNewer = tsDay &&
    (r.lastPrice === null || !rowDay || rowDay < tsDay);
  if (tsIsNewer) {
    const px = Number.isFinite(t.close_price) ? t.close_price
      : Number.isFinite(t.vwap) ? t.vwap : t.avg_price;
    if (Number.isFinite(px)) {
      out.lastPrice = px;
      out.last_price = px;
      if (Number.isFinite(t.open_price)) out.openPrice = t.open_price;
      if (Number.isFinite(t.high_price)) out.highPrice = t.high_price;
      if (Number.isFinite(t.low_price)) out.lowPrice = t.low_price;
      if (/^\d{8}$/.test(String(t.trade_date))) {
        const d = String(t.trade_date);
        out.last_trade_date = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
      }
      // Against the newest close the exchange published BEFORE this session —
      // not against whatever `close_price` the row is carrying. Once the quote
      // pass falls two sessions behind, that field is the PREVIOUS session's
      // previous close, and the difference is two days' move wearing one day's
      // date: UQEQ's single unchanged 37 200 trade led the top-gainers panel at
      // +20 % because it was struck against 05.08's 31 000. See previousClose.
      const prev = previousClose({
        lastPrice: r.lastPrice, lastTradeDate: r.last_trade_date,
        closePrice: r.closePrice, closeDate: r.close_date,
      }, t.trade_date);
      if (prev) {
        // The row now states this session, so it must state this session's
        // previous close too — the "закр." line under the trade date reads it.
        out.closePrice = prev.price;
        out.close_price = prev.price;
        out.close_date = prev.date ?? null;
        out.changeValue = px - prev.price;
        out.changePercent = ((px - prev.price) / Math.abs(prev.price)) * 100;
      } else {
        // Nothing datable to measure from. An em-dash is the honest cell.
        out.changeValue = null;
        out.changePercent = null;
      }
      out.tone = marketTone(out.changePercent);
    } else if (rowDay !== tsDay) {
      // The stats confirm activity, but only a quote dated to this session
      // can supply its price change when the stats carry no price.
      out.changeValue = null;
      out.changePercent = null;
      out.tone = marketTone(null);
    }
  }
  return out;
}

// The day's open, high and low where the quote states none. A last print has no
// range of its own, and it stands until the official quote of its day arrives:
// UZPN showed «—» for the low on 23.12.2026 beside 67 counted trades. The day's
// statistics hold the whole range; before them, the deals read so far do. Only the
// row's own session counts, and the last price alone never passes for a low.
function fillSessionRange(row) {
  const day = normalizeMarketDay(row.last_trade_date);
  if (!day) return row;
  const out = { ...row };
  const fill = (range) => Object.entries(range).reduce((filled, [key, value]) => {
    if (out[key] !== null || !(Number.isFinite(value) && value > 0)) return filled;
    out[key] = value;
    return true;
  }, false);
  if (hasRegularTrades(row.ts) && normalizeMarketDay(row.ts.trade_date) === day) {
    fill({ openPrice: row.ts.open_price, highPrice: row.ts.high_price, lowPrice: row.ts.low_price });
  }
  const deals = row.last_trade_only === true ? row.session_deals : null;
  if (deals && normalizeMarketDay(String(deals.as_of || "").slice(0, 10)) === day) {
    // The two-minute print can be newer than the deals, and it is a trade too.
    const widened = (value, pick) => Number.isFinite(value) && row.lastPrice > 0 ? pick(value, row.lastPrice) : value;
    // Marks the range as counted up to a moment (see rangeTime in marketVolume.js).
    out.rangeSoFar = fill({ openPrice: deals.open, highPrice: widened(deals.high, Math.max), lowPrice: widened(deals.low, Math.min) });
  }
  return out;
}

// Preserve the dated close-to-close move for the table before scoping daily
// leaderboards, heatmaps and market breadth to a single exchange session.
function datedTradeChange(row) {
  const day = normalizeMarketDay(row.last_trade_date);
  const previousDay = normalizeMarketDay(row.close_date);
  if (!day || (previousDay && previousDay >= day) || !Number.isFinite(row.changePercent)) return null;
  return { day, value: row.changeValue, percent: row.changePercent };
}

function alignSession(row, marketDay) {
  const day = normalizeMarketDay(row.last_trade_date);
  const staleQuote = marketDay && day && day < marketDay;
  const sessionTrades = marketDay && normalizeMarketDay(row.ts?.trade_date) === marketDay
    && hasRegularTrades(row.ts);
  const tradedToday = Boolean(sessionTrades || (!staleQuote && row.tradedToday));
  if (!staleQuote) return { ...row, tradedToday };
  return { ...row, tradedToday, changeValue: null, changePercent: null, tone: marketTone(null) };
}

/** Prepare independent display rows without changing the source snapshots. */
export function prepareMarketRows(rows, tradeStats = {}) {
  const stats = tradeStats || {};
  const latestDay = latestTradeStatsDay(stats);
  const prepared = (Array.isArray(rows) ? rows : [])
    .map(enrichMarketStock)
    .map(quote => {
      const row = fillSessionRange(applyTradeStats(quote, stats));
      return { ...row, latestTradeChange: datedTradeChange(row) ?? datedTradeChange(quote) };
    });
  const marketDay = prepared.reduce((m, r) => {
    const d = normalizeMarketDay(r.last_trade_date);
    return d && (!m || d > m) ? d : m;
  }, latestDay);
  return prepared.map((row) => alignSession(row, marketDay));
}
