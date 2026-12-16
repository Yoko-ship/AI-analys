import React from "react";

const STEP = 45, REVEAL = 320, COUNT = 600;
export const ARRIVAL_STEP = STEP;
// Once a visit: a reader coming back from a story wants the map, not its entrance.
let seen = false;
const still = () => typeof window === "undefined" || document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The map's entrance, when it first comes on the screen: regions appear one after
 * another, then their numbers count up. `share` is how far the numbers have got,
 * 1 when there is nothing to play; `waiting` is true until the map is in view.
 */
export function useRegionArrival(map, regions, skip) {
  // The entrance starts with the map and is not restarted by its own progress.
  const start = React.useRef(null);
  const [share, setShare] = React.useState(() => seen || skip || still() ? 1 : 0);
  const [waiting, setWaiting] = React.useState(share < 1);
  start.current ??= { play: share < 1, after: regions * STEP + REVEAL };
  React.useEffect(() => {
    const { play, after } = start.current;
    if (!play) { seen = true; return undefined; }
    let frame = 0;
    const begin = () => {
      const from = performance.now() + after;
      setWaiting(false);
      frame = requestAnimationFrame(function draw(now) {
        const next = Math.min(1, Math.max(0, (now - from) / COUNT));
        setShare(next);
        if (next < 1) frame = requestAnimationFrame(draw); else seen = true;
      });
    };
    if (typeof IntersectionObserver === "undefined") { begin(); return () => cancelAnimationFrame(frame); }
    const view = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { view.disconnect(); begin(); } }, { threshold: .2 });
    view.observe(map.current);
    return () => { view.disconnect(); cancelAnimationFrame(frame); };
  }, [map]);
  return { share, waiting };
}
