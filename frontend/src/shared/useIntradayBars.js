import React from "react";
import { dataFetch as fetch } from "../session/dataFetch.js";
import { uniqueByTime } from "../charts/lwCore.js";
import { sessionIsOpen, tashkentDay, withLatest } from "../lib/chartIntervals.js";

const REFRESH_MS = 120_000;
const PENDING = { bars: null, since: null, market: null, failed: false };

const number = (value) => (value != null ? Number(value) : null);

const readBars = async (ticker, minutes, days) => {
  const response = await fetch(`/api/intraday/${encodeURIComponent(ticker)}?days=${days}&interval=${minutes}`);
  const answer = await response.json();
  if (!answer?.ok) throw new Error("no bars");
  const bars = (answer.points || []).map((point) => ({
    date: point.date, open: number(point.open), high: number(point.high), low: number(point.low),
    close: Number(point.close ?? 0), volume: Number(point.volume ?? 0) || 0,
    turnover: Number(point.value ?? 0) || 0, change: null,
    hourly: point.hourly === true,            // an hour standing in for a day without minutes
  })).filter((bar) => bar.close > 0 && bar.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { bars: uniqueByTime(bars), since: answer.minutes_from || null, market: answer.market_minutes || null, failed: false };
};

/**
 * One security's bars within the day, `minutes` long (null asks for nothing).
 * `bars` is null until the answer for exactly this question is here, so a slow
 * one for the interval left behind is never drawn. While the page is visible in
 * trading hours the current day is read again every two minutes.
 */
export function useIntradayBars(ticker, minutes, days) {
  const [held, setHeld] = React.useState({ key: null, ...PENDING });
  const [attempt, setAttempt] = React.useState(0);
  const key = ticker && minutes ? `${ticker}|${minutes}|${days}|${attempt}` : null;

  React.useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    let wholeOn = null;                       // the Tashkent day the whole span was last read
    const readWhole = async () => {
      const day = tashkentDay(new Date());
      const answer = await readBars(ticker, minutes, days);
      if (!alive) return;
      wholeOn = day;
      setHeld({ key, ...answer });
    };
    readWhole().catch(() => { if (alive) setHeld({ key, ...PENDING, bars: [], failed: true }); });
    const refresh = async () => {
      if (document.visibilityState !== "visible" || !sessionIsOpen(new Date())) return;
      if (wholeOn !== tashkentDay(new Date())) { await readWhole(); return; }
      const latest = await readBars(ticker, minutes, 1);
      if (!alive) return;
      setHeld((current) => {
        if (current.key !== key) return current;
        const bars = withLatest(current.bars, latest.bars);
        return bars === current.bars ? current : { ...current, bars, since: current.since || latest.since };
      });
    };
    // A refresh that fails leaves what is on screen; the next one asks again.
    const timer = setInterval(() => { refresh().catch(() => {}); }, REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [key, ticker, minutes, days]);

  const retry = React.useCallback(() => setAttempt((n) => n + 1), []);
  return { ...(key && held.key === key ? held : PENDING), retry };
}
