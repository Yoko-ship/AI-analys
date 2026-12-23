import React from "react";
import { dataFetch as fetch } from "../session/dataFetch.js";
import { uniqueByTime } from "../charts/lwCore.js";
import { barsPage, intervalMinutes, sessionIsOpen, tashkentDay, withLatest } from "../lib/chartIntervals.js";

const REFRESH_MS = 120_000;
// A view far back is reached a page at a time; past this many it opens on what there is.
const MOST_PAGES = 12;
const RETRY_MS = 5_000;
const NOTHING = { bars: [], from: null, older: false, since: null, market: null, failed: false, pages: 0 };

const number = (value) => (value != null ? Number(value) : null);

const readBars = async (ticker, minutes, days, before = null) => {
  const response = await fetch(`/api/intraday/${encodeURIComponent(ticker)}?days=${days}&interval=${minutes}${before ? `&before=${before}` : ""}`);
  const answer = await response.json();
  if (!answer?.ok) throw new Error("no bars");
  const bars = (answer.points || []).map((point) => ({
    date: point.date, open: number(point.open), high: number(point.high), low: number(point.low),
    close: Number(point.close ?? 0), volume: Number(point.volume ?? 0) || 0,
    turnover: Number(point.value ?? 0) || 0, change: null, trades: number(point.trades),
    hourly: point.hourly === true,            // an hour standing in for a day without minutes
  })).filter((bar) => bar.close > 0 && bar.date)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return { bars: uniqueByTime(bars), since: answer.minutes_from || null, market: answer.market_minutes || null,
    from: answer.from || null, older: answer.older === true };
};

const enough = (held, need) => !held.older || held.pages >= MOST_PAGES
  || (new Set(held.bars.map((bar) => String(bar.date).slice(0, 10))).size >= need.sessions
    && (!need.from || (held.from && held.from <= need.from)));

/**
 * One security's bars at an interval within the day (null asks for nothing), read
 * back a page at a time. `need` is what a view cannot open without (loadNeed);
 * `ready` says that much, and for exactly this security and interval, is here.
 * `loadOlder` asks for the page before. While the page is visible in trading
 * hours the current day is read again every two minutes.
 */
export function useIntradayBars(ticker, interval, need) {
  const minutes = intervalMinutes(interval);
  const [held, setHeld] = React.useState({ key: null, ...NOTHING });
  const [attempt, setAttempt] = React.useState(0);
  const [reading, setReading] = React.useState(false);
  const key = ticker && minutes ? `${ticker}|${minutes}|${attempt}` : null;
  const heldRef = React.useRef(held);
  heldRef.current = held;
  const busyRef = React.useRef(null);
  const failedAtRef = React.useRef(0);
  const current = key && held.key === key ? held : null;

  React.useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    let readOn = tashkentDay(new Date());
    failedAtRef.current = 0;
    readBars(ticker, minutes, barsPage(interval))
      .then((answer) => { if (alive) setHeld({ ...NOTHING, key, ...answer, pages: 1 }); })
      .catch(() => { if (alive) setHeld({ ...NOTHING, key, failed: true }); });
    const refresh = async () => {
      if (document.visibilityState !== "visible" || !sessionIsOpen(new Date())) return;
      // Left open overnight or over a weekend: the days in between are read too.
      const today = tashkentDay(new Date());
      const missed = Math.min(60, (Date.parse(today) - Date.parse(readOn)) / 864e5);
      const latest = await readBars(ticker, minutes, missed + 1);
      if (!alive) return;
      readOn = today;
      setHeld((now) => {
        if (now.key !== key || now.failed) return now;
        const bars = withLatest(now.bars, latest.bars);
        return bars === now.bars ? now : { ...now, bars, since: now.since || latest.since };
      });
    };
    // A refresh that fails leaves what is on screen; the next one asks again.
    const timer = setInterval(() => { refresh().catch(() => {}); }, REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [key, ticker, interval, minutes]);

  const readOlder = React.useCallback((days) => {
    const now = heldRef.current;
    if (!key || now.key !== key || !now.older || !now.from || busyRef.current === key
      || Date.now() - failedAtRef.current < RETRY_MS) return;
    busyRef.current = key;
    setReading(true);
    readBars(ticker, minutes, days, now.from).then((answer) => {
      setHeld((held) => (held.key !== key ? held : { ...held,
        bars: uniqueByTime([...answer.bars.filter((bar) => String(bar.date).slice(0, 10) < held.from), ...held.bars]),
        // An answer that got no further back would be asked for again for ever.
        from: answer.from || held.from, older: answer.older && Boolean(answer.from) && answer.from < held.from,
        pages: held.pages + 1, stuck: false }));
    }).catch(() => {
      failedAtRef.current = Date.now();
      setHeld((held) => (held.key !== key ? held : { ...held, pages: Math.max(held.pages, 1), stuck: true }));
    }).finally(() => {
      if (busyRef.current === key) { busyRef.current = null; setReading(false); }
    });
  }, [key, ticker, minutes]);
  const loadOlder = React.useCallback(() => readOlder(barsPage(interval)), [readOlder, interval]);

  const satisfied = Boolean(current) && (current.failed || current.stuck || enough(current, need));
  React.useEffect(() => { if (current && !satisfied) readOlder(60); }, [current, satisfied, readOlder]);

  const retry = React.useCallback(() => setAttempt((n) => n + 1), []);
  return { ...(current || NOTHING), ready: satisfied, reading: reading && Boolean(current), loadOlder, retry };
}
