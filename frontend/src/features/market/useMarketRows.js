import React from "react";
import { rankedMultiple } from "../../lib/metricMarks.js";
import { marketDisplayPrice } from "../../shared/marketModel.jsx";
import { prepareMarketRows } from "../../lib/marketData.js";
import { marketSession, missedSession } from "../../lib/marketSession.js";
import {groupMarketIndustries, matchesMarketIndustry} from '../../lib/marketIndustries.js';
export function useMarketRows({
  changes,
  securitiesMap,
  companies,
  suppliedFinancials,
  financials,
  onDemandFinancials,
  tradeStats,
  rows,
  changePeriod,
  type,
  instruments,
  inactiveOnly,
  query,
  lang,
  marketSector,
  ratios,
  multiples,
  multiplesStatus
}) {
  const preparedEnriched = React.useMemo(() => prepareMarketRows(rows, tradeStats), [rows, tradeStats]);
  const model = React.useMemo(() => {
    const changeOver = (ticker, code) => {
      if (code === "1d") return null;
      const hit = (changes[String(ticker || "").toUpperCase()] || {})[code];
      return hit && Number.isFinite(hit.pct) ? hit : null;
    };
    const turnoverOver = (ticker, code) => {
      if (code === "1d") return null;
      const hit = ((changes[String(ticker || "").toUpperCase()] || {}).turnover || {})[code];
      return hit && Number.isFinite(hit.value) ? hit : null;
    };
    const statsOver = (ticker, code) => {
      if (code === "1d") return null;
      const hit = ((changes[String(ticker || "").toUpperCase()] || {}).stats || {})[code];
      return hit || null;
    };
    const parOf = row => {
      const par = Number(row?.nominal);
      return Number.isFinite(par) && par > 0 ? par : null;
    };
    const priceToPar = row => {
      const par = parOf(row);
      const price = marketDisplayPrice(row);
      return par && Number.isFinite(price) && price > 0 ? price / par : null;
    };
    const smap = securitiesMap || {};
    const companyMap = (() => {
      const by = {};
      (companies || []).forEach(c => {
        if (c?.ticker) by[c.ticker] = c;
      });
      return by;
    })();
    const fmap = suppliedFinancials ? financials : onDemandFinancials;
    const finOf = ticker => {
      const t = String(ticker || "").toUpperCase();
      return fmap[t] || fmap[t.endsWith("P") ? t.slice(0, -1) : `${t}P`] || null;
    };
    // One board. The auction's figures fill the row; a negotiated (T1) deal rides
    // along on `nego` and is shown as a footnote beside the turnover, never summed
    // into it — the exchange's bulletin keeps it out of the session too.
    const windowed = changePeriod !== "1d";
    const orNull = v => Number.isFinite(v) ? v : null;
    const asPeriod = r => {
      const hit = changeOver(r.ticker, changePeriod);
      const st = statsOver(r.ticker, changePeriod);
      return {
        ...r,
        changePercent: hit ? hit.pct : null,
        // Dropped, not converted: a window has no single сум figure — it spans
        // many sessions — and carrying the session's would put this morning's
        // сумы beside half a year's percent.
        changeValue: null,
        periodPct: hit ? hit.pct : null,
        stockVolume: orNull(st?.value),
        periodVolume: orNull(st?.value),
        stockQuantity: orNull(st?.qty),
        stockTradeCount: orNull(st?.trades),
        // The window's volume-weighted price. Cleared rather than left as the
        // session's, so «Ср. цена акции» can never quote one morning under a year.
        avgPrice: Number.isFinite(st?.vwap) ? st.vwap : undefined,
        // The period's own average deal (see avgTradeValue): `stockTradeCount`
        // above counts deals only over the sessions that kept them.
        avgTrade: orNull(st?.avg_trade),
        vwap: orNull(st?.vwap),
        // `undefined`, not null: the session renderers fall back to the last price
        // when these are exactly null, and a window with no stored open must show
        // a dash rather than today's quote.
        openPrice: Number.isFinite(st?.open) ? st.open : undefined,
        highPrice: Number.isFinite(st?.high) ? st.high : undefined,
        lowPrice: Number.isFinite(st?.low) ? st.low : undefined,
        ts: st && Number.isFinite(st.largest_value) ? {
          ...(r.ts || {}),
          largest_value: st.largest_value,
          largest_qty: orNull(st.largest_qty),
          largest_pct_value: orNull(st.largest_pct)
        } : r.ts ? {
          ...r.ts,
          largest_value: null,
          largest_qty: null,
          largest_pct_value: null
        } : r.ts,
        // Today's deals so far are no answer for a window.
        session_deals: null,
        periodFrom: st?.from || hit?.from || null,
        periodTo: st?.to || null,
        periodSessions: orNull(st?.sessions),
        periodApprox: st?.approx === true,
        // How many of the window's sessions could say how many deals they held.
        // Absent when all of them could; a number here means the deal count and
        // the largest deal are floors over that many sessions, not the whole.
        periodDetailSessions: orNull(st?.detail_sessions)
      };
    };
    const preparedAll = windowed ? preparedEnriched.map(asPeriod) : preparedEnriched;
    const isPreferredSec = r => smap[r.ticker]?.is_preferred === true || smap[r.ticker]?.share_type === "preferred" || r.share_type === "preferred";
    const byClass = type === "preferred" ? preparedAll.filter(isPreferredSec) : type === "ordinary" ? preparedAll.filter(r => !isPreferredSec(r)) : preparedAll;
    const isDormant = r => {
      const item = instruments[String(r.ticker || "").toUpperCase()];
      return item ? item.is_active === false : r.inactive === true;
    };
    const dormantCount = byClass.filter(isDormant).length;
    // Table sorting, direction filters and CSV all consume the displayed move.
    // Market summaries and heatmaps below still consume session-aligned rows.
    const tableRows = byClass.filter(r => isDormant(r) === inactiveOnly);
    // A share that did not trade in the market's latest session has no move of that
    // session to show, sort, filter or export: ORFI led the falls in 2026 with −54 %
    // from 2021. The day is the whole market's, whatever the table is narrowed to.
    const sessionDay = marketSession(preparedEnriched.filter(r => !isDormant(r))).day;
    const prepared = tableRows.map(row => {
      const noSessionTrade = missedSession(row, sessionDay);
      return windowed ? {...row, noSessionTrade} : {
        ...row,
        noSessionTrade,
        changeValue: noSessionTrade ? null : row.latestTradeChange?.value ?? null,
        changePercent: noSessionTrade ? null : row.latestTradeChange?.percent ?? null,
      };
    });
    const mapRows = byClass.filter(r => !isDormant(r));
    const periodMapRows = mapRows;
    // Share-class and inactive toggles must not silently widen an industry
    // selection. Keep its options stable across those filters, including empty results.
    const industryOptions = groupMarketIndustries(preparedAll, smap, companyMap);
    const available = new Set(industryOptions.flatMap(section => [section.sector,
      ...section.groups.filter(group => group.id).map(group => `group:${group.id}`)]));
    const activeIndustry = available.has(marketSector) ? marketSector : null;
    const matchesIndustry = row => matchesMarketIndustry(row.ticker, activeIndustry, smap, companyMap);
    const sectorMapRows = periodMapRows.filter(matchesIndustry);
    const ratioOf = ticker => ratios[ticker] || ratios[String(ticker || "").toUpperCase()] || null;
    const mktCapOf = r => Number.isFinite(r.marketCap) ? r.marketCap : null;
    const multiplesOf = r => multiples[String(r.ticker || "").toUpperCase()] || null;
    const unavailableMultiple = () => ({
      value: null,
      status: multiplesStatus === "loading" ? "loading" : "unavailable"
    });
    const multipleOf = (r, field) => multiplesOf(r)?.[field] || unavailableMultiple();
    const valuationOf = r => {
      const server = multiplesOf(r);
      return {
        pe: server?.pe || unavailableMultiple(),
        pb: server?.pb || unavailableMultiple(),
        server: Boolean(server)
      };
    };
    const peOf = r => {
      return rankedMultiple(valuationOf(r).pe);
    };
    const annualisedFin = (r, field) => {
      const fin = finOf(r.ticker);
      const value = fin?.[field];
      if (!Number.isFinite(value)) return null;
      const months = Number.isFinite(fin?.period_months) ? fin.period_months : fin?.quarter > 0 ? fin.quarter * 3 : fin?.year ? 12 : null;
      if (!months || months <= 0) return null;
      return value * 12 / months;
    };
    const pbOf = r => {
      return rankedMultiple(valuationOf(r).pb);
    };
    return {
      changeOver,
      parOf,
      priceToPar,
      smap,
      finOf,
      windowed,
      byClass,
      isDormant,
      dormantCount,
      prepared,
      matchesIndustry,
      industryOptions,
      activeIndustry,
      sectorMapRows,
      ratioOf,
      mktCapOf,
      multipleOf,
      multiplesOf,
      valuationOf,
      peOf,
      annualisedFin,
      pbOf
    };
  }, [preparedEnriched, changes, securitiesMap, companies, suppliedFinancials, financials,
    onDemandFinancials, changePeriod, type, instruments, inactiveOnly, marketSector, ratios, multiples, multiplesStatus]);
  return {...model, sessionRows:preparedEnriched, search:String(query || '').trim().toLowerCase(),
    sectorWord:lang === 'en' ? 'Sector' : lang === 'uz' ? 'Soha' : 'Отрасль'};
}
