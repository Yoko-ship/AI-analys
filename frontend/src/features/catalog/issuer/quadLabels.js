// Where the names stand in «Матрица: к себе × к отрасли». Ratios are ranked among a few years and a few
// companies, so their points crowd; a name is never printed over another, over a point or over a line to a name.

/** From the middle of the point: a line of the text takes 15 px, so names one step apart stay clear. */
const STEPS = [0, 15, -15, 30, -30, 45, -45, 60, -60];
const GAP = 10, UP = 8, DOWN = 7, DOT = 7;

const over = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/** The line from a point to a name above or below it, as small boxes. */
function leader(p, side, dy) {
  if (!dy) return [];
  const n = Math.ceil(Math.abs(dy) / 3);
  return Array.from({ length: n + 1 }, (_, i) => { const x = p.x + side * 9 * i / n, y = p.y + (dy - 3) * i / n; return [x - 1, y - 1, x + 1, y + 1]; });
}

function lay(points, order, frame, widthOf) {
  const dots = points.map(p => [p.x - DOT, p.y - DOT, p.x + DOT, p.y + DOT]), names = [], lines = [], out = new Map();
  const place = (p, i, text) => {
    const w = widthOf(text) + 2;
    for (const dy of STEPS) for (const side of [1, -1]) {
      const x = side > 0 ? p.x + GAP : p.x - GAP - w, b = [x, p.y + dy - UP, x + w, p.y + dy + DOWN];
      if (b[0] < frame[0] || b[1] < frame[1] || b[2] > frame[2] || b[3] > frame[3]) continue;
      const line = leader(p, side, dy);
      if (dots.some((d, k) => k !== i && over(b, d)) || names.some(q => over(b, q)) || lines.some(q => over(b, q))) continue;
      if (line.some(l => names.some(q => over(l, q)))) continue;
      names.push(b); lines.push(...line);
      return { text, side, dy };
    }
    return null;
  };
  for (const i of order) {
    let at = null;
    for (const text of points[i].texts) if ((at = place(points[i], i, text))) break;
    out.set(i, at);
  }
  return out;
}

/** `points` are {x, y, texts, keep}, the texts from the fullest to the shortest; one to `keep` loses its name after the others; `frame` is [left, top, right, bottom].
 *  The answer has {text, side, dy} for each, or null where its name has no room: the lists beside the chart have it. */
export function placeNames(points, frame, widthOf) {
  let order = points.map((_, i) => i).sort((a, b) => points[a].y - points[b].y), best = null;
  // A name left without room goes first the next time.
  for (let round = 0; round < 12; round++) {
    const laid = lay(points, order, frame, widthOf), lost = order.filter(i => !laid.get(i)), cost = lost.reduce((n, i) => n + (points[i].keep ? points.length : 1), 0);
    if (!best || cost < best.cost) best = { laid, cost };
    if (!lost.length) break;
    order = [...lost, ...order.filter(i => laid.get(i))];
  }
  return points.map((_, i) => best.laid.get(i));
}

let pen = null;
/** Width of a name as the browser draws it. */
export function nameWidth(text, font) {
  pen ??= document.createElement('canvas').getContext('2d');
  pen.font = font;
  return pen.measureText(text).width;
}
