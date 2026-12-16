import React from "react";

const STEP = 45, REVEAL = 320, COUNT = 600;
export const ARRIVAL_STEP = STEP;
// Once a visit: a reader coming back from a story wants the map, not its entrance.
let seen = false;
const still = () => typeof window === "undefined" || document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The map's entrance: regions appear one after another, then their numbers
 * count up. Returns how far the numbers have got, 1 when there is nothing to play.
 */
export function useRegionArrival(regions, skip) {
  // The entrance starts with the map and is not restarted by its own progress.
  const start = React.useRef(null);
  const [share, setShare] = React.useState(() => seen || skip || still() ? 1 : 0);
  start.current ??= { play: share < 1, after: regions * STEP + REVEAL };
  React.useEffect(() => {
    const { play, after } = start.current;
    if (!play) { seen = true; return undefined; }
    const from = performance.now() + after;
    let frame = requestAnimationFrame(function draw(now) {
      const next = Math.min(1, Math.max(0, (now - from) / COUNT));
      setShare(next);
      if (next < 1) frame = requestAnimationFrame(draw); else seen = true;
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return share;
}
