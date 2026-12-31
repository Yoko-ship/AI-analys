import React from "react";
import LwCanvas from "../../../charts/LwCanvas.jsx";
import { ChartDrawingTools, DrawingStatus, DrawingText } from "../../../shared/ChartDrawingTools.jsx";
import { useChartDrawings } from "../../../shared/useChartDrawings.js";
import { DRAWING_COLORS, DRAWING_KEYS, viewOfTrade } from "../chart/PriceChart.jsx";
import { mergeEvents, overLogo } from "../model/events.js";
import { useLayers } from "../ui/Layers.jsx";
import { isSeen } from "../ui/motion.js";
import { useHeight } from "../ui/useHeight.js";
import { useSim } from "./Context.jsx";
import { SimValues } from "./SimValues.jsx";
import { badgesOf, simSpec } from "./simSpec.js";
import { DRAWINGS } from "./useGame.js";

// Sixty days to begin with, and no more than these once there are more: then the oldest leave the view.
const MOST_IN_VIEW = 120, REOPENS_MS = 300;
// The field after today is empty: what comes there is not known, and the card of the day stands in it.
const AHEAD = 0.12, LEAST_PRICE = 190;
const LETTER = { report: "reportLetter", dividend: "dividendLetter" };

/** E and Д on the days of reports and dividends; a press opens their card. */
function Badges({ badges, layout, logo }) {
  const { copy, words, session, state: { card }, calendar, sim } = useSim();
  const placed = badges.map((event) => ({ event, x: layout.x(event.time) })).filter(({ x }) => x != null && x >= 0 && x <= layout.width);
  return (
    <div className="bt-events" role="group" aria-label={words.chart.events} style={{ top: `${layout.height - 28}px` }}>
      {mergeEvents(placed).map(({ x, events }) => {
        const [first] = events, days = [...new Set(events.map(({ day }) => day))], many = events.length > 1;
        const label = `${many ? `${copy.events.several}: ${events.length}` : copy.events[first.type]}, ${calendar.name(sim.start + first.day)}`;
        const open = Boolean(card?.held) && String(card.days) === String(days);
        return <button key={first.key} type="button" className={`bt-event-badge ${many ? "is-many" : `is-${first.type}`} ${logo && overLogo(x) ? "is-raised" : ""}`} style={{ left: `${x}px` }} aria-label={label} aria-expanded={open} data-events={events.length}
          onClick={() => (open ? session.closeCard() : session.showCard(days))}>{many ? events.length : copy.events[LETTER[first.type]]}</button>;
      })}
    </div>
  );
}

/** Where the game began and where it is now. */
function Marks({ layout, start, today }) {
  const { words } = useSim(), at = (time) => { const x = layout.x(time); return x != null && x >= 0 && x <= layout.width ? x : null; }, from = at(start), now = at(today);
  return (
    <div className="sim-marks" style={{ width: `${layout.width}px`, height: `${layout.height}px` }} aria-hidden="true">
      {from != null && <span className="sim-mark is-start" style={{ left: `${from}px` }} data-testid="sim-mark-start"><small>{words.chart.start}</small></span>}
      {now != null && <span className="sim-mark is-today" style={{ left: `${now}px` }} data-testid="sim-mark-today" />}
    </div>
  );
}

/** Candles up to today with the orders' lines, SMA 50, the RSI while an order needs it, and the reader's drawings (§6д, §6е). */
export function SimChart({ drawing, spotRef, children }) {
  const { game, sim, order, calendar, seen, copy, words, lang } = useSim(), { phone } = useLayers();
  const asked = React.useMemo(() => ({ type: order.type, rsi: order.rsi }), [order.type, order.rsi]);
  const { spec, bars, first, paneHeight } = React.useMemo(() => simSpec({ sim, calendar, ticket: asked, copy, lang }), [sim, calendar, asked, copy, lang]);
  const times = React.useMemo(() => calendar.times.slice(first), [calendar, first]);
  const badges = React.useMemo(() => badgesOf(sim, calendar.times), [sim, calendar]);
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
  const explore = React.useMemo(() => ({ wheel: "hover", onDefault: reset, room: AHEAD }), [reset]);
  const view = React.useMemo(() => ({ from: Math.max(0, bars.length - MOST_IN_VIEW), to: bars.length - 1 }), [bars.length]);
  // A row of the trades pressed: its days, with some around them.
  const focus = React.useMemo(() => {
    if (!seen) return null;
    const { from, to } = viewOfTrade({ entryIndex: sim.start + seen.from - first, exitIndex: sim.start + seen.to - first }, 0, times.length);
    return { from: times[from], to: times[to] };
  }, [seen]); // eslint-disable-line react-hooks/exhaustive-deps -- once a press: days that come later do not bring the view back
  const [fit, room] = useHeight(!phone), height = phone ? 280 + paneHeight : room;
  return (
    <>
      <div className="bt-values-row"><SimValues index={hover != null && hover < bars.length ? first + hover : null} />{zoomed && <button type="button" className="bt-link is-accent" onClick={reset} data-testid="sim-reset">{copy.time.reset}</button>}</div>
      {phone && children}
      <div className={`sim-stage bt-chart-fit ${phone ? "is-phone" : ""}`} data-tour="sim-chart" ref={fit} style={paneHeight && !phone ? { minHeight: `${LEAST_PRICE + paneHeight}px` } : undefined}>
        <div className={`bt-stage cdt-frame ${phone ? "is-compact" : ""}`} ref={drawings.rootRef} {...drawings.attributes}>
          {drawing && <ChartDrawingTools drawings={drawings} compact={phone} lang={lang} shortcuts={DRAWING_KEYS} />}
          <div className="cdt-stage" ref={stage} data-testid="sim-chart" data-candles={bars.length} data-markers={spec.series[0].markers.length} data-lines={spec.series[0].lines.map(({ title }) => title).join()}>
            {height && <LwCanvas spec={spec} height={height} focus={focus} lang={lang} axis={calendar.axis || null} viewKey={game.id} initialView={view} resetToken={resets} followNewBars explore={explore} drawing={drawings.canvas} pan={!drawings.state.tool}
              aria-label={words.chart.label} onHover={(point) => setHover(point ? point.index : null)} onRange={onRange}
              overlay={(layout) => <><Marks layout={layout} start={calendar.times[sim.start]} today={times.at(-1)} />{badges.length > 0 && <Badges badges={badges} layout={layout} logo={!paneHeight} />}</>} />}
            <DrawingStatus drawings={drawings} lang={lang} colors={DRAWING_COLORS} />
            <DrawingText drawings={drawings} lang={lang} />
            {!phone && children}
          </div>
        </div>
      </div>
    </>
  );
}
