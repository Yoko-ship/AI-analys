import React from "react";
import LwCanvas from "../../../charts/LwCanvas.jsx";
import { ChartDrawingTools, DrawingStatus, DrawingText } from "../../../shared/ChartDrawingTools.jsx";
import { useChartDrawings } from "../../../shared/useChartDrawings.js";
import { DRAWING_COLORS, DRAWING_KEYS } from "../chart/PriceChart.jsx";
import { chartAxis } from "../model/format.js";
import { mergeEvents } from "../model/events.js";
import { useLayers } from "../ui/Layers.jsx";
import { isSeen } from "../ui/motion.js";
import { useSim } from "./Context.jsx";
import { SimValues } from "./SimValues.jsx";
import { badgesOf, simSpec } from "./simSpec.js";
import { DRAWINGS } from "./useGame.js";

// Sixty days to begin with, and no more than these once there are more: then the oldest leave the view.
const MOST_IN_VIEW = 120, REOPENS_MS = 300;
const LETTER = { report: "reportLetter", dividend: "dividendLetter" };

/** E and Д on the days of reports and dividends; a press opens their card. */
function Badges({ badges, layout }) {
  const { copy, words, session, state: { card }, calendar, sim } = useSim();
  const placed = badges.map((event) => ({ event, x: layout.x(event.time) })).filter(({ x }) => x != null && x >= 0 && x <= layout.width);
  return (
    <div className="bt-events" role="group" aria-label={words.chart.events} style={{ top: `${layout.height - 28}px` }}>
      {mergeEvents(placed).map(({ x, events }) => {
        const [first] = events, days = [...new Set(events.map(({ day }) => day))], many = events.length > 1;
        const label = `${many ? `${copy.events.several}: ${events.length}` : copy.events[first.type]}, ${calendar.name(sim.start + first.day)}`;
        const open = Boolean(card?.held) && String(card.days) === String(days);
        return <button key={first.key} type="button" className={`bt-event-badge ${many ? "is-many" : `is-${first.type}`}`} style={{ left: `${x}px` }} aria-label={label} aria-expanded={open} data-events={events.length}
          onClick={() => (open ? session.closeCard() : session.showCard(days))}>{many ? events.length : copy.events[LETTER[first.type]]}</button>;
      })}
    </div>
  );
}

/** Candles up to today with the orders' lines, SMA 50, the RSI while an order needs it, and the reader's drawings (§6д, §6е). */
export function SimChart({ drawing, spotRef, children }) {
  const { game, sim, order, calendar, copy, words, lang } = useSim(), { phone } = useLayers();
  const asked = React.useMemo(() => ({ type: order.type, rsi: order.rsi }), [order.type, order.rsi]);
  const { spec, bars, first, paneHeight } = React.useMemo(() => simSpec({ sim, calendar, ticket: asked, copy, lang }), [sim, calendar, asked, copy, lang]);
  const times = React.useMemo(() => calendar.times.slice(first), [calendar, first]);
  const badges = React.useMemo(() => badgesOf(sim, calendar.times), [sim, calendar]);
  const axis = React.useMemo(() => calendar.axis || chartAxis(times, lang), [calendar, times, lang]);
  const drawn = React.useMemo(() => bars.map((bar, i) => ({ ...bar, time: times[i], date: new Date(times[i] * 1000).toISOString().slice(0, 10) })), [bars, times]);
  const drawings = useChartDrawings({ ticker: DRAWINGS, bars: drawn, view: game.id, lang, defaultMagnet: true, shortcuts: drawing ? DRAWING_KEYS : null, dateName: calendar.axis?.title || null });
  const { pick } = drawings, { layer } = drawings.canvas;
  React.useEffect(() => { if (!drawing) pick(null); }, [drawing, pick]);

  const stage = React.useRef(null);
  // Where the last candle's price stands on the screen, for what flies from it; null while it is out of sight.
  spotRef.current = (price) => {
    const box = stage.current?.querySelector(".lw-canvas-surface")?.getBoundingClientRect(), at = box && layer.current?.spot({ time: times.at(-1), price });
    if (!at) return null;
    const { width, height } = layer.current.size(), x = box.left + at.x, y = box.top + Math.max(0, Math.min(height, at.y));
    return at.x >= 0 && at.x <= width && isSeen({ left: x, right: x + 1, top: y, bottom: y + 1, width: 1 }) ? { x, y } : null;
  };

  const [hover, setHover] = React.useState(null), [zoomed, setZoomed] = React.useState(false), [resets, setResets] = React.useState(0);
  const reset = React.useCallback(() => setResets((n) => n + 1), []);
  // A chart made wider or narrower opens again on the last days, unless the reader has moved it.
  const moved = React.useRef(false), resizedAt = React.useRef(-Infinity), width = React.useRef(0);
  React.useEffect(() => {
    const watch = new ResizeObserver(([{ contentRect }]) => {
      const before = width.current;
      width.current = contentRect.width;
      if (!before || before === contentRect.width) return;
      resizedAt.current = performance.now();
      if (!moved.current) reset();
    });
    watch.observe(stage.current);
    return () => watch.disconnect();
  }, [reset]);
  const onRange = ({ changed }) => {
    if (changed && !moved.current && performance.now() - resizedAt.current < REOPENS_MS) return;
    moved.current = changed;
    setZoomed(changed);
  };
  const explore = React.useMemo(() => ({ wheel: "hover", onDefault: reset }), [reset]);
  const view = React.useMemo(() => ({ from: Math.max(0, bars.length - MOST_IN_VIEW), to: bars.length - 1 }), [bars.length]);
  return (
    <>
      <SimValues index={hover != null && hover < bars.length ? first + hover : null} />
      <div className="sim-stage" data-tour="sim-chart">
        <div className={`bt-stage cdt-frame ${phone ? "is-compact" : ""}`} ref={drawings.rootRef} {...drawings.attributes}>
          {drawing && <ChartDrawingTools drawings={drawings} compact={phone} lang={lang} shortcuts={DRAWING_KEYS} />}
          <div className="cdt-stage" ref={stage} data-testid="sim-chart" data-candles={bars.length} data-markers={spec.series[0].markers.length} data-lines={spec.series[0].lines.map(({ title }) => title).join()}>
            <LwCanvas spec={spec} height={(phone ? 280 : 380) + paneHeight} lang={lang} axis={axis} viewKey={game.id} initialView={view} resetToken={resets} followNewBars explore={explore} drawing={drawings.canvas} pan={!drawings.state.tool}
              aria-label={words.chart.label} onHover={(point) => setHover(point ? point.index : null)} onRange={onRange}
              overlay={badges.length ? (layout) => <Badges badges={badges} layout={layout} /> : null} />
            <DrawingStatus drawings={drawings} lang={lang} colors={DRAWING_COLORS} />
            <DrawingText drawings={drawings} lang={lang} />
            {children}
          </div>
        </div>
      </div>
      <div className="sim-under">
        <ul className="bt-legend">
          <li><i className="is-sma" />{words.chart.legend.sma}</li>
          {sim.quantity > 0 && <li><i className="is-average" />{words.chart.legend.average}</li>}
          {sim.orders.some(({ price }) => price > 0) && <><li><i className="is-take" />{words.chart.legend.up}</li><li><i className="is-stop" />{words.chart.legend.down}</li></>}
        </ul>
        {zoomed && <button type="button" className="bt-link is-accent" onClick={reset}>{copy.time.reset}</button>}
      </div>
    </>
  );
}
