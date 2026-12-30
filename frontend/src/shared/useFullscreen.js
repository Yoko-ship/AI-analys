import React from "react";
import { FULL_MS, appear } from "../charts/motion.js";

const FULL_CLASS = "chart-fullscreen";
// Another security picked from the list in full screen opens in full screen too.
let carried = false;

const leaveNative = () => { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };

/**
 * An element over the whole window: [isFull, toggle, keep]. The layout is the full
 * screen (the class is the caller's); the browser's own only hides its bars where it is
 * offered. iPhone Safari has no such thing, and in-app browsers may never answer, so
 * nothing waits for it. Esc leaves, unless something open took the key first. `keep()`
 * before going to another page of the kind: it opens full too.
 */
export function useFullscreen(ref) {
  const [isFull, setFull] = React.useState(() => carried);
  const wanted = React.useRef(isFull);
  wanted.current = isFull;
  const native = React.useRef(false);

  const enterNative = React.useCallback(() => {
    // Esc is then ours to give to an open menu; a browser without the lock leaves at once.
    try {
      ref.current?.requestFullscreen?.()?.then?.(() => navigator.keyboard?.lock?.(["Escape"]))?.catch?.(() => {});
    } catch { /* the layout already fills the window */ }
  }, [ref]);

  React.useEffect(() => {
    if (carried) { carried = false; enterNative(); }
    const onChange = () => {
      if (document.fullscreenElement === ref.current && ref.current) {
        // The browser can take a moment; a reader who has left by then stays out.
        if (!wanted.current) { leaveNative(); return; }
        native.current = true;
      } else if (native.current) {
        native.current = false;
        setFull(false);
      }
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [ref, enterNative]);

  const first = React.useRef(true);
  React.useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    appear(ref.current, isFull ? { opacity: 0.35, transform: "scale(.985)" } : { opacity: 0.35 }, FULL_MS);
  }, [isFull, ref]);

  React.useEffect(() => {
    if (!isFull) return undefined;
    const { overflow } = document.body.style;
    const onKey = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      leaveNative();
      setFull(false);
    };
    document.body.style.overflow = "hidden";
    document.body.classList.add(FULL_CLASS);
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      document.body.classList.remove(FULL_CLASS);
      document.removeEventListener("keydown", onKey);
    };
  }, [isFull]);

  const toggle = React.useCallback(() => {
    if (wanted.current) { setFull(false); leaveNative(); return; }
    setFull(true);
    enterNative();
  }, [enterNative]);
  const keep = React.useCallback(() => { carried = wanted.current; }, []);
  return [isFull, toggle, keep];
}
