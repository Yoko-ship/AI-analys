import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { paintLiquid, rowOffsets } from "./liquidWipe.js";

const FLOW_IN_MS = 520;
const DRAIN_MS = 560;
const FIRST_DRAIN_MS = 700;

const still = () => document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Screen changes of the auth card. `wipeRef.current(update, tone)` floods the
 * card, applies `update` while it is covered, and drains. The update always
 * runs: at once for reduced motion or a hidden tab, and early when another
 * change starts or the page unmounts mid-flow — the animation never owns state.
 * Updates are flushed as one: a session and the screen that follows it publish
 * in different React lanes, and would otherwise paint a page in between.
 */
export function useLiquidWipe({ wipeRef, cardRef, canvasRef, contentRef, intro }) {
  const running = useRef(null);
  const playIntro = useRef(intro);

  useLayoutEffect(() => {
    const card = cardRef.current;
    const canvas = canvasRef.current;
    const content = contentRef.current;
    const ctx = canvas.getContext("2d");

    const flow = (duration, inward, tone, done) => {
      const { width, height } = card.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      canvas.width = width * scale;
      canvas.height = height * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const style = getComputedStyle(card);
      const colors = [1, 2, 3, 4].map((i) => style.getPropertyValue(`--auth-${tone}-${i}`).trim());
      const left = rowOffsets();
      const right = rowOffsets();
      const started = performance.now();
      const draw = (now) => {
        const t = Math.min(1, Math.max(0, (now - started) / duration));
        paintLiquid(ctx, { width, height, left, right, t, inward, colors });
        if (t < 1) running.current.frame = requestAnimationFrame(draw);
        else done();
      };
      draw(started);
    };

    const settle = (apply = flushSync) => {
      const run = running.current;
      if (!run) return;
      running.current = null;
      cancelAnimationFrame(run.frame);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      delete canvas.dataset.running;
      content.inert = false;
      if (run.update) apply(run.update);
    };

    const begin = (update) => {
      running.current = { frame: 0, update };
      canvas.dataset.running = "1";
    };

    wipeRef.current = (update, tone = "liquid") => {
      settle();
      if (still()) { flushSync(update); return; }
      begin(update);
      content.inert = true;
      flow(FLOW_IN_MS, true, tone, () => {
        const run = running.current;
        run.update = null;
        content.inert = false;
        flushSync(update);
        // The update itself may have left the page or started another change.
        if (running.current === run) flow(DRAIN_MS, false, tone, () => settle());
      });
    };

    if (playIntro.current && !still()) {
      begin(null);
      flow(FIRST_DRAIN_MS, false, "liquid", () => settle());
    }
    // React is mid-commit on unmount, where flushSync is not allowed.
    return () => { wipeRef.current = null; settle((update) => update()); };
  }, [wipeRef, cardRef, canvasRef, contentRef]);
}
