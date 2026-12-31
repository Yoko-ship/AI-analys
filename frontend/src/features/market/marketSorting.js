import {TECHNICAL_KEYS, technicalValue} from './technicalColumns.js';
import { avgSharePrice, avgTradeValue, compareSortValues, marketDisplayPrice, marketRangePrice } from "../../shared/marketModel.jsx";
import { marketRowDay, topLineField } from "../../lib/valuation.js";
import { listingMatcher } from "../../lib/listingSearch.js";
import { balanceStands } from "../../lib/metricMarks.js";
import { SESSION_ACTIVITY, compareSessionActivity, largestTrade } from "../../lib/marketVolume.js";
export function sortMarketRows({
  changePeriod,
  changeOver,
  parOf,
  priceToPar,
  annualisedFin,
  finOf,
  mktCapOf,
  peOf,
  pbOf,
  multipleOf,
  ratioOf,
  prepared,
  listed = prepared,
  favOnly,
  favOrder = null,
  hasFav,
  matchesIndustry,
  search,
  sortKeys,
  boardDay = null,
  technical = {}
}) {
  const trusted = balanceStands(multipleOf);
  // A cell with «≠» ranks nowhere, and any figure behind it is not the one shown.
  const shown = (r, field) => { const m = multipleOf(r, field); return m.as_filed ? null : m.value; };
  const sortAccessors = {
    ...Object.fromEntries(TECHNICAL_KEYS.map(key => [key, row => technicalValue(technical, row.ticker, key)])),
    ticker: r => r.ticker || "",
    company: r => r.name || "",
    last: r => marketDisplayPrice(r),
    // The selected period's change, so the order follows what the column shows.
    change: r => changePeriod === "1d" ? r.changePercent : changeOver(r.ticker, changePeriod)?.pct ?? null,
    change1w: r => changeOver(r.ticker, "1w")?.pct ?? null,
    change1m: r => changeOver(r.ticker, "1m")?.pct ?? null,
    nominal: r => parOf(r),
    priceToPar: r => priceToPar(r),
    // As the cells show them, the price standing in for a quote without a range included.
    open: r => marketRangePrice(r, "openPrice"),
    high: r => marketRangePrice(r, "highPrice"),
    low: r => marketRangePrice(r, "lowPrice"),
    volume: r => r.stockVolume,
    volQty: r => r.stockQuantity,
    avgShare: r => Number.isFinite(r.avgPrice) ? r.avgPrice : avgSharePrice(r),
    avgTrade: r => avgTradeValue(r),
    bigTrade: r => largestTrade(r)?.value,
    volShare: r => r.stockVolume,
    // ТЗ §7: a column that mixes reporting periods may not be ordered by its
    // raw values. The cached rows span twelve different (year, months)
    // combinations, so a full year always outranked a peer's four quarters for
    // no reason the reader could see. The CELL keeps its own period and label;
    // only the SORT runs on the twelve-month normalisation. Balance-sheet lines
    // are a position on a date and are never scaled.
    finRevenue: r => annualisedFin(r, topLineField(finOf(r.ticker))),
    finGross: r => annualisedFin(r, "gross_profit"),
    finCash: r => trusted(r) ? finOf(r.ticker)?.cash : null,
    finLiab: r => trusted(r) ? finOf(r.ticker)?.total_liabilities : null,
    finNet: r => annualisedFin(r, "net_income"),
    finOperating: r => annualisedFin(r, "operating_income"),
    mktCap: r => mktCapOf(r),
    pe: r => peOf(r),
    pb: r => pbOf(r),
    // Sort on what is RENDERED — the server envelope — not on the raw
    // indicator feed. Sorting on the feed while rendering the envelope put a
    // withheld value's ghost in the ordering (ТЗ мультипликаторов, лист 05:
    // «сортировка по марже выдаёт бессмысленный порядок»).
    ps: r => shown(r, "ps"),
    bvps: r => shown(r, "bvps"),
    roe: r => shown(r, "roe"),
    roa: r => shown(r, "roa"),
    netMargin: r => shown(r, "net_margin"),
    eqAssets: r => multipleOf(r, "equity_assets").value,
    // The published coefficients sort on what they show. Unlike the financials
    // columns there is nothing to annualise: a liquidity ratio is a position on
    // a date, and a turnover is already a full year's revenue over assets.
    currentRatio: r => ratioOf(r.ticker)?.current_ratio,
    quickRatio: r => ratioOf(r.ticker)?.quick_ratio,
    debtAssets: r => ratioOf(r.ticker)?.debt_ratio,
    assetTurnover: r => ratioOf(r.ticker)?.total_asset_turnover,
    roce: r => ratioOf(r.ticker)?.return_to_capital_employed,
    // Normalized to YYYYMMDD so the comparison is chronological. The raw field is
    // a mix of DD.MM.YYYY (live feed) and YYYY-MM-DD (listings registry), and
    // comparing those as strings ordered by the leading digits — "31.01.2026"
    // sorted above "05.02.2026", so "latest first" broke at every month boundary.
    date: r => marketRowDay(r) || "",
    source: r => r.url || ""
  };
  // Names come from the whole feed: a filter may hide the class that has the usual one.
  const isFound = listingMatcher(search, [...listed, ...prepared].map(row => ({ ticker: row.ticker, isin: row.isin, names: [row.name] })));
  const visibleRows = prepared.filter(row => {
    if (favOnly && !hasFav(row.ticker)) return false;
    if (!matchesIndustry(row)) return false;
    return isFound(row.ticker);
  }).sort((a, b) => {
    if (!sortKeys.length) {
      // The favourites stand as the reader arranged them (Б.7).
      if (favOnly && favOrder) return (favOrder.get(a.ticker) ?? Infinity) - (favOrder.get(b.ticker) ?? Infinity) || 0;
      // Over a period the board ranks moves, so a security without one goes last
      // however recently it traded.
      if (changePeriod !== "1d") {
        const unmeasured = Number(!Number.isFinite(a.changePercent)) - Number(!Number.isFinite(b.changePercent));
        if (unmeasured) return unmeasured;
      }
      // Same normalization as the `date` accessor — the default "most recently
      // traded first" order was wrong across month boundaries for exactly the
      // same reason (mixed DD.MM.YYYY / YYYY-MM-DD compared lexicographically).
      const aDate = marketRowDay(a) || "";
      const bDate = marketRowDay(b) || "";
      if (aDate !== bDate) return bDate.localeCompare(aDate);
      return (Number.isFinite(b.changePercent) ? Math.abs(b.changePercent) : -1)
        - (Number.isFinite(a.changePercent) ? Math.abs(a.changePercent) : -1);
    }
    // Each key decides only the rows the keys before it tied on.
    for (const {
      key,
      dir
    } of sortKeys) {
      const acc = sortAccessors[key];
      if (!acc) continue;
      // No trade in the session is no place in its ranking, in either direction.
      if (key === "change" && changePeriod === "1d" && (a.noSessionTrade || b.noSessionTrade)) {
        const placed = Number(Boolean(a.noSessionTrade)) - Number(Boolean(b.noSessionTrade))
          || (marketRowDay(b) || "").localeCompare(marketRowDay(a) || "");
        if (placed) return placed;
        continue;
      }
      const av = acc(a), bv = acc(b);
      const c = (SESSION_ACTIVITY.has(key) && compareSessionActivity(a, b, av, bv, boardDay))
        || compareSortValues(av, bv, dir);
      if (c) return c;
    }
    return 0;
  });
  return {
    visibleRows
  };
}
