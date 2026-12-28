// Presses that draw. With a tool picked they are its points; without one they take
// hold of a drawing under the pointer, and everything else stays the chart's own.
import { readChartTheme } from "./lwCore.js";
import { DrawingsPrimitive } from "./drawingsPrimitive.js";
import { TOOLS, hitDrawing, isPosition, moveDrawing, moveHandle, simplify, timeAt } from "../lib/chartDrawings.js";

const away = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * `el` holds the canvas; `pointIn(clientX, clientY)` gives its own pixels, the page's
 * zoom taken out. What is drawn and whom to tell comes with `update(drawing)`:
 * { items, tool, draft, ruler, selected, hidden, magnet, bars, scale, say, layer,
 *   onPoint, onStroke, onSelect, onChange, onText, onEdit }, or null for none.
 */
export function drawingLayer(el, { pointIn }) {
  const primitive = new DrawingsPrimitive();
  let press = null, touched = false;

  const inside = ({ x, y }) => {
    const { width, height } = primitive.size();
    return x >= 0 && y >= 0 && x <= width && y <= height;
  };
  const held = (spot) => {
    const { width, height } = primitive.size();
    return { x: Math.max(0, Math.min(width, spot.x)), y: Math.max(0, Math.min(height, spot.y)) };
  };
  const spotOf = (event) => held(pointIn(event.clientX, event.clientY));
  const find = (event, spot) => hitDrawing(primitive.shapes(), spot, event.pointerType === "touch" ? 14 : 6, primitive.state.selected);
  const forget = () => {
    press = null;
    primitive.preview = primitive.start = primitive.cursor = primitive.stroke = null;
    primitive.refresh();
  };
  const holds = () => press && press.kind !== "tap";

  /** How far a new position reaches: a fifth of the view to the right, a tenth of its height up. */
  const reachOf = (spot) => {
    const { width, height } = primitive.size();
    const place = Math.min(primitive.times.length - 1, Math.floor(primitive.place({ x: spot.x + width * 0.2 })));
    return { time: timeAt(primitive.times, Math.max(0, place)), step: Math.abs(primitive.price({ y: spot.y - height * 0.1 }) - primitive.price(spot)) };
  };

  const moved = (spot) => {
    const { drawing, hit, from } = press;
    if (hit.handle != null) {
      const to = primitive.point(spot);
      return to && moveHandle(drawing, hit.handle, to);
    }
    const bars = primitive.place(spot) - primitive.place(from);
    return moveDrawing(drawing, { bars: drawing.tool === "brush" ? bars : Math.floor(bars + 0.5), price: primitive.price(spot) - primitive.price(from) }, primitive.times);
  };

  const onDown = (event) => {
    const { state } = primitive;
    touched = false;
    if (!event.isPrimary) { if (press) forget(); return; }          // a second finger: a pinch
    if (!state || state.disabled || (event.pointerType === "mouse" && event.button !== 0)) return;
    const raw = pointIn(event.clientX, event.clientY);
    if (!primitive.times.length || !inside(raw)) return;
    if (state.tool) {
      press = { kind: "tool", from: raw };
      if (state.tool === "brush") primitive.stroke = [raw];
    } else {
      const hit = find(event, raw);
      // A finger takes hold of what is selected already; otherwise it browses the history.
      const grabs = hit && (event.pointerType !== "touch" || hit.id === state.selected);
      press = { kind: grabs ? "move" : "tap", hit, from: raw, drawing: grabs && state.items.find((item) => item.id === hit.id) };
    }
    touched = holds() && event.pointerType === "touch";
    if (holds() || press.hit) el.parentElement?.focus?.({ preventScroll: true });
  };

  const onMove = (event) => {
    const { state } = primitive;
    if (!state || state.disabled || !event.isPrimary) return;
    if (!press) {
      if (!state.tool || event.pointerType === "touch") return;
      const raw = pointIn(event.clientX, event.clientY);
      primitive.cursor = el.contains(event.target) && inside(raw) ? primitive.point(raw) : null;
      primitive.refresh();
      return;
    }
    const spot = spotOf(event);
    if (press.kind === "tap") return;
    if (press.kind === "move") {
      if (!press.moved && away(spot, press.from) <= 3) return;
      press.moved = true;
      primitive.preview = moved(spot);
    } else if (state.tool === "brush") {
      const steps = event.getCoalescedEvents?.() || [];
      primitive.stroke.push(...(steps.length ? steps.map(spotOf) : [spot]));
    } else {
      // Pressed and pulled: the first point stays where the press began.
      if (!state.draft.length && TOOLS[state.tool].points === 2 && away(spot, press.from) > 6) primitive.start ||= primitive.point(press.from);
      primitive.cursor = primitive.point(spot);
    }
    primitive.refresh();
  };

  const onUp = (event) => {
    if (!press || !event.isPrimary) return;
    const { state } = primitive, { kind, hit, from } = press, spot = spotOf(event);
    if (kind === "tap") {
      press = null;
      if (away(spot, from) <= 6) state.onSelect(hit?.id || null);
      return;
    }
    if (kind === "move") {
      const next = press.moved && moved(spot);
      press = null;
      if (next) state.onChange(next); else { primitive.preview = null; state.onSelect(hit.id); }
      return;
    }
    if (state.tool === "brush") {
      const points = simplify(primitive.stroke, 0.7).map((one) => primitive.point(one, true));
      forget();
      if (points.length > 1 && points.every(Boolean)) state.onStroke(points);
      return;
    }
    const point = primitive.point(spot), { start } = primitive;
    forget();
    if (!point) return;
    if (state.tool === "text") state.onText({ point, ...spot });
    else {
      if (start) state.onPoint(start);
      state.onPoint(point, isPosition(state.tool) ? reachOf(spot) : undefined);
    }
  };

  // The library listens to the mouse and touch events that follow: it must not see
  // a press that is already spoken for, or it would pan under it.
  const stopPress = (event) => { if (holds()) event.stopPropagation(); };
  const stopTouch = (event) => { if (holds() && event.touches.length === 1) event.stopPropagation(); };
  const onTouchMove = (event) => {
    if (!holds() || event.touches.length !== 1) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  };
  // No click of its own after the finger: it would take the focus from a text field.
  const onTouchEnd = (event) => {
    if (!touched) return;
    touched = false;
    if (event.cancelable) event.preventDefault();
  };
  const onDouble = (event) => {
    const { state } = primitive;
    if (!state || state.disabled || state.tool) return;
    const spot = pointIn(event.clientX, event.clientY);
    const hit = inside(spot) && find(event, spot);
    if (!hit) return;
    event.stopPropagation();
    if (state.items.find((item) => item.id === hit.id)?.tool === "text") state.onEdit(hit.id);
  };

  const own = [["pointerdown", onDown], ["mousedown", stopPress], ["touchstart", stopTouch, { passive: true }],
    ["touchmove", onTouchMove, { passive: false }], ["touchend", onTouchEnd, { passive: false }], ["dblclick", onDouble]];
  const wide = [["pointermove", onMove], ["pointerup", onUp], ["pointercancel", () => { if (press) forget(); }]];
  own.forEach(([name, run, options]) => el.addEventListener(name, run, { capture: true, ...options }));
  wide.forEach(([name, run]) => window.addEventListener(name, run));

  return {
    /** Puts the drawings on the series just built, whose candles stand at `times`. */
    attach(series, times) {
      primitive.times = times;
      series.attachPrimitive(primitive);
      return () => series.detachPrimitive(primitive);
    },
    update(drawing) {
      const before = primitive.state;
      primitive.state = drawing;
      primitive.theme = readChartTheme();
      if (drawing?.layer) drawing.layer.current = primitive;
      if (!press || drawing?.tool !== before?.tool || drawing?.disabled) forget(); else primitive.refresh();
    },
    dispose() {
      own.forEach(([name, run]) => el.removeEventListener(name, run, { capture: true }));
      wide.forEach(([name, run]) => window.removeEventListener(name, run));
    },
  };
}
