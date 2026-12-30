// What a reader draws on a price chart: the tools, their arithmetic, undo and the
// store. Kept for every security apart, like its view (chartView.js), and shared by
// the company chart and the extended one. Nothing here draws.
//
// A drawing is { id, tool, points: [{ time, price }], splits, text?, color? }. The time is
// that of a candle and the price is in сум, never a bar's number or a percent: bars
// are renumbered when older ones arrive, and the axis changes with a comparison.

/** `points` is how many presses a tool takes, `stored` how many it keeps. */
export const TOOLS = {
  trend: { points: 2 }, ray: { points: 2 }, extended: { points: 2 }, hline: { points: 1 }, vline: { points: 1 },
  channel: { points: 3 }, rect: { points: 2 }, fib: { points: 2 }, xabcd: { points: 5 },
  long: { points: 1, stored: 3 }, short: { points: 1, stored: 3 }, brush: { points: 0 },
  text: { points: 1 }, emoji: { points: 1 }, ruler: { points: 2 },
};
export const EMOJI = ["🚀", "🔥", "👍", "👎", "⚠️", "❗", "❓", "✅", "❌", "💰", "🎯", "👀"];
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const DRAWINGS_MAX = 100;
export const BRUSH_MAX = 400;
export const TEXT_MAX = 80;
/** A drawing without a colour of its own has the first one: the site's accent. */
export const COLORS = ["#7c6cf0", "#e0962a", "#2aa876", "#e5605a", "#8a94a6"];
const STEPS_MAX = 50;
const DAY = 86400;
// The narrowest a position is drawn: one opened on the last candle has no width yet.
const POSITION_WIDTH = 90;
const EMOJI_SIZE = 26;
export const TEXT_SIZE = 14;

export const isPosition = (tool) => tool === "long" || tool === "short";
const cleanText = (text) => [...String(text ?? "").replace(/\s+/g, " ").trim()].slice(0, TEXT_MAX).join("").trim();
// Products of prices and ratios carry a binary tail nobody drew.
const tidy = (value) => Number(value.toPrecision(12));

// ── Where a date stands among the candles on screen ─────────────────────────

const dayOf = (time) => Math.floor(time / DAY);

/** The average distance of two candles at one end: how far beyond it a date lies. */
function stepAt(times, end) {
  const span = Math.min(100, times.length - 1);
  if (span < 1) return DAY;
  return end ? (times.at(-1) - times.at(-1 - span)) / span : (times[span] - times[0]) / span;
}

function lastUpTo(times, time) {
  let low = 0, high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle] <= time) low = middle + 1; else high = middle;
  }
  return low - 1;
}

/**
 * The candle a date belongs to on whatever interval is shown: the one of its minute,
 * the first of its day, or the week or month that ends on or after it (those carry the
 * last day traded in them). A date older than what is loaded lies left of the first
 * candle, by estimate until its candles arrive. `exact` is a place between two
 * candles, for a brush stroke.
 */
export function barIndex(times, time, exact = false) {
  const last = times.length - 1;
  if (last < 0) return null;
  const at = lastUpTo(times, time);
  if (exact) {
    if (at < 0) return (time - times[0]) / stepAt(times, false);
    if (at >= last) return last + (time - times[last]) / stepAt(times, true);
    return at + (time - times[at]) / (times[at + 1] - times[at]);
  }
  if (at < 0) {
    if (dayOf(time) === dayOf(times[0])) return 0;
    const step = stepAt(times, false);
    // The first week or month reaches back from its date; a day or a minute does not.
    return -Math.floor((times[0] - time) / step + (step > 3 * DAY ? 0 : 0.5)) || 0;
  }
  return dayOf(times[at]) === dayOf(time) ? at : Math.min(last, at + 1);
}

