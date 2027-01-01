import React from "react";
import LwCanvas from "../../../charts/LwCanvas.jsx";
import { ChartDrawingTools, DrawingStatus, DrawingText } from "../../../shared/ChartDrawingTools.jsx";
import { useChartDrawings } from "../../../shared/useChartDrawings.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { useLayers } from "../ui/Layers.jsx";
import { still } from "../ui/motion.js";
import { useHeight } from "../ui/useHeight.js";
import { eventsOn } from "../model/events.js";
import { Bounds } from "./Bounds.jsx";
import { useSharedCursor } from "./cursor.js";
import { EventBadges } from "./EventBadges.jsx";
import { leastHeight, panesIn, priceSpec } from "./priceSpec.js";
import { shownNow } from "./shown.js";

/** The eight colours of §6е and the keys of its tools, for the shared drawing tools. */
export const DRAWING_COLORS = ["#7c6cf0", "#3f8fe8", "#2aa876", "#e5605a", "#e0962a", "#d64f9a", "#2aa8a8", "#8a94a6"];
export const DRAWING_KEYS = { KeyT: "trend", KeyR: "ray", KeyH: "hline", KeyF: "fib", KeyM: "ruler" };

const isoTime = (time, minutes) => new Date(time * 1000).toISOString().slice(0, minutes ? 16 : 10);

/** Around a trade picked: this many candles at least, or so many times its own length. */
const TRADE_VIEW = { least: 34, times: 2.2 };
// The history before and after the test that is in view beside it.
const BESIDE = 0.03;

/** The candles from which to which a trade is looked at. */
export function viewOfTrade({ entryIndex, exitIndex }, offset, count) {
  const length = exitIndex - entryIndex + 1, wide = Math.min(count, Math.max(TRADE_VIEW.least, Math.ceil(length * TRADE_VIEW.times)));
  const from = Math.max(0, Math.min(count - wide, Math.floor(offset + (entryIndex + exitIndex - wide + 1) / 2)));
  return { from, to: from + wide - 1 };
}

/** Candles with the trades, the panes under them, the badges, the bounds of the test and the reader's own drawings. */
export function PriceChart({ onZoom, resetToken, onReset, drawing, controls }) {
  const { state, set, history, trades, trade, pickTrade, stepTrade, tradesShown, setTradesShown, cursor, copy, lang, userId, apiFetch } = useBacktest();
  const { phone } = useLayers();
  const minutes = Boolean(intervalMinutes(set.interval)), shown = shownNow(state), shownKey = shown.join(), selected = trades[trade] || null;
  const { spec, legend, panesHeight } = React.useMemo(() => priceSpec({ set, strategy: state.strategy, shown: shownKey.split(","), trades, tradesShown, selected, context: { history }, copy, lang }),
    [set, state.strategy, shownKey, trades, tradesShown, selected, history, copy, lang]);
  const { all, offset } = set, count = set.bars.length;
  const events = React.useMemo(() => eventsOn(history, all, { reports: shownKey.includes("reports"), dividends: shownKey.includes("dividends") }), [history, all, shownKey]);
  const viewKey = `${state.ticker}|${set.interval}|${set.period}`;
  const bars = React.useMemo(() => all.map((bar) => ({ ...bar, date: isoTime(bar.time, minutes) })), [all, minutes]);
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

  const onRange = ({ changed }) => onZoom(changed);
  const crosshair = React.useRef(null);
  useSharedCursor(cursor, crosshair, "price");
  // The trade picked fills the chart, whichever way it was picked.
  const focus = React.useMemo(() => { if (!selected) return null; const { from, to } = viewOfTrade(selected, offset, all.length); return { from: all[from].time, to: all[to].time }; }, [selected, offset, all]);
  const pressed = ({ index }) => {
    if (drawings.state.tool || !tradesShown) return;
    const at = index - offset, found = trades.findIndex(({ entryIndex, exitIndex }) => at >= entryIndex && at <= exitIndex);
    if (found >= 0) pickTrade(found, "chart");
  };
  // The arrows go through the trades while the chart has the focus; without any they move it.
  const onArrow = (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by || !trades.length || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || drawings.state.tool || !event.target.matches(".lw-canvas")) return;
    event.preventDefault();
    event.stopPropagation();
    stepTrade(by);
  };

  const [fit, room] = useHeight(!phone);
  const height = phone ? 300 + panesHeight : room;
  // Another height of the chart is not another calculation.
  const sized = React.useMemo(() => (phone || !room ? spec : { ...spec, panes: panesIn(spec.panes, room) }), [spec, phone, room]);
  const explore = React.useMemo(() => ({ wheel: "hover", onDefault: onReset, controls }), [onReset, controls]);
  const view = React.useMemo(() => {
    const beside = Math.max(2, Math.ceil(count * BESIDE)), end = offset + count - 1;
    return { from: Math.max(0, offset - beside), to: Math.min(all.length - 1, end + beside) };
  }, [offset, count, all.length]);
  return (
    <div className="bt-chart-body" data-tour="chart">
      {(legend.length > 0 || trades.length > 0) && <div className="bt-chart-keys">
        {trades.length > 0 && <button type="button" className="bt-eye" aria-pressed={tradesShown} onClick={() => setTradesShown(!tradesShown)} data-testid="bt-trades-shown"><Icon name={tradesShown ? "eye" : "eye-off"} size={15} />{copy.report.trades}</button>}
        {legend.length > 0 && <ul className="bt-legend">{legend.map(({ name, color }) => <li key={name}><i style={{ background: color }} />{name}</li>)}</ul>}
      </div>}
      <div className={`bt-chart-fit ${phone ? "is-phone" : ""}`} ref={fit} style={panesHeight && !phone ? { minHeight: `${leastHeight(spec.panes)}px` } : undefined}>
        <div className={`bt-stage cdt-frame ${phone ? "is-compact" : ""}`} ref={drawings.rootRef} {...drawings.attributes}>
          {drawing && <ChartDrawingTools drawings={drawings} compact={phone} lang={lang} shortcuts={DRAWING_KEYS} />}
          <div className="cdt-stage" ref={stage} data-testid="bt-chart" data-markers={spec.series[0].markers.length} data-boxes={spec.series[0].boxes.length} data-selected={selected ? trade + 1 : undefined} onKeyDownCapture={onArrow}>
            {height && <LwCanvas spec={sized} height={height} lang={lang} viewKey={viewKey} initialView={view} resetToken={resetToken} focus={focus} explore={explore} drawing={drawings.canvas} pan={!drawings.state.tool}
              aria-label={copy.chart.label(state.ticker)} cursor={crosshair} onHover={(point) => cursor.set(point ? point.time : null, "price")} onRange={onRange} onClick={pressed}
              overlay={(layout) => <><Bounds layout={layout} />{events.length > 0 && <EventBadges events={events} layout={layout} logo={!panesHeight} />}</>} />}
            <DrawingStatus drawings={drawings} lang={lang} colors={DRAWING_COLORS} />
            <DrawingText drawings={drawings} lang={lang} />
          </div>
        </div>
      </div>
    </div>
  );
}
