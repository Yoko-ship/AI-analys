import React from "react";
import { aggregateCompanyPricePoints } from "../charts/aggregatePricePoints.js";
import { toTime } from "../charts/lwCore.js";
import { axisLabels, barLabel, historyStart } from "../lib/barText.js";
import { dailyView, intervalFor, intervalMinutes, intradayView, loadNeed, offeredInterval, tashkentDay, zoomFloor } from "../lib/chartIntervals.js";
import { usePassingHint } from "./ChartReadout.jsx";
import { adjustedHint, compareDailyNote, lastTrades, loadingBars, wheelHint, zoomLimit } from "./intervalCopy.js";
import { useIntradayBars } from "./useIntradayBars.js";

const WHEEL_HINT_KEY = "uz_chart_wheel_page_hint";
// Older bars are read before the reader runs out of the ones here.
const PRELOAD_BARS = 50;

const dayOf = (bar) => String(bar.date).slice(0, 10);

/** The first bar later than `day`. */
function firstAfter(bars, day) {
  let low = 0, high = bars.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (dayOf(bars[middle]) > day) high = middle; else low = middle + 1;
  }
  return low;
}

const fewDays = (bars, from, to) => {
  let days = 1;
  for (let i = from + 1; i <= to && days <= 3; i += 1) if (dayOf(bars[i]) !== dayOf(bars[i - 1])) days += 1;
  return days <= 3;
};

/**
 * What the company chart and the extended one draw for one chosen view, and how
 * they are moved: the same bars, limits, labels and hints on both.
 *
 * The bars of a newly picked interval can take a moment. Until they are here the
 * chart that was on screen stays, whole and under its own interval (`interval`);
 * `picked` is the one the buttons show. `blank`: there was nothing to keep.
 * `least`: no candles shorter than so many minutes (lib/chartIntervals.js leastMinutes).
 */
