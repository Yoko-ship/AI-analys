import { dataFetch as fetch } from "../../session/dataFetch.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestMarketData } from "../../lib/marketStartup.js";
import { marketDataNeeds } from "../../lib/marketDataNeeds.js";
import { pageData } from "../../lib/pageData.js";

const CHANGES = "/api/market/changes";
const INSTRUMENTS = "/api/instruments?view=board";
const FINANCIALS = "/api/market/financials";
const RATIOS = "/api/market/ratios";
const MULTIPLES = "/api/market/multiples?view=board";
const SUMMARY = "/api/market/summary";
const MAP = "/api/heatmap";
// The board opens with the columns the reader last saw; every visit still reads
// them again below.
const kept = (key, empty) => () => pageData.peek(key) ?? empty;
const keptStatus = key => () => pageData.peek(key) ? "ready" : "idle";
export function useMarketEnrichment({
  loadVersion,
  changePeriod,
  rows,
  loading,
  viewMode,
  visibleCols,
  financials,
  type
}) {
  const [ratios, setRatios] = useState(kept(RATIOS, {}));
  const ratiosRequested = useRef(false);
  const [changes, setChanges] = useState(kept(CHANGES, {}));
  const [changesStatus, setChangesStatus] = useState(keptStatus(CHANGES));
  const {changes:columnChanges, financials:needsFinancials, ratios:needsRatios, multiples:needsMultiples} = marketDataNeeds([...visibleCols], changePeriod, type);
  const needsChanges = columnChanges || viewMode === "performance";
  useEffect(() => {
    if (!loadVersion || !needsChanges) return undefined;
    let alive = true;
    const keep = pageData.keeper(CHANGES);
    if (!pageData.peek(CHANGES)) setChangesStatus("loading");
    requestMarketData(CHANGES).then(r => r.json()).then(d => {
      if (!d?.ok || !d.changes) throw new Error("Market changes unavailable");
      keep(d.changes);
      if (alive) { setChanges(d.changes); setChangesStatus("ready"); }
    }).catch(() => { if (alive) setChangesStatus("error"); });
    return () => {
      alive = false;
    };
  }, [loadVersion, needsChanges]);
  const [multiples, setMultiples] = useState(kept(MULTIPLES, {}));
  const [multiplesStatus, setMultiplesStatus] = useState(keptStatus(MULTIPLES));
  const [onDemandFinancials, setOnDemandFinancials] = useState(kept(FINANCIALS, {}));
  const financialsRequested = useRef(false);
  const multiplesRequested = useRef(false);
  const financialsRequest = useRef(null);
  const multiplesRequest = useRef(null);
  const [marketSummary, setMarketSummary] = useState(kept(SUMMARY, null));
  const [mapData, setMapData] = useState(kept(MAP, null));
  const [instruments, setInstruments] = useState(kept(INSTRUMENTS, {}));
  useEffect(() => {
    if (!loadVersion) return undefined;
    let alive = true;
    // The single instrument universe (ТЗ §4). `is_active` here follows TRADING —
    // ninety days without an execution — rather than a registry flag, which is
    // what the "показать неактивные" switch below actually filters on.
    const keep = pageData.keeper(INSTRUMENTS);
    requestMarketData(INSTRUMENTS).then(r => r.json()).then(d => {
      if (!d || !d.ok) return;
      const by = {};
      (d.items || []).forEach(i => {
        by[i.ticker] = i;
      });
      keep(by);
      if (alive) setInstruments(by);
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [loadVersion]);
  useEffect(() => {
    // Summary cards and map tiles do not exist on /market.  Fetching both there
    // spent bandwidth and server time for UI that could not be opened without a
    // route change.
    if (viewMode !== "heatmap" || !rows.length || loading) return undefined;
    let alive = true;
    const keepSummary = pageData.keeper(SUMMARY), keepMap = pageData.keeper(MAP);
    fetch(SUMMARY).then(r => r.json()).then(d => {
      if (!d?.ok) return;
      keepSummary(d);
      if (alive) setMarketSummary(d);
    }).catch(() => {});
    // The market map in ONE request (ТЗ §9): tiles, sector aggregates and the
    // counts behind them. It used to be stitched together on the client from
    // endpoints with different instrument universes.
    fetch(MAP).then(r => r.json()).then(d => {
      if (!d?.ok) return;
      keepMap(d);
      if (alive) setMapData(d);
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [viewMode, rows.length, loading]);
  const suppliedFinancials = Object.keys(financials || {}).length > 0;
  const secondaryEquityReady = Boolean(loadVersion && type !== "bond");
  // The board and export share in-flight requests and successful responses.
  // Failed requests can be retried explicitly without a render/fetch loop.
  const loadFinancials = useCallback(() => {
    if (suppliedFinancials) return Promise.resolve();
    if (!financialsRequest.current) {
      const keep = pageData.keeper(FINANCIALS);
      financialsRequest.current = requestMarketData(FINANCIALS).then(r => {
        if (!r.ok) throw new Error("financials request failed");
        return r.json();
      }).then(d => {
        if (!d?.ok || !d.financials || typeof d.financials !== "object" || Array.isArray(d.financials)) {
          throw new Error("financials payload unavailable");
        }
        keep(d.financials);
        setOnDemandFinancials(d.financials);
      }).catch(error => {
        financialsRequest.current = null;
        throw error;
      });
    }
    return financialsRequest.current;
  }, [suppliedFinancials]);
  const loadMultiples = useCallback(() => {
    if (!multiplesRequest.current) {
      const keep = pageData.keeper(MULTIPLES);
      if (!pageData.peek(MULTIPLES)) setMultiplesStatus("loading");
      multiplesRequest.current = requestMarketData(MULTIPLES).then(r => {
        if (!r.ok) throw new Error("multiples request failed");
        return r.json();
      }).then(d => {
        if (!d?.ok || !Array.isArray(d.items)) throw new Error("multiples payload unavailable");
        const byTicker = Object.fromEntries(d.items.map(item => [item.ticker, item]));
        keep(byTicker);
        setMultiples(byTicker);
        setMultiplesStatus("ready");
      }).catch(error => {
        multiplesRequest.current = null;
        setMultiplesStatus("unavailable");
        throw error;
      });
    }
    return multiplesRequest.current;
  }, []);
  const prepareExport = () => type === "bond" ? Promise.resolve() : Promise.all([loadFinancials(), loadMultiples()]);
  useEffect(() => {
    if (!needsFinancials || suppliedFinancials || financialsRequested.current || !secondaryEquityReady) return;
    financialsRequested.current = true;
    loadFinancials().catch(() => {});
  }, [needsFinancials, suppliedFinancials, secondaryEquityReady, loadFinancials]);
  useEffect(() => {
    if (!needsRatios || ratiosRequested.current || !secondaryEquityReady) return;
    ratiosRequested.current = true;
    const keep = pageData.keeper(RATIOS);
    requestMarketData(RATIOS).then(r => r.json()).then(d => {
      const ratios = d.ok && d.ratios ? d.ratios : {};
      keep(ratios);
      setRatios(ratios);
    }).catch(() => {});
  }, [needsRatios, secondaryEquityReady]);
  useEffect(() => {
    if (!needsMultiples || multiplesRequested.current || !secondaryEquityReady) return;
    multiplesRequested.current = true;
    loadMultiples().catch(() => {});
  }, [needsMultiples, secondaryEquityReady, loadMultiples]);
  return {
    prepareExport,
    ratios,
    changes,
    changesStatus,
    multiples,
    multiplesStatus,
    onDemandFinancials,
    marketSummary,
    mapData,
    instruments,
    suppliedFinancials
  };
}
