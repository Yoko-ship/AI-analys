// The reader's drawings on the canvas: one series primitive for all of them, the one
// being made and its handles. It never touches the series or the price scale; a
// pointer that moves asks for a repaint only.
import { DOWN, UP, nearestInt } from "./lwCore.js";
import { PLAIN_SCALE, barIndex, hitDrawing, isPosition, magnetPrice, outline, timeAt } from "../lib/chartDrawings.js";

const FONT = "system-ui, -apple-system, sans-serif";
const FIB = ["#8a94a6", "#ee6a60", "#f59e0b", "#2fc584", "#14b8a6", "#3b82f6", "#8a94a6"];
/** How close to a candle's price, in pixels, the magnet takes hold. */
const MAGNET = 24;

export class DrawingsPrimitive {
  constructor() {
    this.state = null;        // what LwCanvas was given as `drawing`
    this.theme = null;
    this.times = [];          // of the candles on the canvas
    this.preview = null;      // a drawing as it is being moved
    this.cursor = null;       // the next point of a draft, { time, price }
    this.start = null;        // where a press that is being pulled began
    this.stroke = null;       // a brush stroke under way, in pixels
    this._chart = this._series = this._update = null;
    this._widths = new Map();
  }

  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._update = requestUpdate; }

  detached() { this._chart = this._series = this._update = null; }

  refresh() { this._update?.(); }

  /** The price pane, in the canvas's own pixels. */
  size() {
    return { width: this._chart?.timeScale().width() || 0, height: this._chart?.panes()[0]?.getHeight() || 0 };
  }

  _axis() {
    const ts = this._chart?.timeScale();
    const zero = this.times.length ? ts?.logicalToCoordinate(0) : null;
    return zero == null ? null : { zero, step: ts.logicalToCoordinate(1) - zero };
  }

  _scale() { return this.state?.scale || PLAIN_SCALE; }

  /** A point of a drawing in pixels, or null while there is nothing to measure it by. */
  spot(point, exact = false) {
    const axis = this._axis();
    const y = axis && this._series.priceToCoordinate(this._scale().toAxis(point.price));
    return y == null ? null : { x: axis.zero + barIndex(this.times, point.time, exact) * axis.step, y };
  }

  place({ x }) {
    const axis = this._axis();
    return axis ? (x - axis.zero) / axis.step : null;
  }

  price({ y }) {
    const value = this._series?.coordinateToPrice(y);
    return value == null ? null : this._scale().toPrice(value);
  }

  /** The candle and the price under a pixel; `exact` is between two candles. */
  point(spot, exact = false) {
    const place = this.place(spot), price = this.price(spot);
    if (place == null || !Number.isFinite(price)) return null;
    if (exact) return { time: timeAt(this.times, place), price: Number(price.toPrecision(9)) };
    const index = Math.max(0, Math.min(this.times.length - 1, nearestInt(place)));
    const reach = this.state?.magnet ? Math.abs(this.price({ y: spot.y - MAGNET }) - price) : -1;
    return { time: this.times[index], price: Number(magnetPrice(this.state?.bars?.[index], price, reach).toPrecision(9)) };
  }

  _shape(drawing) {
    const spots = drawing.points.map((point) => this.spot(point, drawing.tool === "brush"));
    if (spots.includes(null)) return null;
    return outline(drawing, spots, this.size(), this.state.say && { ...this.state.say, width: (text) => this._width(text) });
  }

  /** The finished drawings as they stand on screen, for a press to be measured against. */
  shapes() {
    if (!this._chart || !this.state || this.state.hidden) return [];
    return this.state.items.map((item) => {
      const drawing = this.preview?.id === item.id ? this.preview : item;
      return { id: item.id, drawing, shape: this._shape(drawing) };
    }).filter((one) => one.shape);
  }

  hitTest(x, y) {
    if (!this.state || this.state.tool) return null;
    const hit = hitDrawing(this.shapes(), { x, y }, 6, this.state.selected);
    return hit && { externalId: hit.id, zOrder: "top", cursorStyle: hit.handle == null ? "pointer" : "grab" };
  }

  _width(text) {
    if (!this._widths.has(text)) {
      this._ruler ||= document.createElement("canvas").getContext("2d");
      this._ruler.font = `600 14px ${FONT}`;
      if (this._widths.size > 300) this._widths.clear();
      this._widths.set(text, this._ruler.measureText(text).width);
    }
    return this._widths.get(text);
  }

  paneViews() {
    return [{ zOrder: () => "top", renderer: () => ({ draw: (target) => this._draw(target) }) }];
  }

  _draw(target) {
    if (!this._chart || !this.state || this.state.hidden || !this.theme) return;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      ctx.save();
      ctx.lineCap = ctx.lineJoin = "round";
      const { tool, draft, selected } = this.state;
      this.shapes().forEach(({ id, drawing, shape }) => this._paint(ctx, shape, id === selected, drawing));
      if (tool && tool !== "brush") {
        const points = [...(this.start ? [this.start] : draft), ...(this.cursor ? [this.cursor] : [])];
        // Text and signs have nothing to show before they are placed, nor has a position.
        if (points.length && !["text", "emoji", "long", "short"].includes(tool)) this._paintNew(ctx, { tool, points });
      }
      if (this.stroke?.length > 1) this._paint(ctx, outline({ tool: "brush", points: [] }, this.stroke, this.size()), false);
      ctx.restore();
    });
  }

  _paintNew(ctx, drawing) {
    const shape = this._shape(drawing);
    if (shape) this._paint(ctx, shape, true);
  }

  /** A drawing's own colour is all of it, but for the target and the stop of a position. */
  _tone(tone, drawing) {
    if (drawing?.color && !(tone && isPosition(drawing.tool))) return drawing.color;
    return tone === "up" ? UP : tone === "down" ? DOWN : tone?.startsWith("fib") ? FIB[Number(tone.slice(3))] : this.theme.accent;
  }

  _paint(ctx, shape, selected, drawing = null) {
    shape.fills.forEach(({ corners, tone }) => {
      ctx.globalAlpha = tone === "up" || tone === "down" ? 0.16 : 0.09;
      ctx.fillStyle = this._tone(tone, drawing);
      ctx.beginPath();
      corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.fill();
    });
    ctx.globalAlpha = 1;
    shape.lines.forEach(([x1, y1, x2, y2, look]) => {
      ctx.strokeStyle = this._tone(look?.tone, drawing);
      ctx.lineWidth = look?.thin ? 1 : selected ? 2.4 : 1.8;
      ctx.setLineDash(look?.dash || []);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    });
    ctx.setLineDash([]);
    shape.labels.forEach((label) => {
      ctx.font = `${label.strong || label.bare ? 600 : 500} ${label.size || 11}px ${FONT}`;
      ctx.textAlign = label.align || "left";
      ctx.textBaseline = label.base || "alphabetic";
      let { x } = label;
      if (label.inside) {
        const wide = ctx.measureText(label.text).width + 4, { width } = this.size();
        x = label.align === "center" ? Math.max(wide / 2, Math.min(width - wide / 2, x)) : Math.min(x, width - wide);
      }
      // The text is read over candles and lines: it brings its own ground.
      ctx.lineWidth = 3;
      ctx.strokeStyle = this.theme.panel;
      ctx.strokeText(label.text, x, label.y);
      ctx.fillStyle = label.tone || (label.bare && drawing?.color) ? this._tone(label.tone, drawing) : this.theme.text;
      ctx.fillText(label.text, x, label.y);
    });
    if (!selected) return;
    ctx.strokeStyle = this._tone(null, drawing);
    ctx.lineWidth = 1.5;
    if (shape.frame) {
      const [[left, top], , [right, bottom]] = shape.areas[0];
      ctx.strokeRect(left - 5, top - 3, right - left + 10, bottom - top + 6);
    }
    ctx.fillStyle = this.theme.panel;
    shape.handles.forEach(({ x, y }) => {
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  }
}
