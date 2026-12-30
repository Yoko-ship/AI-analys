import React from "react";
import { dataFetch as fetch } from "../session/dataFetch.js";
import { QC_COLORS, QC_MAX, quickComparePeers } from "./priceChartModel.jsx";

/**
 * The securities on the chart of `ticker` beside its own, and their stored closes:
 * what PriceChart takes as `compare`. The choice belongs to one security and leaves
 * with it. `rows` are the prepared board rows the search goes over.
 */
export function useComparison({ ticker, rows, securitiesMap, initial = [] }) {
  const [held, setHeld] = React.useState(() => ({ ticker, selected: initial.slice(0, QC_MAX) }));
  if (held.ticker !== ticker) setHeld({ ticker, selected: [] });
  const { selected } = held;
  const [series, setSeries] = React.useState({});
  const [loading, setLoading] = React.useState(false);

  // `days` counts sessions, so everything stored is asked for and the chart trims it.
  const wanted = [...selected].sort().join(",");
  React.useEffect(() => {
    if (!wanted) { setLoading(false); return undefined; }
    let alive = true;
    setLoading(true);
    fetch(`/api/quotes/series?tickers=${encodeURIComponent(wanted)}&days=3650`)
      .then((response) => response.json())
      // Merged: a second security must not make the first one's line blink out.
      .then((body) => { if (alive && body?.ok) setSeries((now) => ({ ...now, ...(body.series || {}) })); })
      .catch(() => {})
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [wanted]);

  const colorOf = React.useCallback((one) => QC_COLORS[selected.indexOf(one) % QC_COLORS.length], [selected]);
  const lines = React.useMemo(() => selected.map((one) => ({ ticker: one, color: colorOf(one), points: series[one] || null })), [selected, series, colorOf]);
  const peers = React.useMemo(() => quickComparePeers({ ticker, rows, securitiesMap, limit: 24 }), [ticker, rows, securitiesMap]);
  const toggle = React.useCallback((one) => {
    const key = String(one || "").toUpperCase();
    setHeld((now) => ({ ...now, selected: now.selected.includes(key) ? now.selected.filter((other) => other !== key)
      : now.selected.length >= QC_MAX ? now.selected : [...now.selected, key] }));
  }, []);
  return { ticker: String(ticker || "").toUpperCase(), selected, lines, peers, rows, securitiesMap, loading, toggle, colorOf };
}
