// The movements of a price chart (specification of 25.12.2026, §10). Each can be ended
// at any moment, and ends by itself where frames stop coming: a chart is never left
// half drawn.

export const DRAW_MS = { opening: 1100, interval: 650, look: 550 };
export const ZOOM_MS = 480;
export const FADE_MS = 260;
export const PANE_MS = 320;
export const FULL_MS = 300;

export const isStill = () => typeof window === "undefined" || document.hidden
  || Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

export const easeOut = (power) => (k) => 1 - (1 - k) ** power;

/**
 * Calls `draw` with 0 … 1 for `ms`, `lead` frames after now, then `done`. Returns
 * { finish, cancel }: the end at once, or as it stands.
 */
export function play({ ms, ease = easeOut(3), lead = 0, draw, done }) {
  let frame = 0, timer = 0, began = null, wait = lead, over = false;
  const stop = () => {
    over = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
  const finish = () => {
    if (over) return;
    stop();
    draw(1);
    done?.();
  };
  const step = (now) => {
    if (wait > 0) wait -= 1;
    else {
      began ??= now;
      const k = (now - began) / ms;
      if (k >= 1) { finish(); return; }
      draw(ease(Math.max(0, k)));
    }
    frame = requestAnimationFrame(step);
  };
  if (isStill()) finish();
  else {
    draw(0);
    frame = requestAnimationFrame(step);
    timer = setTimeout(finish, ms + 400);
  }
  return { finish, cancel: () => { if (!over) stop(); } };
}

/** An element that appears: `from` is what it looks like at first. */
export function appear(node, from, ms) {
  if (!node?.animate || isStill()) return null;
  return node.animate([from, { opacity: 1, transform: "none" }], { duration: ms, easing: "cubic-bezier(.22,.8,.3,1)" });
}
