import React from "react";
import { dataFetch as fetch } from "../session/dataFetch.js";

let known = null;                              // one answer for every chart of the visit

const load = () => (known ||= fetch("/api/backtest/securities")
  .then((response) => response.json())
  .then((body) => new Map((body.ok && Array.isArray(body.items) ? body.items : []).map((item) => [item.ticker, item.level])))
  .catch(() => { known = null; return new Map(); }));

/** How easily a security trades: LOW, MEDIUM or HIGH of lib/liquidityLevels.js, null while nobody has said. */
export function useLiquidityLevel(ticker) {
  const [state, setState] = React.useState({ ticker: null, level: null });
  React.useEffect(() => {
    let alive = true;
    load().then((levels) => { if (alive) setState({ ticker, level: levels.get(ticker) ?? null }); });
    return () => { alive = false; };
  }, [ticker]);
  return state.ticker === ticker ? state.level : null;
}
