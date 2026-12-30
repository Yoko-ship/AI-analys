import React from "react";

const KEY = "uz_backtest_recent", MOST = 3;

function read() {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(kept) ? kept.filter((ticker) => typeof ticker === "string").slice(0, MOST) : [];
  } catch { return []; }
}

/** The three securities opened last, the newest first: [tickers, remember(ticker)]. */
export function useRecent() {
  const [recent, setRecent] = React.useState(read);
  const remember = React.useCallback((ticker) => setRecent((now) => {
    if (now[0] === ticker) return now;
    const next = [ticker, ...now.filter((one) => one !== ticker)].slice(0, MOST);
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked: for this visit only */ }
    return next;
  }), []);
  return [recent, remember];
}
