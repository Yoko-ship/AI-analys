import React from "react";
import { createPortal } from "react-dom";
import { Icon } from "../ui/Icon.jsx";
import { still } from "../ui/motion.js";
import { useToast } from "../ui/Toast.jsx";
import { placeTip } from "./place.js";

const TourContext = React.createContext(null);
export const useTour = () => React.useContext(TourContext);

/**
 * Gives the tour its steps while the calling screen is on the page:
 * [{ id, title, text, target: a CSS selector, prepare(): opens what the target is in }].
 * `finish` puts back what the steps opened. Steps are read when shown, so they need not be stable.
 */
export function useTourSteps(steps, finish) {
  const { given } = useTour();
  React.useEffect(() => { given.current = { steps, finish }; });
  React.useEffect(() => () => { given.current = null; }, [given]);
}

// Sections open and close in .32 s, and only then is it known where a block ends up.
const APPEARS_MS = 1400, SETTLED_MS = 380, FOLLOWED_MS = 1100, HEADER = 84;

/** Waits for the target to be on the page: what holds it may still be opening. */
function whenThere(selector, isWanted) {
  return new Promise((resolve) => {
    const until = performance.now() + APPEARS_MS;
    const look = () => {
      if (!isWanted()) return;
      const found = document.querySelector(selector);
      if (found?.getClientRects().length) resolve(found);
      else if (performance.now() > until) resolve(null);
      else requestAnimationFrame(look);
    };
    look();
  });
}

function bringIntoView(target) {
  const inside = target.closest(".bt-sheet-body, .bt-popover-body, .bt-tabpanel");
  const behavior = still() ? "auto" : "smooth";
  // A panel that is as long as its text scrolls with the page.
  if (inside && (inside.matches(".bt-sheet-body") || inside.scrollHeight > inside.clientHeight + 1)) { inside.scrollTo({ top: inside.scrollTop + target.getBoundingClientRect().top - inside.getBoundingClientRect().top - 8, behavior }); return; }
  if (target.closest(".bt-sheet")) return;
  const { top, bottom, height } = (target.closest(".bt-popover") || target).getBoundingClientRect();
  if (top >= HEADER && bottom <= innerHeight - 40) return;
  // A tall block shows its beginning; the tip needs the rest of the screen.
  window.scrollTo({ top: Math.max(0, scrollY + top - (height > innerHeight * .45 ? HEADER : (innerHeight - height) / 2)), behavior });
}

