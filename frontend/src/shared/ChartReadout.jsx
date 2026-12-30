import React from "react";
import { candleParts, inProgress } from "../lib/barText.js";
import { inProgressMark, toLastCandle } from "./intervalCopy.js";
import "./chartReadout.css";

/**
 * The line above the chart: the candle under the cursor, else the last one. `ohlc`: with
 * its open, high and low. `extra` parts, { key, text, tone }, follow it.
 */
export function CandleLine({ interval, bars, index, lang, note = null, ohlc = false, extra = [] }) {
  const at = index == null ? bars.length - 1 : index;
  const bar = bars[at];
  if (!bar) return null;
  const running = at === bars.length - 1 && inProgress(bar, interval, new Date());
  return (
    <p className="candle-line" data-testid="candle-line" data-date={bar.date}>
      {[...candleParts({ interval, bar, previous: at > 0 ? bars[at - 1].close : null, lang, ohlc }), ...extra.filter(Boolean)].map((part) => (
        <span key={part.key} className={`candle-line-${part.key} ${part.tone ? `is-${part.tone}` : ""}`}>{part.text}</span>
      ))}
      {running && <span className="candle-line-running">{inProgressMark(lang)}</span>}
      {note && <span className="candle-line-note" data-testid="last-trades">{note}</span>}
    </p>
  );
}

/** What lies over the plot's edges: the way back to the last candle, where the
 * history begins, older candles on their way, and a hint for a moment. */
export function ChartEdges({ away, onLast, start, loading, hint, lang }) {
  return (
    <>
      {(loading || start) && (
        <span className={`chart-edge-start ${loading ? "is-loading" : ""}`} data-testid={loading ? "chart-loading-older" : "chart-history-start"}
          role={loading ? "status" : undefined}>{loading || start}</span>
      )}
      {away && (
        <button type="button" className="chart-edge-last" data-testid="chart-to-last" onClick={onLast}>→ {toLastCandle(lang)}</button>
      )}
      {hint && <span className="chart-edge-hint" data-testid="chart-hint" role="status">{hint}</span>}
    </>
  );
}

/** A hint that leaves by itself: [text, show]. */
export function usePassingHint() {
  const [hint, setHint] = React.useState(null);
  const timer = React.useRef(0);
  React.useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = React.useCallback((text) => {
    window.clearTimeout(timer.current);
    setHint(text);
    timer.current = window.setTimeout(() => setHint(null), 3500);
  }, []);
  return [hint, show];
}
