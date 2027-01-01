import { nearestInt } from "./lwCore.js";

/**
 * Columns that end where the scale does, for series whose `top` is below their highest value
 * (LwCanvas.jsx). The library's own histogram would run on to the edge of the pane, over its
 * name, and look like one that fits. Here a column too high stops at the top of the scale with
 * an arrow over it: there is more. The value under the crosshair is the true one.
 * data: [{ time, value, color, mark }], `mark` the colour of the arrow.
 */
const ARROW = { width: 7, height: 5, gap: 3, apart: 9 };

/** Left edge and width of a column in the canvas's own pixels: side by side, a gap between where there is room. */
export function columnSpan(x, spacing, ratio) {
  const left = nearestInt((x - spacing / 2) * ratio), right = nearestInt((x + spacing / 2) * ratio);
  const gap = Math.ceil(spacing * ratio) <= 1 ? 0 : Math.max(1, Math.floor(ratio));
  return { left, width: Math.max(1, right - left - gap) };
}

export class CutColumns {
  /** `room`: the part of the pane left free over the scale. */
  constructor(room) { this._room = room; this._data = null; }

  priceValueBuilder({ value }) { return [0, value]; }

  isWhitespace({ value }) { return value == null; }

  defaultOptions() { return { color: "#8a94a6" }; }

  update(data) { this._data = data; }

  renderer() { return { draw: (target, toY) => this._draw(target, toY) }; }

  _draw(target, toY) {
    const { bars, visibleRange, barSpacing } = this._data || {};
    if (!visibleRange) return;
    target.useBitmapCoordinateSpace(({ context: ctx, mediaSize, horizontalPixelRatio: across, verticalPixelRatio: down }) => {
      const limit = mediaSize.height * this._room, base = nearestInt(toY(0) * down), marks = [];
      for (let i = visibleRange.from; i < visibleRange.to; i += 1) {
        const { x, barColor: color, originalData: { value, mark } } = bars[i], y = toY(value);   // the library takes `color` out of the data
        if (y == null || !(value > 0)) continue;
        const { left, width } = columnSpan(x, barSpacing, across), top = Math.min(base - 1, nearestInt(Math.max(y, limit) * down));
        ctx.fillStyle = color;
        ctx.fillRect(left, top, width, base - top);
        // Arrows that would touch are one. A pixel is rounding, not a cut.
        if (y < limit - 1 && !(x - marks.at(-1)?.x < ARROW.apart)) marks.push({ x, color: mark || color });
      }
      for (const { x, color } of marks) {
        const foot = (limit - ARROW.gap) * down, middle = x * across, half = (ARROW.width / 2) * across;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(middle - half, foot);
        ctx.lineTo(middle, foot - ARROW.height * down);
        ctx.lineTo(middle + half, foot);
        ctx.fill();
      }
    });
  }
}
