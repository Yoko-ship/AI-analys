import { dataFetch as fetch } from "../../session/dataFetch.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { requestMarketData } from "../../lib/marketStartup.js";
import { marketDataNeeds } from "../../lib/marketDataNeeds.js";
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
  const [ratios, setRatios] = useState({});
  const ratiosRequested = useRef(false);
  const [changes, setChanges] = useState({});
  const [changesStatus, setChangesStatus] = useState("idle");
  const {changes:columnChanges, financials:needsFinancials, ratios:needsRatios, multiples:needsMultiples} = marketDataNeeds([...visibleCols], changePeriod, type);
  const needsChanges = columnChanges || viewMode === "performance";
  useEffect(() => {
    if (!loadVersion || !needsChanges) return undefined;
    let alive = true;
    setChangesStatus("loading");
    requestMarketData("/api/market/changes").then(r => r.json()).then(d => {
      if (!d?.ok || !d.changes) throw new Error("Market changes unavailable");
      if (alive) { setChanges(d.changes); setChangesStatus("ready"); }
    }).catch(() => { if (alive) setChangesStatus("error"); });
    return () => {
      alive = false;
    };
  }, [loadVersion, needsChanges]);
  const [multiples, setMultiples] = useState({});
  const [multiplesStatus, setMultiplesStatus] = useState("idle");
  const [onDemandFinancials, setOnDemandFinancials] = useState({});
  const financialsRequested = useRef(false);
  const multiplesRequested = useRef(false);
  const financialsRequest = useRef(null);
  const multiplesRequest = useRef(null);
  const [marketSummary, setMarketSummary] = useState(null);
  const [mapData, setMapData] = useState(null);
  const [instruments, setInstruments] = useState({});
  useEffect(() => {
    if (!loadVersion) return undefined;
    let alive = true;
    // The single instrument universe (ТЗ §4). `is_active` here follows TRADING —
    // ninety days without an execution — rather than a registry flag, which is
    // what the "показать неактивные" switch below actually filters on.
    requestMarketData("/api/instruments?view=board").then(r => r.json()).then(d => {
      if (!alive || !d || !d.ok) return;
      const by = {};
      (d.items || []).forEach(i => {
        by[i.ticker] = i;
      });
      setInstruments(by);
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
    fetch("/api/market/summary").then(r => r.json()).then(d => {
      if (alive && d && d.ok) setMarketSummary(d);
    }).catch(() => {});
    // The market map in ONE request (ТЗ §9): tiles, sector aggregates and the
    // counts behind them. It used to be stitched together on the client from
    // endpoints with different instrument universes.
    fetch("/api/heatmap").then(r => r.json()).then(d => {
      if (alive && d && d.ok) setMapData(d);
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
      financialsRequest.current = requestMarketData("/api/market/financials").then(r => {
        if (!r.ok) throw new Error("financials request failed");
        return r.json();
      }).then(d => {
        if (!d?.ok || !d.financials || typeof d.financials !== "object" || Array.isArray(d.financials)) {
          throw new Error("financials payload unavailable");
        }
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
      setMultiplesStatus("loading");
      multiplesRequest.current = requestMarketData("/api/market/multiples?view=board").then(r => {
        if (!r.ok) throw new Error("multiples request failed");
        return r.json();
      }).then(d => {
        if (!d?.ok || !Array.isArray(d.items)) throw new Error("multiples payload unavailable");
        setMultiples(Object.fromEntries(d.items.map(item => [item.ticker, item])));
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
    requestMarketData("/api/market/ratios").then(r => r.json()).then(d => {
      setRatios(d.ok && d.ratios ? d.ratios : {});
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
