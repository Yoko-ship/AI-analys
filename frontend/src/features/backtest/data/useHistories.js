import React from "react";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { readJson } from "./api.js";

const AT_ONCE = 20, SIDE_BY_SIDE = 3, INTRADAY_DAYS = 60;

const split = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Runs `job` over `list`, a few side by side; one that fails does not stop the rest. */
async function each(list, job) {
  const queue = [...list];
  await Promise.all(Array.from({ length: SIDE_BY_SIDE }, async () => { while (queue.length) await job(queue.shift()); }));
}

const intradayOf = (body) => ({ points: (body.points || []).filter((point) => point.close > 0), openDay: null });

/**
 * The histories of many securities, for «Сравнение»: { items: [{ history, intraday }] | null
 * until all are asked for, done, missing, retry }. They are kept while the page is open, whatever
 * its language: the names on the screen are the list's.
 */
export function useHistories(tickers, interval, lang) {
  const kept = React.useRef({ history: new Map(), intraday: new Map() });
  const [state, setState] = React.useState({ key: null, items: null, done: 0, missing: 0 });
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
    const count = () => { if (alive) setState((now) => ({ ...now, key, items: null, done: all.filter((ticker) => history.has(ticker)).length, missing: 0 })); };
    count();
    (async () => {
      await each(split(all.filter((ticker) => !history.has(ticker)), AT_ONCE), async (part) => {
        if (!alive) return;
        const body = await readJson(`/api/backtest/histories?tickers=${part.map(encodeURIComponent).join(",")}&lang=${asked.current}`).catch(() => null);
        for (const [ticker, one] of Object.entries(body?.items || {})) if (one) history.set(ticker, one);
        count();
      });
      if (minutes) {
        await each(all.filter((ticker) => history.has(ticker) && !intraday.has(`${ticker}|${minutes}`)), async (ticker) => {
          if (!alive) return;
          const body = await readJson(`/api/intraday/${encodeURIComponent(ticker)}?days=${INTRADAY_DAYS}&interval=${minutes}`).catch(() => null);
          if (body) intraday.set(`${ticker}|${minutes}`, intradayOf(body));
        });
      }
      const loaded = all.filter((ticker) => history.has(ticker));
      if (alive) setState({ key, items: loaded.map((ticker) => ({ history: history.get(ticker), intraday: intraday.get(`${ticker}|${minutes}`) || null })), done: loaded.length, missing: all.length - loaded.length });
    })();
    return () => { alive = false; };
  }, [key, minutes]);
  const retry = React.useCallback(() => setAttempt((n) => n + 1), []);
  const current = state.key === key ? state : { items: null, done: 0, missing: 0 };
  return { ...current, retry };
}
