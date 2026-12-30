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

/**
 * A plaque flies in an arc from a point to an element and goes out in it. `onArrive`
 * always runs: at once where there is nothing to see (§6д).
 */
export function fly({ text, from, target, tone = "", ms = 800, onArrive }) {
  const end = target?.getBoundingClientRect();
  if (!end || still() || document.hidden || !isSeen(end) || !from) { onArrive?.(); return () => {}; }
  const plaque = document.createElement("div");
  plaque.className = `bt-fly ${tone ? `is-${tone}` : ""}`;
  plaque.textContent = text;
  plaque.setAttribute("aria-hidden", "true");
  document.body.append(plaque);
  const to = { x: end.left + Math.min(end.width / 2, 120), y: end.top + end.height / 2 };
  const middle = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 40 };
  const at = (point, scale) => `translate(${point.x}px, ${point.y}px) translate(-50%, -50%) scale(${scale})`;
  const run = plaque.animate([
    { transform: at(from, .7), opacity: 0 }, { transform: at(from, 1), opacity: 1, offset: .2 },
    { transform: at(middle, 1), opacity: 1, offset: .6 }, { transform: at(to, .35), opacity: 0 },
  ], { duration: ms, easing: CURVE, fill: "forwards" });
  let done = false;
  const finish = (arrived) => { if (done) return; done = true; plaque.remove(); if (arrived) onArrive?.(); };
  run.finished.then(() => finish(true), () => finish(false));
  return () => { finish(false); run.cancel(); };
}
