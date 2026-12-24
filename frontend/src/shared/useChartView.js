import React from "react";
import { clearPeriod, openDaily, openView, pickInterval, pickPeriod, pickType, reopenView, restoreView, saveView, showPeriod } from "../lib/chartView.js";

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
      pickInterval: (key, anchor = null) => by(pickInterval(viewRef.current, key, anchor)),
      pickPeriod: (key, interval) => by(pickPeriod(viewRef.current, key, undefined, interval)),
      showPeriod: (interval, period) => by(showPeriod(viewRef.current, interval, period)),
      openDaily: (anchor = null) => by(openDaily(viewRef.current, anchor)),
      pickType: (type, interval) => by(pickType(viewRef.current, type, interval)),
      restore: () => by(restoreView(viewRef.current)),
      reopen: () => by(reopenView(viewRef.current)),
      clearPeriod: () => by(clearPeriod(viewRef.current)),
    };
  }, [ticker]);
  return { ...view, ...change };
}