function Overlay({ steps, onEnd, copy }) {
  const [at, setAt] = React.useState(0);
  const [target, setTarget] = React.useState(null);
  const [place, setPlace] = React.useState(null);
  const tip = React.useRef(null), next = React.useRef(null), way = React.useRef(1), current = React.useRef(0);
  const step = steps[at], count = steps.length;

  const go = React.useCallback((by) => {
    way.current = by;
    const to = current.current + by;
    if (to < 0) return;
    if (to >= count) { onEnd(true); return; }
    current.current = to;
    setAt(to);
  }, [count, onEnd]);

  React.useEffect(() => {
    let wanted = true;
    setPlace(null);
    steps[at].prepare?.();
    whenThere(steps[at].target, () => wanted).then((found) => {
      if (!wanted) return;
      // Nothing to show here now (no result, say): the tour goes on.
      if (!found) { go(at + way.current < 0 ? 1 : way.current); return; }
      setTarget(found);
      bringIntoView(found);
    });
    return () => { wanted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a step is prepared once, when the tour comes to it
  }, [at]);

  React.useLayoutEffect(() => {
    if (!target) return undefined;
    const follow = () => {
      if (!tip.current) return;
      const seen = target.isConnected ? target : document.querySelector(steps[current.current].target);
      if (seen) setPlace(placeTip(seen.getBoundingClientRect(), { width: tip.current.offsetWidth, height: tip.current.offsetHeight }, { width: innerWidth, height: innerHeight },
        { sheet: seen.closest(".bt-sheet")?.getBoundingClientRect() || null }));
    };
    const until = performance.now() + FOLLOWED_MS;
    const settled = setTimeout(() => { if (target.isConnected) bringIntoView(target); }, SETTLED_MS);
    let frame = requestAnimationFrame(function again() { follow(); if (performance.now() < until) frame = requestAnimationFrame(again); });
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => { clearTimeout(settled); cancelAnimationFrame(frame); window.removeEventListener("scroll", follow, true); window.removeEventListener("resize", follow); };
  }, [target, at, steps]);

  // The sheet a step opens takes the focus; the tour takes it back.
  const ready = Boolean(place);
  React.useEffect(() => { if (ready) next.current?.focus({ preventScroll: true }); }, [ready, at]);
  React.useEffect(() => {
    const onKey = (event) => {
      const run = { Escape: () => onEnd(false), ArrowRight: () => go(1), ArrowLeft: () => go(-1) }[event.key];
      if (event.key === "Tab") {
        const buttons = [...tip.current.querySelectorAll("button")], to = buttons.indexOf(document.activeElement) + (event.shiftKey ? -1 : 1);
        buttons[(to + buttons.length) % buttons.length].focus();
      } else if (!run) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      run?.();
    };
    // A sheet that closes gives the focus back to what opened it: it stays with the tour.
    const onFocus = (event) => { if (tip.current && !tip.current.contains(event.target)) next.current.focus({ preventScroll: true }); };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus);
    return () => { window.removeEventListener("keydown", onKey, true); document.removeEventListener("focusin", onFocus); };
  }, [go, onEnd]);

  return createPortal(
    <div className={`bt-tour ${ready ? "is-ready" : ""}`} data-testid="bt-tour" data-step={step.id} data-uzt-skip="">
      <div className="bt-tour-hole" style={place?.hole} />
      <div className="bt-tour-arrow" style={place?.arrow} aria-hidden="true"><svg viewBox="0 0 44 44" fill="none"><path d="M22 4v30M10 23l12 13 12-13" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /></svg></div>
      <div className="bt-tour-tip" ref={tip} role="dialog" aria-modal="true" aria-labelledby="bt-tour-title" aria-describedby="bt-tour-text" style={place?.tip}>
        <small>{copy.of(at + 1, count)}{at === 0 && ` · ${copy.keys}`}</small>
        <h2 id="bt-tour-title">{step.title}</h2><p id="bt-tour-text">{step.text}</p>
        <div className="bt-tour-buttons">
          <button type="button" className="bt-button" onClick={() => (at ? go(-1) : onEnd(false))}>{at ? copy.previous : copy.skip}</button>
          <button type="button" className="bt-button is-main" ref={next} onClick={() => go(1)}>{at === count - 1 ? copy.done : copy.next}</button>
        </div>
      </div>
    </div>, document.body);
}

/** Holds the tour of the screen shown now and its button in the site's header. */
export function TourProvider({ copy, children }) {
  const given = React.useRef(null);
  const [steps, setSteps] = React.useState(null);
  const [slot, setSlot] = React.useState(null);
  const button = React.useRef(null);
  const toast = useToast();
  React.useLayoutEffect(() => setSlot(document.getElementById("topbar-page-slot")), []);
  const value = React.useMemo(() => ({ given, touring: Boolean(steps) }), [steps]);
  const start = () => { if (given.current?.steps.length) { document.body.classList.add("bt-touring"); setSteps(given.current.steps); } };
  const end = React.useCallback((finished) => {
    document.body.classList.remove("bt-touring");
    setSteps(null);
    given.current?.finish?.();
    if (finished) toast(copy.finished);
  }, [toast, copy]);
  React.useEffect(() => () => document.body.classList.remove("bt-touring"), []);
  const touring = Boolean(steps), toured = React.useRef(false);
  React.useEffect(() => {
    if (toured.current && !touring) button.current?.focus({ preventScroll: true });
    toured.current = touring;
  }, [touring]);
  return (
    <TourContext.Provider value={value}>
      {children}
      {slot && createPortal(<button type="button" className="bt-tour-button" ref={button} onClick={start} data-testid="bt-tour-start" aria-label={copy.open} title={copy.open}><Icon name="circle-help" size={17} /><span>{copy.open}</span></button>, slot)}
      {steps && <Overlay steps={steps} onEnd={end} copy={copy} />}
    </TourContext.Provider>
  );
}