/** The date at a place among the candles: barIndex the other way round. */
export function timeAt(times, index) {
  const last = times.length - 1;
  if (index < 0) return times[0] + index * stepAt(times, false);
  if (index >= last) return times[last] + (index - last) * stepAt(times, true);
  const at = Math.floor(index);
  return times[at] + (index - at) * (times[at + 1] - times[at]);
}

// ── Prices ──────────────────────────────────────────────────────────────────

export const PLAIN_SCALE = { toAxis: (price) => price, toPrice: (value) => value };
/** The axis of a comparison: percent from the shared start. */
export const percentScale = (base) => ({ toAxis: (price) => (price / base - 1) * 100, toPrice: (value) => (value / 100 + 1) * base });

/** The open, high, low or close nearest to a price, if one is within `reach`. */
export function magnetPrice(bar, price, reach) {
  const [nearest] = [bar?.open, bar?.high, bar?.low, bar?.close].filter((value) => value > 0)
    .sort((a, b) => Math.abs(a - price) - Math.abs(b - price));
  return nearest !== undefined && Math.abs(nearest - price) <= reach ? nearest : price;
}

const share = (part, whole) => (whole ? Math.abs(part / whole) : null);
const percent = (from, to) => (from ? (to / from - 1) * 100 : null);

export const fibLevels = (from, to) => FIB_LEVELS.map((level) => ({ level, price: to + (from - to) * level }));

/** Percent to the target and to the stop, and how many times the first is the second. */
export function positionFigures([entry, target, stop]) {
  return { target: percent(entry.price, target.price), stop: percent(entry.price, stop.price),
    ratio: share(target.price - entry.price, entry.price - stop.price) };
}

/** A new position: two steps to the target for one to the stop, up to `time`. */
export function startPosition(tool, entry, { time, step }) {
  const by = (entry.price > 0 ? Math.min(step, entry.price / 2) : step) * (tool === "long" ? 1 : -1);
  const end = Math.max(time, entry.time);
  return [entry, { time: end, price: tidy(entry.price + 2 * by) }, { time: end, price: tidy(entry.price - by) }];
}

export function xabcdRatios(points) {
  const [x, a, b, c, d] = points.map((point) => point.price);
  return { xb: share(b - a, a - x), ac: share(c - b, b - a), bd: share(d - c, c - b), xd: share(d - a, a - x) };
}

export function rulerFigures([start, end], times) {
  return { change: tidy(end.price - start.price), percent: percent(start.price, end.price),
    bars: barIndex(times, end.time) - barIndex(times, start.time), from: start.time, to: end.time };
}

// ── Moving ──────────────────────────────────────────────────────────────────

/** `by` = { bars, price }. No point goes past the last candle; the shape is kept. */
export function moveDrawing(drawing, by, times) {
  const { tool, points } = drawing;
  const free = tool === "brush";
  const places = points.map((point) => barIndex(times, point.time, free));
  const bars = tool === "hline" ? 0 : free ? by.bars : Math.min(by.bars, times.length - 1 - Math.max(...places));
  const price = tool === "vline" ? 0 : by.price;
  return { ...drawing, points: points.map((point, i) => ({
    time: bars ? timeAt(times, places[i] + bars) : point.time,
    price: price ? tidy(point.price + price) : point.price,
  })) };
}

export function moveHandle(drawing, handle, to) {
  const { tool, points } = drawing;
  if (!isPosition(tool)) {
    const kept = tool === "hline" ? { ...to, time: points[0].time } : to;
    return { ...drawing, points: points.map((point, i) => (i === handle ? kept : point)) };
  }
  const [entry, target, stop] = points;
  if (handle === 0) {
    const low = Math.min(target.price, stop.price), high = Math.max(target.price, stop.price);
    return { ...drawing, points: [{ time: Math.min(to.time, target.time), price: Math.max(low, Math.min(high, to.price)) }, target, stop] };
  }
  const above = (tool === "long") === (handle === 1);
  const price = above ? Math.max(entry.price, to.price) : Math.min(entry.price, to.price);
  const time = Math.max(entry.time, to.time);
  return { ...drawing, points: [entry, { time, price: handle === 1 ? price : target.price }, { time, price: handle === 2 ? price : stop.price }] };
}

