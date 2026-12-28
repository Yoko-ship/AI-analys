import { flushSync } from "react-dom";

// The next page opens as a circle growing from where it was asked for, over 0.52s,
// while the header stays put (home page specification of 18.12.2026, change 4;
// page-transition.css draws it). Where the browser has no View Transitions, or the
// reader asked for less motion, the page simply changes.

let press = null;
let queued = null;
let running = 0;

const centre = (element) => {
  const box = element.getBoundingClientRect();
  return [box.left + box.width / 2, box.top + box.height / 2];
};

/** Remembers the last press, so a page opened by it grows from there. */
export function trackPresses(target = document) {
  const remember = (event) => { press = { event, at: performance.now() }; };
  target.addEventListener("click", remember, true);
  return () => target.removeEventListener("click", remember, true);
}

// A mouse or a finger gives its point; a key (a click without a pointer) the centre
// of what was pressed; Back and Forward the menu item of the section they open,
// at the foot of the header.
function originOf(fromHistory) {
  const recent = !fromHistory && press && performance.now() - press.at < 1000 ? press.event : null;
  if (recent?.detail) return () => [recent.clientX, recent.clientY];
  const pressed = recent?.target instanceof Element ? recent.target.closest("button, a, [role='button']") || recent.target : null;
  if (pressed?.isConnected) { const point = centre(pressed); return () => point; }
  return () => {
    const item = [...document.querySelectorAll(".topbar-nav-btn.active")].find(element => element.offsetWidth);
    const header = document.querySelector("header.topbar");
    const bottom = header ? header.getBoundingClientRect().bottom : 0;
    return item ? [centre(item)[0], bottom] : [window.innerWidth / 2, bottom];
  };
}

/**
 * Applies `update`, a change of page, inside a view transition. Updates asked for in
 * the same moment (a company page sets its ticker and then its view) form one change.
 * `mark` is told whether the change came from Back or Forward while the new page is
 * drawn, since that happens later than the history event that asked for it.
 */
export function changePage(update, { fromHistory = false, mark } = {}) {
  const still = typeof document === "undefined" || !document.startViewTransition || document.hidden
    || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still) { update(); return; }
  if (queued) { queued.push(update); return; }
  queued = [update];
  const origin = originOf(fromHistory);
  const root = document.documentElement;
  running += 1;
  // The header is named in both pictures, so it holds still. The page is named only
  // in the new one: the page being left stays in the browser's picture of the whole
  // window, exactly where it was, and the new page opens over it.
  root.classList.add("page-changing");
  // A change that starts while another runs takes over its names.
  const settle = () => { running -= 1; if (!running) root.classList.remove("page-changing", "page-arriving"); };
  try {
    const transition = document.startViewTransition(() => {
      const run = queued;
      queued = null;
      mark?.(fromHistory);
      try {
        flushSync(() => run.forEach(change => change()));
      } finally {
        mark?.(false);
      }
      // Under a modal window (the welcome after registration) the opening is not seen, and
      // until it ends the browser gives every press to the picture instead of the window.
      if (document.querySelector("dialog:modal")) { transition.skipTransition(); return; }
      root.classList.add("page-arriving");
      const [x, y] = origin();
      const page = document.querySelector("main.content")?.getBoundingClientRect();
      // The circle is drawn twice from one point: on the page (in its own box) and on
      // the rest of the window (its ground, the footer), so nothing old shows inside.
      root.style.setProperty("--vt-x", `${x - (page?.left || 0)}px`);
      root.style.setProperty("--vt-y", `${y - (page?.top || 0)}px`);
      root.style.setProperty("--vt-window-x", `${x}px`);
      root.style.setProperty("--vt-window-y", `${y}px`);
    });
    transition.finished.then(settle, settle);
    transition.ready.catch(() => {}); // refused when the opening is skipped
  } catch {
    settle();
    const run = queued || [];
    queued = null;
    run.forEach(change => change());
  }
}
