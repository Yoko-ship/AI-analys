import React from "react";
import { clearPeriod, openDaily, openView, pickInterval, pickPeriod, pickScale, pickType, reopenView, restoreView, saveView, showPeriod } from "../lib/chartView.js";

/**
 * The chosen interval, period and look of one security's chart (lib/chartView.js).
 * What the reader picks is saved; what a link opened with is not.
 */
export function useChartView(ticker, link = null) {
  const [held, setHeld] = React.useState(() => ({ ticker, view: openView(ticker, link) }));
  let current = held;
  if (held.ticker !== ticker) {
    current = { ticker, view: openView(ticker) };
    setHeld(current);
  }
  const { view } = current;
  const viewRef = React.useRef(view);
  viewRef.current = view;
  const change = React.useMemo(() => {
    const by = (next, keep = true) => {
      if (next === viewRef.current) return;
      viewRef.current = next;
      if (keep) saveView(ticker, next);
      setHeld({ ticker, view: next });
    };
    return {
      pickInterval: (key, anchor = null, day = undefined) => by(pickInterval(viewRef.current, key, anchor, day)),
      pickPeriod: (key, options) => by(pickPeriod(viewRef.current, key, options)),
      pickScale: (scale) => by(pickScale(viewRef.current, scale)),
      showPeriod: (interval, period) => by(showPeriod(viewRef.current, interval, period)),
      openDaily: (anchor = null) => by(openDaily(viewRef.current, anchor)),
      pickType: (type, interval) => by(pickType(viewRef.current, type, interval)),
      restore: (day) => by(restoreView(viewRef.current, day)),
      reopen: () => by(reopenView(viewRef.current)),
      clearPeriod: () => by(clearPeriod(viewRef.current)),
    };
  }, [ticker]);
  return { ...view, ...change };
}
