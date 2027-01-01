import React from "react";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { readJson } from "./api.js";
import { PASSES, loadAll } from "./loadAll.js";

const INTRADAY_DAYS = 60;
// A share's minutes come by themselves.
const ONE_BY_ONE = PASSES.map(({ after }) => ({ after, size: 1 }));

const intradayOf = (body) => ({ points: (body.points || []).filter((point) => point.close > 0), openDay: null });

/**
 * The histories of many securities, for «Сравнение»: { items: [{ history, intraday }] | null
 * until all are asked for, done, missing, failed, retry }. `failed`: how many could not be had, however
 * often they were asked for; `missing` has those the server does not know too. They are kept while the page is open,
 * whatever its language: the names on the screen are the list's.
 */
export function useHistories(tickers, interval, lang) {
  const kept = React.useRef({ history: new Map(), intraday: new Map() });
  const [state, setState] = React.useState({ key: null, items: null, done: 0, missing: 0, failed: 0 });
  const [attempt, setAttempt] = React.useState(0);
  const asked = React.useRef(lang);
  React.useEffect(() => { asked.current = lang; });
  const minutes = intervalMinutes(interval);
  const key = tickers ? `${tickers.join()}|${minutes}|${attempt}` : null;
  React.useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    const { history, intraday } = kept.current;
    const all = key.split("|")[0].split(",").filter(Boolean);
    const count = () => { if (alive) setState((now) => ({ ...now, key, items: null, done: all.filter((ticker) => history.has(ticker)).length, missing: 0, failed: 0 })); };
    count();
    (async () => {
      const lost = await loadAll(all.filter((ticker) => !history.has(ticker)), { alive: () => alive,
        ask: (part) => readJson(`/api/backtest/histories?tickers=${part.map(encodeURIComponent).join(",")}&lang=${asked.current}`),
        take: (_, body) => { for (const [ticker, one] of Object.entries(body.items || {})) if (one) history.set(ticker, one); count(); } });
      if (minutes) {
        lost.push(...await loadAll(all.filter((ticker) => history.has(ticker) && !intraday.has(`${ticker}|${minutes}`)), { alive: () => alive, passes: ONE_BY_ONE,
          ask: ([ticker]) => readJson(`/api/intraday/${encodeURIComponent(ticker)}?days=${INTRADAY_DAYS}&interval=${minutes}`),
          take: ([ticker], body) => intraday.set(`${ticker}|${minutes}`, intradayOf(body)) }));
      }
      const loaded = all.filter((ticker) => history.has(ticker));
      if (alive) setState({ key, items: loaded.map((ticker) => ({ history: history.get(ticker), intraday: intraday.get(`${ticker}|${minutes}`) || null })), done: loaded.length, missing: all.length - loaded.length, failed: lost.length });
    })();
    return () => { alive = false; };
  }, [key, minutes]);
  const retry = React.useCallback(() => setAttempt((n) => n + 1), []);
  const current = state.key === key ? state : { items: null, done: 0, missing: 0, failed: 0 };
  return { ...current, retry };
}
