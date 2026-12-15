// How far down each page the reader was, so Back and Forward return them there.
// The browser's own restoration runs before a page drawn by React is as tall as
// it was, and lands short; this one waits for the height.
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
  // A reload is the browser's to restore, and it reads this setting on leaving.
  const leave = () => {
    window.history.scrollRestoration = "auto";
    try { window.sessionStorage.setItem(KEY, JSON.stringify([...places].slice(-60))); } catch { /* storage refused */ }
  };
  const arrive = () => { window.history.scrollRestoration = "manual"; };
  arrive();
  window.addEventListener("scroll", note, { passive: true });
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", arrive);
  return () => {
    cancel();
    leave();
    window.removeEventListener("scroll", note);
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("pageshow", arrive);
  };
}

export const rememberedPlace = () => places.get(address()) || 0;

/** Move to `top`, again as the page grows, until it is reached or the reader takes over. */
export function moveTo(top) {
  cancel();
  const go = () => {
    window.scrollTo({ top, left: 0, behavior: "instant" });
    return Math.abs(window.scrollY - top) < 2;
  };
  if (go()) return;
  const observer = new ResizeObserver(() => { if (go()) stop(); });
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
