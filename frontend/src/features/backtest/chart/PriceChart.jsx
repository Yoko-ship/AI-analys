import React from "react";
import LwCanvas from "../../../charts/LwCanvas.jsx";
import { ChartDrawingTools, DrawingStatus, DrawingText } from "../../../shared/ChartDrawingTools.jsx";
import { useChartDrawings } from "../../../shared/useChartDrawings.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { useLayers } from "../ui/Layers.jsx";
import { still } from "../ui/motion.js";
import { chartAxis } from "../model/format.js";
import { eventsOn } from "../model/events.js";
import { EventBadges } from "./EventBadges.jsx";
import { priceSpec } from "./priceSpec.js";
import { shownNow } from "./shown.js";

/** The eight colours of §6е and the keys of its tools, for the shared drawing tools. */
const REOPENS_MS = 300;
export const DRAWING_COLORS = ["#7c6cf0", "#3f8fe8", "#2aa876", "#e5605a", "#e0962a", "#d64f9a", "#2aa8a8", "#8a94a6"];
export const DRAWING_KEYS = { KeyT: "trend", KeyR: "ray", KeyH: "hline", KeyF: "fib", KeyM: "ruler" };

const NO_TRADES = [];
const isoTime = (time, minutes) => new Date(time * 1000).toISOString().slice(0, minutes ? 16 : 10);

/** Candles with the trades, the panes under them, the badges and the reader's own drawings. */
export function PriceChart({ onHover, onZoom, resetToken, onReset, drawing }) {
  const { state, set, history, outcome, copy, lang, userId, apiFetch } = useBacktest();
  const { phone } = useLayers();
  const minutes = Boolean(intervalMinutes(set.interval)), shown = shownNow(state), shownKey = shown.join();
  const trades = outcome.result?.trades || NO_TRADES;
  const { spec, legend, panesHeight } = React.useMemo(() => priceSpec({ set, strategy: state.strategy, shown: shownKey.split(","), trades, context: { history }, copy, lang }),
    [set, state.strategy, shownKey, trades, history, copy, lang]);
  const events = React.useMemo(() => eventsOn(history, set.bars, { reports: shownKey.includes("reports"), dividends: shownKey.includes("dividends") }), [history, set.bars, shownKey]);
  const viewKey = `${state.ticker}|${set.interval}|${set.period}`;
  const bars = React.useMemo(() => set.bars.map((bar) => ({ ...bar, date: isoTime(bar.time, minutes) })), [set.bars, minutes]);
  const axis = React.useMemo(() => chartAxis(set.bars.map((bar) => bar.time), lang, { hours: minutes }), [set.bars, lang, minutes]);
  const drawings = useChartDrawings({ ticker: state.ticker, adjustments: history.adjustments, bars, view: viewKey, lang,
    defaultMagnet: true, shortcuts: drawing ? DRAWING_KEYS : null, signedIn: Boolean(userId), apiFetch });
  const { pick, rootRef } = drawings;
  React.useEffect(() => {
    if (!drawing) pick(null);
    // The tools take the focus from their button, and with it the keys T, R, H, F, M.
    else if (document.activeElement?.matches("[data-testid=bt-draw]")) rootRef.current?.querySelector(".cdt-btn")?.focus({ preventScroll: true });
  }, [drawing, pick, rootRef]);

  // A new interval or period comes into focus; the first chart is simply there.
  const stage = React.useRef(null), seen = React.useRef(viewKey);
  React.useEffect(() => {
    if (seen.current === viewKey) return;
    seen.current = viewKey;
    if (!still()) stage.current?.animate([{ opacity: .2, transform: "scaleX(.98)", filter: "blur(3px)" }, { opacity: 1, transform: "none", filter: "none" }], { duration: 360, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, [viewKey]);

  // A chart made wider or narrower keeps its candles only roughly: a view nobody has moved is
  // opened again, so that «Сбросить масштаб» answers to the reader alone.
  const size = React.useRef({ width: 0, until: 0 }), moved = React.useRef(false);
  React.useEffect(() => {
    const watch = new ResizeObserver(([{ contentRect: { width } }]) => {
      if (!size.current.width || size.current.width === width) { size.current.width = width; return; }
      size.current = { width, until: performance.now() + REOPENS_MS };
      if (!moved.current) onReset();
    });
    watch.observe(stage.current);
    return () => watch.disconnect();
  }, [onReset]);
  const onRange = ({ changed }) => {
    const resizing = Math.abs(stage.current?.clientWidth - size.current.width) > 1 || performance.now() < size.current.until;
    if (changed && !moved.current && resizing) return;
    moved.current = changed;
    onZoom(changed);
  };

  const height = (phone ? 300 : 380) + panesHeight;
  const explore = React.useMemo(() => ({ wheel: "hover", onDefault: onReset }), [onReset]);
  const view = React.useMemo(() => ({ from: 0, to: set.bars.length - 1 }), [set.bars.length]);
  return (
    <>
      <div className={`bt-stage cdt-frame ${phone ? "is-compact" : ""}`} ref={drawings.rootRef} {...drawings.attributes}>
        {drawing && <ChartDrawingTools drawings={drawings} compact={phone} lang={lang} shortcuts={DRAWING_KEYS} />}
        <div className="cdt-stage" ref={stage} data-testid="bt-chart" data-markers={spec.series[0].markers.length}>
          <LwCanvas spec={spec} height={height} lang={lang} axis={axis} viewKey={viewKey} initialView={view} resetToken={resetToken} explore={explore} drawing={drawings.canvas} pan={!drawings.state.tool}
            aria-label={copy.chart.label(state.ticker)} onHover={(point) => onHover(point ? point.index : null)} onRange={onRange}
            overlay={events.length ? (layout) => <EventBadges events={events} layout={layout} /> : null} />
          <DrawingStatus drawings={drawings} lang={lang} colors={DRAWING_COLORS} />
          <DrawingText drawings={drawings} lang={lang} />
        </div>
      </div>
      {legend.length > 0 && <ul className="bt-legend">{legend.map(({ name, color }) => <li key={name}><i style={{ background: color }} />{name}</li>)}</ul>}
    </>
  );
}
