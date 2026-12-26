// What the home page says about the latest session, and how it writes it.
// The rows go through prepareMarketRows, the one calculation every screen uses.
import { roundedDisplayValue } from '../../lib/format.js';
import { dayMonth } from '../../lib/dayMonth.js';
import { prepareMarketRows } from '../../lib/marketData.js';
import { sectorOf } from '../../lib/sectors.js';
import { marketRowDay, normalizeMarketDay } from '../../lib/valuation.js';

export const LANDING_SECTORS = ['finance', 'manufacturing', 'telecom'];

/**
 * The row as of its last closed session. A last print (uzse.uz's ticker strip
 * during the session) dates a price, not a session: until its day has statistics
 * the row stands as the official quote it covers, or not at all. The server holds
 * the public summary to the same rule (server/landing/routes.py `_settled`).
 */
export function settledRow(row, stat) {
  if (!row?.last_trade_only) return row;
  if (normalizeMarketDay(stat?.trade_date) === normalizeMarketDay(row.last_trade_date)
    && (stat.trade_count > 0 || stat.total_qty > 0)) return row;
  if (!row.session_quote) return null;
  const { last_trade_only: _print, session_quote: _quote, ...settled } = { ...row, ...row.session_quote };
  return settled;
}

/** The latest session's shares, the largest turnover first. */
export function sessionShares(market) {
  const { shares, session } = landingShares(market);
  if (!session) return [];
  return shares.filter(share => share.day === session && Number.isFinite(share.turnover) && share.turnover > 0)
    .sort((a, b) => b.turnover - a.turnover || b.trades - a.trades || a.ticker.localeCompare(b.ticker, 'en'));
}

/** The reader's favourites in their own order, each as of its own last session. */
export function favoriteShares(market, tickers) {
  const of = new Map(landingShares(market).shares.map(share => [share.ticker, share]));
  return [...tickers].map(ticker => of.get(ticker)).filter(Boolean);
}

/** Every share as the home page shows it, and the day of the latest session among them. */
function landingShares(market) {
  const { marketRows, marketTradeStats, securitiesMap, companies = [], marketMeta } = market || {};
  const companyMap = Object.fromEntries(companies.map(company => [company.ticker, company]));
  const settled = (marketRows || []).map(row => settledRow(row, marketTradeStats?.[row?.isin])).filter(Boolean);
  const shares = prepareMarketRows(settled, marketTradeStats)
    .filter(row => row.ticker && row.type !== 'bond' && securitiesMap?.[row.ticker]?.type !== 'bond')
    .map(row => ({
      ticker: row.ticker, row,
      sector: sectorOf(row.ticker, securitiesMap, companyMap),
      security: securitiesMap?.[row.ticker] || {}, company: companyMap[row.ticker] || {},
      turnover: row.stockVolume,
      trades: row.stockTradeCount || 0,
      // A newer negotiated-only deal leaves the older auction totals intact.
      // Its date must not promote those historic totals into today's ranking.
      day: row.ts?.trade_count > 0 || row.ts?.total_qty > 0
        ? marketRowDay(row) : normalizeMarketDay(row.last_trade_date),
    }));
  const session = shares.reduce((latest, share) => share.day > latest ? share.day : latest,
    normalizeMarketDay(marketMeta?.trade_date) || '');
  return { shares, session };
}

/** The most traded share of each sector on the page; a sector without trades has none. */
export function sectorLeaders(shares, sectors = LANDING_SECTORS) {
  return sectors.map(sector => shares.find(share => share.sector === sector)).filter(Boolean);
}

/** The public summary (/api/landing) in the shape the app keeps its market data in. */
export function summaryMarket(market) {
  return market && {
    marketRows: market.stocks, marketTradeStats: market.stats, securitiesMap: market.securities,
    companies: market.companies, marketMeta: { trade_date: market.trade_date }, closes: market.closes,
  };
}

const localeOf = lang => lang === 'en' ? 'en-US' : 'ru-RU';

/** «−0,16%», «+1,20%», «0,00%», with a typographic minus. */
export function changeText(percent, lang) {
  const value = roundedDisplayValue(percent, 2);
  if (value === null) return '—';
  const digits = Math.abs(value).toLocaleString(localeOf(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${digits}%`;
}

const iso = day => `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`;

/** A YYYYMMDD day as «15.12.2026». */
export function dayDigits(day) {
  return `${day.slice(6, 8)}.${day.slice(4, 6)}.${day.slice(0, 4)}`;
}

/** A YYYYMMDD day as «15 декабря», or with its year «15 декабря 2026 года». */
export function dayWords(day, lang, year = false) {
  return dayMonth(iso(day), lang, { year }).replace(/\s*г\.$/, ' года');
}

/** A publication's day on the Tashkent calendar, «4 декабря 2026». */
export function newsDay(publishedAt, lang) {
  const date = new Date(publishedAt);
  if (!publishedAt || Number.isNaN(date.getTime())) return '';
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(date);
  return dayMonth(day, lang, { year: true }).replace(/\s*г\.$/, '');
}
