import React from "react";
import "./strip.css";
import { stripSight, stripTarget } from "./stripMotion.js";

const matches = query => typeof window !== "undefined" && window.matchMedia(query).matches;
const calm = () => matches("(prefers-reduced-motion: reduce)");

/**
 * One row wider than the page. With a mouse it follows the cursor: its right
 * end is at the right, its start at the left. The arrows move it by a screen,
 * a finger swipes it, and the keyboard goes through the buttons inside.
 */
export function Strip({ className = "", label, labels, progress = false, children }) {
  const row = React.useRef(null), glide = React.useRef({ frame: 0, to: 0 });
  const [sight, setSight] = React.useState({ earlier: false, later: false, start: 0, size: 1 });
  const measure = React.useCallback(() => {
    const el = row.current;
    if (el) setSight(was => {
      const now = stripSight(el.scrollLeft, el.clientWidth, el.scrollWidth);
      return Object.keys(now).every(key => now[key] === was[key]) ? was : now;
    });
  }, []);
  React.useEffect(measure);
  React.useEffect(() => {
    const motion = glide.current;
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(row.current);
    return () => { observer?.disconnect(); cancelAnimationFrame(motion.frame); };
  }, [measure]);

  const stop = () => { cancelAnimationFrame(glide.current.frame); glide.current.frame = 0; };
  const follow = event => {
    const el = row.current;
    if (event.pointerType !== "mouse" || calm() || el.scrollWidth <= el.clientWidth + 1) return;
    const { left, width } = el.getBoundingClientRect();
    glide.current.to = stripTarget(event.clientX, { left, width, scroll: el.scrollWidth });
    if (glide.current.frame) return;
    const step = () => {
      const rest = glide.current.to - el.scrollLeft;
      if (Math.abs(rest) < 1) { glide.current.frame = 0; return; }
      // Whole pixels: a browser may drop the fraction, and the row would never arrive.
      el.scrollLeft += Math.sign(rest) * Math.max(1, Math.abs(rest) * .12);
      glide.current.frame = requestAnimationFrame(step);
    };
    glide.current.frame = requestAnimationFrame(step);
  };
  const page = side => { stop(); row.current.scrollBy({ left: side * row.current.clientWidth * .8, behavior: calm() ? "auto" : "smooth" }); };
  // The arrows repeat what the buttons in the row already give the keyboard.
  const arrow = (side, sign, name, shown) => shown && <button type="button" className={`strip-arrow is-${side}`} tabIndex={-1} aria-label={name} onClick={() => page(sign)}>{sign < 0 ? "‹" : "›"}</button>;

  return <div className={`strip${sight.earlier ? " has-earlier" : ""}${sight.later ? " has-later" : ""}`}>
      <div className={`strip-row ${className}`} ref={row} role="group" aria-label={label} onScroll={measure} onPointerMove={follow} onPointerLeave={stop}>{children}</div>
      {arrow("earlier", -1, labels.earlier, sight.earlier)}
      {arrow("later", 1, labels.later, sight.later)}
      {progress && sight.size < 1 && <div className="strip-progress" aria-hidden="true"><i style={{ left: `${100 * sight.start}%`, width: `${100 * sight.size}%` }} /></div>}
    </div>;
}
