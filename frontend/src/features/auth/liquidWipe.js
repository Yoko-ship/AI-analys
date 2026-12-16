// Geometry of the liquid that flows over the auth card between screens. Two
// fronts enter from the left and right; each row of a front is delayed by its
// own offset, which gives the wavy edge. Distances are shares of the card width.

export const ROWS = 26;
const REACH = 0.64; // past the middle, so the two fronts overlap when closed
const DELAY = 0.38; // the part of the run the most delayed row waits

const clamp = (value) => Math.max(0, Math.min(1, value));
const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

/** One front's delays: two smooth sine waves scaled to fill 0–1. */
export function rowOffsets(random = Math.random) {
  const a = random() * Math.PI * 2;
  const b = random() * Math.PI * 2;
  const raw = Array.from({ length: ROWS }, (_, i) => 0.65 * Math.sin(a + i * 0.62) + 0.35 * Math.sin(b + i * 1.45));
  const low = Math.min(...raw);
  const high = Math.max(...raw);
  return raw.map((value) => (value - low) / (high - low));
}

/** How far a row has flowed at time t (0–1). `lead` runs a layer ahead. */
export function layerReach(offset, t, { inward, lead = 0 }) {
  const progress = inward ? t + lead : 1 - t - lead;
  return ease(clamp((progress - offset * DELAY) / (1 - DELAY))) * REACH;
}

function front(ctx, reaches, width, height, fromRight, fill) {
  const rowHeight = height / (reaches.length - 1);
  const x = (i) => (fromRight ? width - reaches[i] * width : reaches[i] * width);
  const edge = fromRight ? width : 0;
  ctx.beginPath();
  ctx.moveTo(edge, 0);
  ctx.lineTo(x(0), 0);
  for (let i = 0; i < reaches.length - 1; i += 1) {
    ctx.quadraticCurveTo(x(i), i * rowHeight, (x(i) + x(i + 1)) / 2, (i + 0.5) * rowHeight);
  }
  ctx.lineTo(x(reaches.length - 1), height);
  ctx.lineTo(edge, height);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

/** Paint one frame: a translucent layer running ahead of the solid one. */
export function paintLiquid(ctx, { width, height, left, right, t, inward, colors }) {
  ctx.clearRect(0, 0, width, height);
  [{ lead: 0.18, alpha: 0.5, pair: colors.slice(0, 2) }, { lead: 0, alpha: 1, pair: colors.slice(2, 4) }].forEach(({ lead, alpha, pair }) => {
    const fill = ctx.createLinearGradient(0, 0, width, height);
    fill.addColorStop(0, pair[0]);
    fill.addColorStop(1, pair[1]);
    ctx.globalAlpha = alpha;
    front(ctx, left.map((offset) => layerReach(offset, t, { inward, lead })), width, height, false, fill);
    front(ctx, right.map((offset) => layerReach(offset, t, { inward, lead })), width, height, true, fill);
  });
  ctx.globalAlpha = 1;
}