/** A stroke with the points that do not change its look left out (Douglas–Peucker). */
export function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const keep = new Set([0, points.length - 1]);
  const spans = [[0, points.length - 1]];
  while (spans.length) {
    const [from, to] = spans.pop();
    let far = 0, index = -1;
    for (let i = from + 1; i < to; i += 1) {
      const away = distance(points[i], points[from].x, points[from].y, points[to].x, points[to].y);
      if (away > far) { far = away; index = i; }
    }
    if (far > tolerance) { keep.add(index); spans.push([from, index], [index, to]); }
  }
  return keep.size > BRUSH_MAX ? simplify(points, tolerance * 2) : points.filter((_, i) => keep.has(i));
}

// ── Shapes in pixels ────────────────────────────────────────────────────────

function distance({ x, y }, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const along = dx || dy ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(x - x1 - along * dx, y - y1 - along * dy);
}

/** The part inside the plot of a line through a and b, from a on or both ways. */
function through(a, b, { width, height }, bothWays) {
  const dx = b.x - a.x, dy = b.y - a.y;
  let from = bothWays ? -Infinity : 0, to = Infinity;
  if (!dx && !dy) return null;
  for (const [start, step, size] of [[a.x, dx, width], [a.y, dy, height]]) {
    if (!step) {
      if (start < 0 || start > size) return null;
      continue;
    }
    const one = -start / step, other = (size - start) / step;
    from = Math.max(from, Math.min(one, other));
    to = Math.min(to, Math.max(one, other));
  }
  return from < to ? [a.x + dx * from, a.y + dy * from, a.x + dx * to, a.y + dy * to] : null;
}

