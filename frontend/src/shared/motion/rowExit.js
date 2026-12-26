import { still } from "./arrival.js";

const EASE = "cubic-bezier(.2,.8,.2,1)";
const rows = ticker => [...document.querySelectorAll(`[data-favorite-row="${CSS.escape(ticker)}"]`)];
/** What stands below a row in its list, and not beside it: cards of a grid only fade. */
const below = row => [...row.parentElement.children].filter(other => row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING && other.offsetTop > row.offsetTop
  && other.offsetLeft === row.offsetLeft && !row.matches("[data-favorite-card]"));

/**
 * A removed favourite leaves its list: it slides away to the left, then the rows below
 * close the gap (Б.11). Resolves when the list may be drawn without it.
 */
export function slideOut(ticker) {
  if (still()) return Promise.resolve();
  const runs = rows(ticker).flatMap(row => {
    const height = row.offsetHeight;
    return [row.animate([{ transform: "none", opacity: 1 }, { transform: "translateX(-100%)", opacity: 0, offset: .7 }, { transform: "translateX(-100%)", opacity: 0 }], { duration: 500, easing: EASE, fill: "forwards" }),
      ...below(row).map(other => other.animate([{ transform: "none" }, { transform: `translateY(${-height}px)` }], { delay: 350, duration: 150, easing: EASE, fill: "forwards" }))];
  });
  return Promise.allSettled(runs.map(run => run.finished)).then(() => () => runs.forEach(run => run.cancel()));
}

/** The undone removal comes back into its place: the rows below make room for it. */
export function slideIn(ticker) {
  if (still()) return;
  for (const row of rows(ticker)) {
    const height = row.offsetHeight, timing = { duration: 300, easing: EASE };
    row.animate([{ opacity: 0 }, { opacity: 1 }], timing);
    below(row).forEach(other => other.animate([{ transform: `translateY(${-height}px)` }, { transform: "none" }], timing));
  }
}
