import React from "react";
import { readJson } from "./api.js";

const NOTHING = { data: null, failed: false };

const whole = (isWhole) => (body) => { if (!isWhole(body)) throw Object.assign(new Error("incomplete answer"), { status: 0 }); return body; };
const SETTINGS = whole((body) => Boolean(body.liquidity)), SECURITIES = whole((body) => Array.isArray(body.items)), HISTORY = whole((body) => Array.isArray(body.candles));

/** One address read once; `retry` asks again after a failure. */
function useAnswer(url, checked) {
  const [state, setState] = React.useState(NOTHING);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    readJson(url).then(checked).then((data) => { if (alive) setState({ data, failed: false }); }, () => { if (alive) setState((now) => ({ ...now, failed: true })); });
    return () => { alive = false; };
  }, [url, checked, attempt]);
  const retry = React.useCallback(() => { setState((now) => ({ ...now, failed: false })); setAttempt((n) => n + 1); }, []);
  return React.useMemo(() => ({ ...state, retry }), [state, retry]);
}

export const useSettings = () => useAnswer("/api/backtest/settings", SETTINGS);
/** Names come in the language asked for; the list read before stays until its translation is there. */
export const useSecurities = (lang) => useAnswer(`/api/backtest/securities?lang=${lang}`, SECURITIES);

const historyUrl = (ticker, lang) => `/api/backtest/history/${encodeURIComponent(ticker)}?lang=${lang}`;

/**
 * The history of one security: { history, status: "loading" | "ready" | "unknown" | "failed",
 * savedOn, retry }. What was read before stands in, with its date in `savedOn`, for an answer that did not come.
 */
export function useHistory(ticker, lang) {
  const kept = React.useRef(new Map());
  const [state, setState] = React.useState({ ticker: null, status: "loading" });
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (!ticker) return undefined;
    let alive = true;
    readJson(historyUrl(ticker, lang)).then(HISTORY).then((history) => {
      kept.current.set(ticker, history);
      if (alive) setState({ ticker, lang, status: "ready", failed: false });
    }, (error) => {
      if (alive) setState({ ticker, lang, status: error.status === 404 ? "unknown" : kept.current.has(ticker) ? "ready" : "failed", failed: true });
    });
    return () => { alive = false; };
  }, [ticker, lang, attempt]);
  const retry = React.useCallback(() => { setState({ ticker: null, status: "loading" }); setAttempt((n) => n + 1); }, []);
  const known = state.ticker === ticker && state.lang === lang;
  const history = (ticker && (!known || state.status === "ready") && kept.current.get(ticker)) || null;
  const stale = Boolean(history && ((known && state.failed) || history.stale));
  return { history, status: history ? "ready" : known ? state.status : "loading", savedOn: stale ? history.as_of || history.last_trade : null, retry };
}
