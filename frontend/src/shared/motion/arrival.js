import { useCallback, useLayoutEffect, useRef } from "react";
import { COUNT_MS, countShare, figureAt, figureParts } from "../../lib/countText.js";

export const still = () => document.hidden || typeof IntersectionObserver === "undefined"
  || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Runs `play` once, when `element` comes on the screen: at once if it is there already,
 * before the browser has painted it, otherwise a little before it scrolls in. What has
 * not come yet stays as it is, never hidden, so a page printed or searched is whole.
 */
export function whenSeen(element, play) {
  if (!element || still()) return () => {};
  const box = element.getBoundingClientRect();
  if (box.top < window.innerHeight && box.bottom > 0) return play() || (() => {});
  let stop = () => {};
  const view = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    view.disconnect();
    stop = play() || stop;
  }, { rootMargin: "60px 0px" });
  view.observe(element);
  return () => { view.disconnect(); stop(); };
}

/**
 * Marks an element with data-arrive for `ms` when it is first seen; arrival.css moves
 * what is inside. The mark is then taken off: a later redraw of the same element (a
 * search in a table, another year) does not play the entrance again.
 */
export function useArrival(ms = 1800) {
  const stop = useRef(null);
  return useCallback(element => {
    stop.current?.();
    stop.current = element && whenSeen(element, () => {
      element.setAttribute("data-arrive", "");
      const timer = setTimeout(() => element.removeAttribute("data-arrive"), ms);
      return () => { clearTimeout(timer); element.removeAttribute("data-arrive"); };
    });
  }, [ms]);
}

/** The ref of an element whose only child is `text`: its number counts up from zero, once. */
export function useCountUp(text, language) {
  const element = useRef(null), latest = useRef(text);
  latest.current = text;
  useLayoutEffect(() => whenSeen(element.current, () => {
    const parts = figureParts(latest.current, language), shown = latest.current;
    if (!parts) return undefined;
    const write = value => { if (element.current?.firstChild) element.current.firstChild.data = value; };
    const from = performance.now();
    let frame = 0;
    const draw = now => {
      // Another figure has come meanwhile: React has printed it, and it stands.
      if (latest.current !== shown) return;
      const elapsed = now - from;
      write(elapsed < COUNT_MS ? figureAt(parts, countShare(elapsed)) : shown);
      if (elapsed < COUNT_MS) frame = requestAnimationFrame(draw);
    };
    write(figureAt(parts, 0));
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); if (latest.current === shown) write(shown); };
  }), []); // eslint-disable-line react-hooks/exhaustive-deps
  return element;
}