export function usePriceModel({ ticker, view, daily, asOf, lang, comparing = false, custom = null, wheel, least = 0 }) {
  // Peers arrive as daily closes, so a comparison is daily; the pick returns after it.
  const picked = (comparing || custom) && intervalMinutes(view.interval) ? "D" : offeredInterval(view.interval, least);
  // A comparison of one day is one candle.
  const fits = (period) => !(comparing && period === "1d");
  const day = asOf || undefined;
  const opened = !custom && view.opened && fits(view.opened) ? view.opened : null;
  const minutes = intervalMinutes(picked);
  const need = minutes ? loadNeed({ interval: picked, period: opened, asOf, anchor: view.anchor }) : null;
  const intraday = useIntradayBars(ticker, minutes ? picked : null, need || { sessions: 1, from: null });
  const waiting = Boolean(minutes) && !intraday.ready;

  const shownRef = React.useRef(null);
  const wanted = { ticker, interval: picked, opened, anchor: view.anchor, token: view.token,
    bars: minutes ? intraday.bars : null, since: intraday.since, market: intraday.market };
  // Without a bar in it there is nothing worth keeping, as after a read that failed.
  const kept = waiting && shownRef.current?.ticker === ticker && shownRef.current.bars?.length !== 0 && shownRef.current;
  const shown = kept || wanted;
  React.useEffect(() => { if (!waiting) shownRef.current = wanted; });

  const { interval, bars } = shown;
  const viewKey = `${ticker}|${interval}|${shown.token}|${custom ? `${custom.from}|${custom.to}` : ""}`;
  const openedRef = React.useRef(null);        // the days this view opened on (intradayView)
  const model = React.useMemo(() => {
    if (bars) return intradayView({ bars, daily, interval, period: shown.opened, asOf, anchor: shown.anchor,
      opened: openedRef.current?.of === viewKey ? openedRef.current : null });
    if (custom) {
      const source = aggregateCompanyPricePoints(daily.filter((p) => String(p.date) >= custom.from && String(p.date) <= custom.to), interval);
      return { source, from: 0, to: source.length - 1, empty: !source.length };
    }
    return dailyView({ daily, interval, period: shown.opened, asOf, anchor: shown.anchor });
  }, [viewKey, bars, daily, interval, shown.opened, shown.anchor, asOf, custom?.from, custom?.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const { source } = model;
  const within = Boolean(bars);
  React.useEffect(() => {
    if (!waiting && within && source.length) openedRef.current = { of: viewKey, first: dayOf(source[model.from]), last: dayOf(source.at(-1)) };
  }, [waiting, within, source, model, viewKey]);
  const rangeWindow = React.useMemo(() => source.slice(model.from, model.to + 1), [source, model]);
  // Kagi and the like are built from moves of the price alone.
  const tradedWindow = React.useMemo(() => rangeWindow.filter((bar) => !bar.quiet), [rangeWindow]);

  const viewKeyRef = React.useRef(viewKey);
  viewKeyRef.current = viewKey;
  const [visible, setVisible] = React.useState(null);
  const onRange = React.useCallback((r) => setVisible((cur) => (cur && cur.from === r.from && cur.to === r.to
    && cur.changed === r.changed && cur.atEnd === r.atEnd && cur.atStart === r.atStart && cur.of === viewKeyRef.current
    ? cur : { ...r, of: viewKeyRef.current })), []);
  // Between two views the last range reported is still the one of the view left.
  const settled = visible?.of === viewKey;
  const { loadOlder } = intraday;
  const short = within && !waiting && settled && visible.from < PRELOAD_BARS;
  React.useEffect(() => { if (short) loadOlder(); }, [short, visible?.from, intraday.bars, loadOlder]);

  const [hint, showHint] = usePassingHint();
  const limitShown = React.useRef(null);
  const controls = React.useRef(null);
  const explore = {
    wheel, controls,
    floor: zoomFloor(interval, "2026-01-01") && ((right) => firstAfter(source, zoomFloor(interval, dayOf(source[right])))),
    onZoom: view.clearPeriod,
    onDefault: () => view.restore(day),
    onLimit: () => {
      const key = `${ticker}|${interval}`;
      if (limitShown.current === key) return;
      limitShown.current = key;
      showHint(zoomLimit(interval, lang));
    },
    onWheelZoom: () => {
      try {
        if (localStorage.getItem(WHEEL_HINT_KEY)) return;
        localStorage.setItem(WHEEL_HINT_KEY, "1");
      } catch { return; }
      showHint(wheelHint(lang));
    },
  };

  const hours = within && Boolean(visible) && visible.to < source.length && fewDays(source, visible.from, visible.to);
  const axis = React.useMemo(() => {
    const ticks = new Map([...axisLabels(source, interval, lang, { hours })].map(([date, text]) => [toTime(date), text]));
    const byTime = new Map(source.map((bar) => [toTime(bar.date), bar]));
    return { tick: (time) => ticks.get(time) ?? null,
      title: (time) => (byTime.has(time) ? barLabel(byTime.get(time), interval, lang) : null) };
  }, [source, interval, lang, hours]);

  const lastDay = within && source.length ? dayOf(source.at(-1)) : null;
  return {
    picked, interval, minutes: intervalMinutes(interval), within, model, source, rangeWindow, tradedWindow, fits,
    active: !custom && view.period && fits(view.period) ? view.period : null,
    waiting, blank: waiting && !kept, intraday, since: shown.since, market: shown.market,
    viewKey, visible, onRange, explore, axis, hint, showHint,
    // The date an interval picked now should stay on; none with the last candle in sight.
    place: () => (!visible || visible.atEnd || !source[visible.to] ? null : String(source[(visible.from + visible.to) >> 1].date)),
    pressPeriod: (key) => {
      if (!fits(key)) { showHint(compareDailyNote(lang)); return; }
      const said = !comparing && adjustedHint({ from: picked, to: intervalFor(key, view.interval, { day, least }), period: key }, lang);
      view.pickPeriod(key, { day, least });
      showHint(said || null);                                  // what the last choice said is over
    },
    pressInterval: (key, anchor) => { showHint(null); view.pickInterval(key, anchor, day); },
    periodHint: (key) => (fits(key) ? undefined : compareDailyNote(lang)),
    note: lastDay && lastDay < tashkentDay(new Date()) ? lastTrades(lastDay, lang) : null,
    edges: {
      lang, hint,
      away: settled && !visible.atEnd,
      onLast: () => controls.current?.toLast(),
      loading: waiting || (intraday.reading && short) ? loadingBars(lang) : null,
      start: settled && visible.atStart && !custom && !waiting && source.length > 0 && !(within && intraday.older)
        ? historyStart(source, interval, lang) : null,
    },
  };
}