const box = (x1, y1, x2, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
const edges = (corners, look) => corners.map(([x, y], i) => [x, y, ...corners[(i + 1) % corners.length], look]);
const between = (value, low, high) => Math.max(low, Math.min(high, value));

/**
 * What a drawing consists of on a plot of `size`: `spots` are its points in pixels,
 * fewer than the tool asks for while it is being drawn. `say` = { price, percent,
 * ratio, date, width, words, ruler } writes its figures; without it there are none.
 * Lines are [x1, y1, x2, y2, look], and `areas` can be taken anywhere inside.
 */
export function outline({ tool, points, text }, spots, size, say = null) {
  const shape = { lines: [], fills: [], labels: [], areas: [], handles: spots };
  const [a, b, c] = spots;
  const line = (from, to, look) => shape.lines.push([from.x, from.y, to.x, to.y, look]);
  const label = (x, y, words, look) => { if (words) shape.labels.push({ x, y, text: words, ...look }); };
  if (!a) return shape;

  if (tool === "hline") {
    shape.lines.push([0, a.y, size.width, a.y]);
    shape.handles = [{ x: a.x >= 0 && a.x <= size.width ? a.x : size.width / 2, y: a.y }];
    label(size.width - 6, a.y - 4, say?.price(points[0].price), { align: "right" });
  } else if (tool === "vline") {
    shape.lines.push([a.x, 0, a.x, size.height]);
    shape.handles = [{ x: a.x, y: between(a.y, 0, size.height) }];
    const before = a.x > size.width - 110;               // no room for the date after the line
    label(a.x + (before ? -6 : 6), 16, say?.date(points[0].time), { align: before ? "right" : "left" });
  } else if (tool === "text" || tool === "emoji") {
    const high = tool === "emoji" ? EMOJI_SIZE : TEXT_SIZE + 4;
    const wide = tool === "emoji" ? EMOJI_SIZE : say?.width(text) ?? text.length * 8;
    // A note whose place is on the plot is whole on it.
    const start = tool === "text" && a.x >= 0 && a.x <= size.width ? Math.max(0, Math.min(a.x, size.width - wide)) : a.x;
    const left = tool === "emoji" ? a.x - wide / 2 : start;
    shape.areas.push(box(left, a.y - high / 2, left + wide, a.y + high / 2));
    shape.handles = [];
    shape.frame = true;
    label(start, a.y, text, { size: tool === "emoji" ? EMOJI_SIZE - 4 : TEXT_SIZE, base: "middle", align: tool === "emoji" ? "center" : "left", bare: true });
  } else if (tool === "brush") {
    for (let i = 1; i < spots.length; i += 1) line(spots[i - 1], spots[i]);
    shape.handles = spots.length > 1 ? [spots[0], spots.at(-1)] : [];
    shape.fixed = true;
  } else if (!b) {
    return shape;
  } else if (tool === "trend" || (tool === "channel" && !c)) {
    line(a, b);
  } else if (tool === "ray" || tool === "extended") {
    const seen = through(a, b, size, tool === "extended");
    if (seen) shape.lines.push(seen);
  } else if (tool === "channel") {
    // The third point says how far away the second side is.
    const slope = b.x === a.x ? 0 : (b.y - a.y) / (b.x - a.x);
    const off = b.x === a.x ? { x: c.x - a.x, y: 0 } : { x: 0, y: c.y - (a.y + slope * (c.x - a.x)) };
    const near = (spot, part) => ({ x: spot.x + off.x * part, y: spot.y + off.y * part });
    line(a, b);
    line(near(a, 1), near(b, 1));
    line(near(a, 0.5), near(b, 0.5), { dash: [4, 4], thin: true });
    shape.fills.push({ corners: [a, b, near(b, 1), near(a, 1)].map(({ x, y }) => [x, y]) });
  } else if (tool === "rect") {
    const corners = box(a.x, a.y, b.x, b.y);
    shape.fills.push({ corners });
    shape.lines.push(...edges(corners));
  } else if (tool === "fib") {
    const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x);
    const prices = fibLevels(points[0].price, points[1]?.price ?? 0);
    const heights = FIB_LEVELS.map((level) => b.y + (a.y - b.y) * level);
    line(a, b, { dash: [4, 4], thin: true });
    heights.forEach((y, i) => {
      shape.lines.push([left, y, right, y, { tone: `fib${i}` }]);
      if (i) shape.fills.push({ corners: box(left, heights[i - 1], right, y), tone: `fib${i}` });
      if (say) label(left + 4, y - 3, `${say.ratio(FIB_LEVELS[i])} (${say.price(prices[i].price)})`, { tone: `fib${i}`, inside: left < size.width && right > 0 });
    });
  } else if (tool === "xabcd") {
    for (let i = 1; i < spots.length; i += 1) line(spots[i - 1], spots[i]);
    const [x0, sa, sb, sc, sd] = spots;
    if (sb) shape.fills.push({ corners: [x0, sa, sb].map(({ x, y }) => [x, y]) });
    if (sd) shape.fills.push({ corners: [sb, sc, sd].map(({ x, y }) => [x, y]) });
    spots.forEach((spot, i) => {
      const beside = spots[i ? i - 1 : 1];
      const above = !beside || spot.y <= beside.y;
      const y = spot.y + (above ? -8 : 18);
      const seen = spot.y >= 0 && spot.y <= size.height;   // a letter leaves the plot with its point, not before
      label(spot.x, seen ? between(y, 12, size.height - 5) : y, "XABCD"[i], { align: "center", strong: true });
    });
    const ratios = say && points.length >= 3 ? xabcdRatios([...points, ...Array(5 - points.length).fill({ price: NaN })]) : null;
    [["xb", x0, sb], ["ac", sa, sc], ["bd", sb, sd], ["xd", x0, sd]].forEach(([key, from, to]) => {
      if (!from || !to) return;
      line(from, to, { dash: [3, 4], thin: true });
      if (Number.isFinite(ratios?.[key])) label((from.x + to.x) / 2, (from.y + to.y) / 2 - 4, say.ratio(ratios[key]), { align: "center" });
    });
  } else if (isPosition(tool)) {
    const right = Math.max(b.x, a.x + POSITION_WIDTH);
    const zones = [[b.y, "up"], [c.y, "down"]];
    zones.forEach(([y, tone]) => {
      const corners = box(a.x, a.y, right, y);
      shape.fills.push({ corners, tone });
      shape.areas.push(corners);
      shape.lines.push([a.x, y, right, y, { tone }]);
    });
    shape.lines.push([a.x, a.y, right, a.y]);
    shape.handles = [a, { x: right, y: b.y }, { x: right, y: c.y }];
    if (say) {
      const figures = positionFigures(points);
      const seen = a.x < size.width && right > 0;
      const outside = (y) => (y <= a.y ? y - 5 : y + 14);
      label(a.x + 4, outside(b.y), `${say.words.target} ${say.percent(figures.target)} · ${say.price(points[1].price)}`, { tone: "up", inside: seen });
      label(a.x + 4, outside(c.y), `${say.words.stop} ${say.percent(figures.stop)} · ${say.price(points[2].price)}`, { tone: "down", inside: seen });
      label(a.x + 4, a.y - 4, `${say.price(points[0].price)}${figures.ratio == null ? "" : ` · ${say.words.ratio} ${say.ratio(figures.ratio)}`}`, { inside: seen });
    }
  } else if (tool === "ruler") {
    const tone = points[1] && points[1].price < points[0].price ? "down" : "up";
    shape.fills.push({ corners: box(a.x, a.y, b.x, b.y), tone });
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const arrow = (from, to) => {
      const turn = Math.atan2(to.y - from.y, to.x - from.x);
      line(from, to, { tone });
      if (Math.hypot(to.x - from.x, to.y - from.y) < 10) return;
      [2.6, -2.6].forEach((by) => line(to, { x: to.x + Math.cos(turn + by) * 7, y: to.y + Math.sin(turn + by) * 7 }, { tone }));
    };
    arrow({ x: middle.x, y: a.y }, { x: middle.x, y: b.y });
    arrow({ x: a.x, y: middle.y }, { x: b.x, y: middle.y });
    const full = say?.ruler?.(points);
    // The dates are left to the note beside the chart where the plot has no room for them.
    const words = full && say.width(full) > size.width ? say.ruler(points, true) : full;
    // Beyond the end of the move, turned back in where the plot ends.
    const beyond = b.y <= a.y ? b.y - 8 : b.y + 18;
    label(middle.x, beyond < 14 || beyond > size.height - 4 ? middle.y : beyond, words, { align: "center", strong: true, tone, inside: true });
  }
  return shape;
}

