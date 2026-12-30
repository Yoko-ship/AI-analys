import { useEffect, useState } from "react";

/** The one curve of the section (specification §6); a popover has its own. */
export const CURVE = "cubic-bezier(.32,.72,0,1)";
export const SHEET_MS = 420;

export const still = () => Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** Keeps a thing on the page while it leaves: { mounted, shown }. */
export function useLeaving(open, ms) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  if (open && !mounted) setMounted(true);
  useEffect(() => {
    if (open) {
      // Drawn once in its closed place first, so that it has somewhere to come from.
      const frame = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(frame);
    }
    setShown(false);
    const timer = setTimeout(() => setMounted(false), still() ? 0 : ms);
    return () => clearTimeout(timer);
  }, [open, ms]);
  return { mounted: mounted || open, shown };
}

export const isSeen = (rect) => rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;

const APPEARS = 0.2, STEPS = 16, SMALLEST = 0.35;

/** The way of a plaque in keyframes: it appears, goes in an arc, and shrinks and fades on the second half. */
export function arc(from, to) {
  const bend = { x: from.x + (to.x - from.x) / 4, y: Math.min(from.y, to.y) - Math.max(40, Math.abs(to.x - from.x) * 0.12) };
  const at = (x, y, scale) => `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale})`;
  const way = Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = i / STEPS, left = 1 - t, gone = Math.max(0, t * 2 - 1);
    const on = (axis) => left * left * from[axis] + 2 * left * t * bend[axis] + t * t * to[axis];
    return { transform: at(on("x"), on("y"), 1 - (1 - SMALLEST) * gone), opacity: 1 - gone * gone, offset: APPEARS + (1 - APPEARS) * t };
  });
  return [{ transform: at(from.x, from.y, 0.7), opacity: 0, offset: 0 }, ...way];
}

/**
 * A plaque flies in an arc from a point to an element and goes out in it. `onArrive`
 * always runs: at once where there is nothing to see (§6д). `badge` is a letter before the text.
 */
export function fly({ text, badge = "", from, target, tone = "", ms = 800, onArrive }) {
  const end = target?.getBoundingClientRect();
  if (!end || still() || document.hidden || !isSeen(end) || !from) { onArrive?.(); return () => {}; }
  const plaque = document.createElement("div");
  plaque.className = `bt-fly ${tone ? `is-${tone}` : ""}`;
  plaque.textContent = text;
  if (badge) plaque.prepend(Object.assign(document.createElement("i"), { textContent: badge }));
  plaque.setAttribute("aria-hidden", "true");
  document.body.append(plaque);
  const to = { x: end.left + Math.min(end.width / 2, 120), y: end.top + end.height / 2 };
  const run = plaque.animate(arc(from, to), { duration: ms, fill: "forwards", easing: "cubic-bezier(.45, .05, .25, 1)" });
  let done = false;
  const finish = (arrived) => { if (done) return; done = true; plaque.remove(); if (arrived) onArrive?.(); };
  run.finished.then(() => finish(true), () => finish(false));
  return () => { finish(false); run.cancel(); };
}
