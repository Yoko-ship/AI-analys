import React from "react";
import { dataFetch as fetch } from "../session/dataFetch.js";
import { uniqueByTime } from "../charts/lwCore.js";
import { barsPage, intervalMinutes, rollUp, sessionIsOpen, tashkentDay, withLatest } from "../lib/chartIntervals.js";

const REFRESH_MS = 120_000;
// A view far back is reached a page at a time; past this many it opens on what there is.
const MOST_PAGES = 12;
const RETRY_MS = 5_000;
// An answer not here by then is asked for once more, and then given up on.
const ANSWER_MS = 10_000;
const NOTHING = { bars: [], from: null, older: false, since: null, market: null, failed: false, pages: 0, readAt: null };

const number = (value) => (value != null ? Number(value) : null);

// The answer arrives whole (sharedReads), so the limit covers its body too.
const fetchInTime = async (url) => {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ANSWER_MS);
  try { return await fetch(url, { signal: limit.signal }); } finally { clearTimeout(timer); }
};

/** `wanted` says whether a read that got no answer is still worth repeating. */
const readBars = async (ticker, minutes, days, { before = null, wanted }) => {
  const url = `/api/intraday/${encodeURIComponent(ticker)}?days=${days}&interval=${minutes}${before ? `&before=${before}` : ""}`;
  const readAt = new Date();
  const response = await fetchInTime(url).catch((error) => {
    if (!wanted()) throw error;
    return fetchInTime(url);
  });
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
    from: answer.from || null, older: answer.older === true, readAt };
};

/** Whether trades may have been printed since the bars were read. */
const mayHaveGrown = (readAt, now) => sessionIsOpen(now) || sessionIsOpen(readAt) || tashkentDay(readAt) !== tashkentDay(now);

const enough = (held, need) => !held.older || held.pages >= MOST_PAGES
  || (new Set(held.bars.map((bar) => String(bar.date).slice(0, 10))).size >= need.sessions
    && (!need.from || (held.from && held.from <= need.from)));

/**
 * One security's bars at an interval within the day (null asks for nothing), read
 * back a page at a time. `need` is what a view cannot open without (loadNeed);
 * `ready` says that much, and for exactly this security and interval, is here.
 * `loadOlder` asks for the page before. The minutes last read at M1 are kept for
 * the security: M3 to M30, and M1 again, are made of them at once and then
 * brought up to date. The hour is not, it has a store of its own. While the page
 * is visible in trading hours the current day is read again every two minutes.
 */
export function useIntradayBars(ticker, interval, need) {
  const minutes = intervalMinutes(interval);
  const [state, setHeld] = React.useState({ key: null, ...NOTHING });
  const [attempt, setAttempt] = React.useState(0);
  const [reading, setReading] = React.useState(false);
  const key = ticker && minutes ? `${ticker}|${minutes}|${attempt}` : null;
  const minutesRef = React.useRef(null);
  if (minutesRef.current?.ticker !== ticker) minutesRef.current = null;
  let held = state;
  if (key && held.key !== key && minutes < 60 && minutesRef.current) {
    const { bars, from, older, since, market, pages, readAt } = minutesRef.current.held;
    held = { ...NOTHING, key, bars: rollUp(bars, minutes), from, older, since, market, pages, readAt };
    setHeld(held);                             // in this render, so nothing is seen to load
  }
  if (key && held.key === key && minutes === 1 && !held.failed) minutesRef.current = { ticker, held };
  const keyRef = React.useRef(key);
  keyRef.current = key;
  const heldRef = React.useRef(held);
  heldRef.current = held;
  const busyRef = React.useRef(null);
  const failedAtRef = React.useRef(0);
  const current = key && held.key === key ? held : null;

  React.useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    const wanted = () => alive;
    const loaded = () => heldRef.current.key === key && !heldRef.current.failed;
    failedAtRef.current = 0;
    const update = async () => {
      // Left open overnight or over a weekend: the days in between are read too.
      const readOn = tashkentDay(heldRef.current.readAt);
      const missed = Math.min(60, (Date.parse(tashkentDay(new Date())) - Date.parse(readOn)) / 864e5);
      const latest = await readBars(ticker, minutes, missed + 1, { wanted });
      if (!alive) return;
      setHeld((now) => (now.key !== key || now.failed ? now
        : { ...now, bars: withLatest(now.bars, latest.bars), since: now.since || latest.since, readAt: latest.readAt }));
    };
    // An update that fails leaves what is on screen; the next one asks again.
    const refresh = () => { update().catch(() => {}); };
    if (loaded() && !heldRef.current.stuck) {
      if (mayHaveGrown(heldRef.current.readAt, new Date())) refresh();
    } else {
      readBars(ticker, minutes, barsPage(interval), { wanted })
        .then((answer) => { if (alive) setHeld({ ...NOTHING, key, ...answer, pages: 1 }); })
        .catch(() => { if (alive) setHeld({ ...NOTHING, key, failed: true }); });
    }
    const timer = setInterval(() => {
      if (loaded() && document.visibilityState === "visible" && sessionIsOpen(new Date())) refresh();
    }, REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [key, ticker, interval, minutes]);

  const readOlder = React.useCallback((days) => {
    const now = heldRef.current;
    if (!key || now.key !== key || !now.older || !now.from || busyRef.current === key
      || Date.now() - failedAtRef.current < RETRY_MS) return;
    busyRef.current = key;
    setReading(true);
    readBars(ticker, minutes, days, { before: now.from, wanted: () => keyRef.current === key }).then((answer) => {
      // The interval may have been left and picked again: a page is added once.
      setHeld((held) => (held.key !== key || held.from !== now.from ? held : { ...held,
        bars: uniqueByTime([...answer.bars.filter((bar) => String(bar.date).slice(0, 10) < held.from), ...held.bars]),
        // An answer that got no further back would be asked for again for ever.
        from: answer.from || held.from, older: answer.older && Boolean(answer.from) && answer.from < held.from,
        market: held.market || answer.market, pages: held.pages + 1, stuck: false }));
    }).catch(() => {
      if (keyRef.current !== key) return;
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