const contains = (corners, { x, y }, reach) => x >= Math.min(...corners.map((one) => one[0])) - reach && x <= Math.max(...corners.map((one) => one[0])) + reach
  && y >= Math.min(...corners.map((one) => one[1])) - reach && y <= Math.max(...corners.map((one) => one[1])) + reach;

/** What lies under a press: { id, handle }, the handles of the selected drawing first. */
export function hitDrawing(drawings, spot, reach, selected = null) {
  const chosen = drawings.find((one) => one.id === selected)?.shape;
  if (chosen && !chosen.fixed) {
    const handle = chosen.handles.findIndex(({ x, y }) => Math.hypot(x - spot.x, y - spot.y) <= reach + 2);
    if (handle >= 0) return { id: selected, handle };
  }
  for (let i = drawings.length - 1; i >= 0; i -= 1) {
    const { id, shape } = drawings[i];
    if (shape.areas.some((corners) => contains(corners, spot, 2))
      || shape.lines.some(([x1, y1, x2, y2]) => distance(spot, x1, y1, x2, y2) <= reach)) return { id, handle: null };
  }
  return null;
}

// ── Splits ──────────────────────────────────────────────────────────────────

const splitOf = (one) => (Array.isArray(one) ? one : [String(one?.ex_date || ""), Number(one?.factor) || 1 / Number(one?.ratio)]);
const splitsOf = (list) => (list || []).map(splitOf).filter(([date, factor]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && factor > 0 && Number.isFinite(factor));
const timeOfDay = (date) => Date.parse(`${date}T00:00:00Z`) / 1000;
// A split whose date was corrected by a few days is still that split.
const sameSplit = ([date, factor], [other, by]) => Math.abs(timeOfDay(date) - timeOfDay(other)) <= 10 * DAY && Math.abs(factor / by - 1) < 1e-3;

/**
 * Prices before a split are restated onto the new share, so what was drawn at them
 * moves along: once for every split (`adjustments` of /api/price-history) the drawing
 * does not know yet. The same list is returned when there is none.
 */
export function restate(items, adjustments) {
  const splits = splitsOf(adjustments);
  let changed = false;
  const next = items.map((item) => {
    const unknown = splits.filter((split) => !item.splits.some((known) => sameSplit(known, split)));
    if (!unknown.length) return item;
    changed = true;
    return { ...item, splits: [...item.splits, ...unknown], points: item.points.map((point) => {
      const { time } = isPosition(item.tool) ? item.points[0] : point;
      const factor = unknown.reduce((product, [date, by]) => (time < timeOfDay(date) ? product * by : product), 1);
      return factor === 1 ? point : { time: point.time, price: tidy(point.price * factor) };
    }) };
  });
  return changed ? next : items;
}

// ── The store ───────────────────────────────────────────────────────────────

const VERSION = 1;
export const drawingsKey = (ticker) => `uz_chart_drawings:${String(ticker || "").toUpperCase()}`;

function browserStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

function readItem(raw) {
  const tool = raw && typeof raw === "object" && Object.hasOwn(TOOLS, String(raw.tool)) ? raw.tool : null;
  if (!tool || typeof raw.id !== "string" || !raw.id || !Array.isArray(raw.points)) return null;
  const count = raw.points.length;
  if (tool === "brush" ? count < 2 || count > BRUSH_MAX : count !== (TOOLS[tool].stored || TOOLS[tool].points)) return null;
  if (!raw.points.every((point) => Number.isFinite(point?.time) && Number.isFinite(point?.price))) return null;
  const text = tool === "text" ? cleanText(raw.text) : tool === "emoji" ? EMOJI.find((one) => one === raw.text) : null;
  if (text === "" || text === undefined) return null;
  return { id: raw.id, tool, points: raw.points.map(({ time, price }) => ({ time, price })),
    splits: splitsOf(Array.isArray(raw.splits) ? raw.splits : []), ...(text ? { text } : null),
    ...(/^#[0-9a-f]{6}$/i.test(raw.color) ? { color: raw.color } : null) };
}

/** Drawings from a store; whatever cannot be drawn is dropped. */
export function readItems(raw) {
  const ids = new Set();
  return (Array.isArray(raw) ? raw : []).map(readItem).filter((item) => item && !ids.has(item.id) && ids.add(item.id)).slice(0, DRAWINGS_MAX);
}

export function readDrawings(ticker, storage = browserStorage()) {
  try {
    const saved = JSON.parse(storage.getItem(drawingsKey(ticker)));
    return saved?.v === VERSION ? readItems(saved.items) : [];
  } catch {
    return [];
  }
}

export function saveDrawings(ticker, items, storage = browserStorage()) {
  try {
    if (items.length) storage.setItem(drawingsKey(ticker), JSON.stringify({ v: VERSION, items }));
    else storage.removeItem(drawingsKey(ticker));
  } catch { /* storage blocked or full */ }
}

// ── What the reader does ────────────────────────────────────────────────────

export const openDrawings = (ticker, storage) => ({
  ticker, items: readDrawings(ticker, storage), past: [], future: [], selected: null,
  tool: null, text: null, draft: [], hidden: false, cleared: false, full: false,
});

const idle = { tool: null, text: null, draft: [], cleared: false, full: false };
const step = (state, items, change) => ({ ...state, ...idle, items, past: [...state.past, state.items].slice(-STEPS_MAX), future: [], ...change });

function finish(state, action, points) {
  const { tool } = state;
  if (state.items.length >= DRAWINGS_MAX) return { ...state, ...idle, full: true };
  const item = readItem({ id: action.id, tool, points, splits: action.splits, text: action.text ?? state.text, color: action.color });
  return item ? step(state, [...state.items, item], { selected: item.id }) : { ...state, ...idle };
}

/**
 * Actions: open, load, tool, point, stroke, select, change, paint, remove, clear, undo, redo,
 * escape, drop, hide, restate. The state itself is returned where an action changes nothing.
 */
export function changeDrawings(state, action) {
  switch (action.type) {
    case "open": return openDrawings(action.ticker, action.storage);
    // From the profile: not a step of the reader's, so there is nothing to undo.
    case "load": return { ...state, items: action.items, selected: action.items.some((item) => item.id === state.selected) ? state.selected : null };
    case "tool": return { ...state, ...idle, tool: action.tool || null, text: action.text || null, selected: null, hidden: action.tool ? false : state.hidden };
    case "point": {
      if (!state.tool) return state;
      if (isPosition(state.tool)) {
        return finish(state, action, startPosition(state.tool, action.point, action.reach || { time: action.point.time, step: action.point.price * 0.02 }));
      }
      const draft = [...state.draft, action.point];
      return draft.length < TOOLS[state.tool].points ? { ...state, draft } : finish(state, action, draft);
    }
    case "stroke": return state.tool === "brush" ? finish(state, action, action.points) : state;
    case "select": return state.selected === action.id ? state : { ...state, selected: action.id, cleared: false, full: false };
    case "change": return step(state, state.items.map((item) => (item.id === action.drawing.id ? readItem(action.drawing) || item : item)), { selected: action.drawing.id });
    case "paint": {
      const item = state.items.find((one) => one.id === state.selected);
      return item && item.color !== action.color ? changeDrawings(state, { type: "change", drawing: { ...item, color: action.color } }) : state;
    }
    case "remove": {
      const items = state.items.filter((item) => item.id !== (action.id || state.selected));
      return items.length === state.items.length ? state : step(state, items, { selected: null });
    }
    case "clear": return state.items.length ? step(state, [], { selected: null, cleared: true }) : { ...state, ...idle };
    case "undo": return state.past.length ? { ...state, ...idle, selected: null, items: state.past.at(-1), past: state.past.slice(0, -1), future: [state.items, ...state.future] } : state;
    case "redo": return state.future.length ? { ...state, ...idle, selected: null, items: state.future[0], past: [...state.past, state.items], future: state.future.slice(1) } : state;
    case "escape": {
      if (state.tool) return { ...state, ...idle };
      return state.selected ? { ...state, selected: null } : state;
    }
    // Another interval or look: a half-made drawing is given up, the finished stay.
    case "drop": return state.tool ? { ...state, ...idle } : state;
    case "hide": return { ...state, ...idle, selected: null, hidden: !state.hidden };
    case "restate": {
      const items = restate(state.items, action.splits);
      const past = state.past.map((one) => restate(one, action.splits)), future = state.future.map((one) => restate(one, action.splits));
      const same = items === state.items && past.every((one, i) => one === state.past[i]) && future.every((one, i) => one === state.future[i]);
      return same ? state : { ...state, items, past, future };
    }
    default: return state;
  }
}

export const pointsLeft = (state) => (state.tool ? TOOLS[state.tool].points - state.draft.length : 0);

/** Points of trend lines on the chart, the one being drawn included. */
export const trendPoints = (state) => state.items.filter((item) => item.tool === "trend").length * 2 + (state.tool === "trend" ? state.draft.length : 0);
