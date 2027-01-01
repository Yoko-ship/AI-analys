// The words beside the arrows of trades. The library writes each at its own arrow, so those of
// neighbouring candles lie on one another and on the arrows; here they are set apart by height at every drawing,
// by the distance on the screen, and come back to their arrows when the chart is zoomed in.
const LINE = 14, GAP = 6;
// The library's own arrow (its shapeSize and shapeMargin): the words begin where it ends.
const odd = (value) => { const whole = Math.ceil(value); return whole % 2 ? whole : whole + 1; };
const arrowOf = (spacing) => Math.min(Math.max(spacing, 12), 30);
const arrowHeight = (spacing) => odd(arrowOf(spacing)) + 1;
const arrowMargin = (spacing) => Math.max(odd(arrowOf(spacing) * 0.1), 3);

/**
 * [{ x, y, width, up }] with `y` moved away from the bar, or towards it when there is no room, until none covers
 * another or one of `arrows` ([{ x, y, width, height }]). Where that cannot be, only the words keep off one another.
 */
export function placeLabels(labels, { height, line = LINE, arrows = [] }) {
  const placed = [], clear = (x, y, width) => (other) => Math.abs(other.x - x) >= (other.width + width) / 2 || Math.abs(other.y - y) >= (other.height + line) / 2;
  const inside = (y) => y >= line / 2 && y <= height - line / 2;
  for (const label of [...labels].sort((a, b) => a.x - b.x)) {
    const away = label.up ? -line : line, start = Math.max(line / 2, Math.min(height - line / 2, label.y));
    let y = start;
    for (const [step, taken] of [[away, [...placed, ...arrows]], [-away, [...placed, ...arrows]], [away, placed], [-away, placed]]) {
      for (y = start; inside(y) && !taken.every(clear(label.x, y, label.width)); y += step);
      if (inside(y)) break;
    }
    placed.push({ ...label, height: line, y: inside(y) ? y : start });
  }
  return placed;
}

const PAD = 5;

/**
 * Draws the text of `markers`; their arrows are the library's. `data` is the series' own candles.
 * `outlined`: each in a frame of its colour over `surface`; with more than `most` of them in view none is drawn.
 */
export class MarkerLabelsPrimitive {
  constructor(markers, data, { outlined = false, most = Infinity, surface = null } = {}) {
    this._look = { outlined, most, surface };
    const bars = new Map(data.map((bar) => [bar.time, bar])), stacked = new Map();
    this._marks = markers.flatMap(({ time, text, color, position }) => {
      const up = position !== "belowBar", key = `${time} ${up}`, below = stacked.get(key) || 0, bar = bars.get(time);
      // Several arrows on one candle stand on each other.
      stacked.set(key, below + 1);
      return bar ? [{ time, text, color, up, below, price: up ? bar.high : bar.low }] : [];
    });
  }

  attached({ chart, series, requestUpdate }) { this._chart = chart; this._series = series; this._redraw = requestUpdate; }

  detached() { this._chart = this._series = this._redraw = null; }

  /** Another background for the framed ones, with the theme. */
  setSurface(surface) { this._look = { ...this._look, surface }; this._redraw?.(); }

  paneViews() { return [{ zOrder: () => "top", renderer: () => ({ draw: (target) => this._draw(target) }) }]; }

  _draw(target) {
    if (!this._chart || !this._marks.length) return;
    const scale = this._chart.timeScale(), { barSpacing } = scale.options(), { fontSize, fontFamily } = this._chart.options().layout;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const { outlined, most, surface } = this._look, line = outlined ? LINE + 4 : LINE;
      ctx.save();
      ctx.font = `${fontSize}px ${fontFamily}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const tall = arrowHeight(barSpacing), step = tall + arrowMargin(barSpacing), labels = [], arrows = [];
      for (const mark of this._marks) {
        const x = scale.timeToCoordinate(mark.time), edge = this._series.priceToCoordinate(mark.price), width = mark.text ? ctx.measureText(mark.text).width + (outlined ? 2 * PAD + 2 : GAP) : tall;
        if (x == null || edge == null || x < -width / 2 || x > mediaSize.width + width / 2) continue;
        const from = (distance) => mark.up ? edge - distance : edge + distance, home = from((mark.below + 1) * step + line / 2);
        arrows.push({ x, y: from((mark.below + 1) * step - tall / 2), width: tall, height: tall });
        if (mark.text) labels.push({ ...mark, x, y: home, home, width });
      }
      if (labels.length > most) labels.length = 0;
      // A framed one is drawn whole: at the edge of the plot it stands a little aside.
      if (outlined) for (const label of labels) label.x = Math.max(label.width / 2, Math.min(mediaSize.width - label.width / 2, label.x));
      for (const { x, y, home, width, text, color } of placeLabels(labels, { height: mediaSize.height, arrows, line })) {
        ctx.fillStyle = ctx.strokeStyle = color;
        // A thread to its arrow from one that has been moved.
        if (Math.abs(y - home) > line) {
          ctx.globalAlpha = 0.35;
          ctx.beginPath();
          ctx.moveTo(x, y + (y < home ? line / 2 : -line / 2));
          ctx.lineTo(x, home);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        if (outlined) {
          ctx.beginPath();
          ctx.roundRect(x - width / 2 + 1, y - LINE / 2 - 1, width - 2, LINE + 2, 4);
          if (surface) { ctx.fillStyle = surface; ctx.fill(); }
          ctx.stroke();
          ctx.fillStyle = color;
        }
        ctx.fillText(text, x, y);
      }
      ctx.restore();
    });
  }
}
