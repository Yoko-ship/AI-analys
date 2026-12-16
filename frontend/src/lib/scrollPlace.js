// How far down each page the reader was, so Back and Forward return them there.
// The browser's own restoration runs before a page drawn by React is as tall as
// it was, and lands short, or holds on to the footer while the page grows above
// it; this one waits for the height.
import { openedAgain } from "./historyReturn.js";
const KEY = "uz_scroll_places";
const GIVE_UP_MS = 4000;
const GESTURES = ["wheel", "touchstart", "pointerdown", "keydown"];
const address = () => window.location.pathname + window.location.search;

let places = new Map();
let cancel = () => {};

/** Record the place on every page while the app is mounted. Returns a cleanup. */
export function trackScrollPlaces() {
  try { places = new Map(JSON.parse(window.sessionStorage.getItem(KEY)) || []); } catch { /* start empty */ }
  const note = () => places.set(address(), window.scrollY);
  const leave = () => {
    try { window.sessionStorage.setItem(KEY, JSON.stringify([...places].slice(-60))); } catch { /* storage refused */ }
  };
  window.history.scrollRestoration = "manual";
  if (openedAgain && rememberedPlace()) moveTo(rememberedPlace(), { hold: true });
  window.addEventListener("scroll", note, { passive: true });
  window.addEventListener("pagehide", leave);
  return () => {
    cancel();
    leave();
    window.history.scrollRestoration = "auto";
    window.removeEventListener("scroll", note);
    window.removeEventListener("pagehide", leave);
  };
}

export const rememberedPlace = () => places.get(address()) || 0;

/**
 * Move to `top`, again as the page grows, until it is reached or the reader takes
 * over. With `hold` the place is kept after that too, while everything loads: a
 * document opened anew grows above the reader long after it is tall enough.
 */
export function moveTo(top, { hold = false } = {}) {
  cancel();
  const go = () => {
    window.scrollTo({ top, left: 0, behavior: "instant" });
    return Math.abs(window.scrollY - top) < 2;
  };
  if (go() && !hold) return;
  const observer = new ResizeObserver(() => { if (go() && !hold) stop(); });
  let timer = 0;
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    for (const name of GESTURES) window.removeEventListener(name, stop);
    cancel = () => {};
  };
  cancel = stop;
  timer = window.setTimeout(stop, GIVE_UP_MS);
  for (const name of GESTURES) window.addEventListener(name, stop, { passive: true });
  observer.observe(document.body);
}
