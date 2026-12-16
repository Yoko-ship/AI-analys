import React from "react";
import { returnedByHistory } from "../../lib/historyReturn.js";

const CARDS = ".region-bar, .newsdesk-lead, .newsdesk-card, .stream-story, .ce-story";
const MOVE = [{ opacity: 0, transform: "translateY(26px)" }, { opacity: 1, transform: "none" }];
const STEP = 50, LONGEST = 400;
const GESTURES = ["wheel", "touchmove", "pointerdown", "keydown"];

/**
 * Cards and lines rise as they come on the screen. Nothing is hidden while it
 * waits for its turn, so a page whose motion never starts is still complete.
 * A reader who came Back sees the page as they left it: nothing rises until they
 * move it themselves, or the remembered place would be found on moving cards.
 */
export function useStoryArrival(page) {
  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || typeof Element.prototype.animate !== "function"
      || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    const met = new WeakSet();
    let still = returnedByHistory();
    const moved = () => { still = false; GESTURES.forEach(name => window.removeEventListener(name, moved)); };
    if (still) GESTURES.forEach(name => window.addEventListener(name, moved, { passive: true }));
    const rise = (card, turn = 0) => card.animate(MOVE, { duration: 600, delay: Math.min(turn * STEP, LONGEST), easing: "cubic-bezier(.2, .7, .2, 1)", fill: "backwards" });
    const entering = new IntersectionObserver(entries => entries.filter(entry => entry.isIntersecting).forEach((entry, turn) => {
      entering.unobserve(entry.target);
      // One scrolled past from below has been seen already.
      if (!still && entry.boundingClientRect.top > 0) rise(entry.target, turn);
    }));
    const meet = () => {
      const fresh = [...page.current.querySelectorAll(CARDS)].filter(card => !met.has(card));
      // All are measured before any is moved.
      const onScreen = fresh.map(card => { const { top, bottom } = card.getBoundingClientRect(); return top < window.innerHeight && bottom > 0; });
      let turn = 0;
      fresh.forEach((card, i) => {
        met.add(card);
        if (!onScreen[i]) entering.observe(card); else if (!still) rise(card, turn++);
      });
    };
    meet();
    const changes = new MutationObserver(meet);
    changes.observe(page.current, { childList: true, subtree: true });
    return () => { GESTURES.forEach(name => window.removeEventListener(name, moved)); changes.disconnect(); entering.disconnect(); };
  }, [page]);
}
