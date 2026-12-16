import React from "react";
import { returnedByHistory } from "../../lib/historyReturn.js";

const CARDS = ".region-bar, .newsdesk-lead, .newsdesk-card, .stream-story, .ce-story";
const MOVE = [{ opacity: 0, transform: "translateY(26px)" }, { opacity: 1, transform: "none" }];
// They set off a little below the edge, so that the screen never shows one standing still first.
const STEP = 50, LONGEST = 400, AHEAD = 40;
const GESTURES = ["wheel", "touchmove", "pointerdown", "keydown"];

/**
 * Cards and lines rise as they come on the screen. Nothing is hidden while it
 * waits for its turn, so a page whose motion never starts is still complete.
 * A reader who came Back sees the page as they left it: nothing rises until they
 * move it themselves, or the remembered place would be found on moving cards.
 */
export function useStoryArrival(page) {
  React.useEffect(() => {
    if (typeof Element.prototype.animate !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const met = new WeakSet(), waiting = new Set();
    let still = returnedByHistory();
    const moved = () => { still = false; GESTURES.forEach(name => window.removeEventListener(name, moved)); };
    if (still) GESTURES.forEach(name => window.addEventListener(name, moved, { passive: true }));
    // Run by the scroll itself, before the frame is drawn: an observer would answer after it.
    const look = () => {
      if (!waiting.size) return;
      const edge = window.innerHeight + AHEAD;
      // All are measured before any is moved.
      const reached = [...waiting].map(card => [card, card.getBoundingClientRect()]).filter(([, box]) => box.top < edge);
      let turn = 0;
      for (const [card, box] of reached) {
        waiting.delete(card);
        // One that is above the screen has been passed, or is gone.
        if (!still && box.bottom > 0) card.animate(MOVE, { duration: 600, delay: Math.min(turn++ * STEP, LONGEST), easing: "cubic-bezier(.2, .7, .2, 1)", fill: "backwards" });
      }
    };
    const meet = () => {
      for (const card of page.current.querySelectorAll(CARDS)) if (!met.has(card)) { met.add(card); waiting.add(card); }
      look();
    };
    meet();
    const changes = new MutationObserver(meet), size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(look);
    changes.observe(page.current, { childList: true, subtree: true });
    // A picture that loads or a list that shrinks moves the cards without a scroll.
    size?.observe(page.current);
    window.addEventListener("scroll", look, { passive: true });
    return () => {
      GESTURES.forEach(name => window.removeEventListener(name, moved));
      window.removeEventListener("scroll", look);
      changes.disconnect(); size?.disconnect();
    };
  }, [page]);
}
