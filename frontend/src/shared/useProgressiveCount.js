import { useCallback, useEffect, useState } from "react";
import { returnedByHistory } from "../lib/historyReturn.js";

// Enough to keep new rows ahead of a fast wheel or trackpad.
const AHEAD = "1200px 0px";
// How far the reader had got in each list, for the browser's Back button.
const reached = new Map();

/**
 * How many items of a long list to draw: the first screen now, more as the
 * reader approaches the end. Put `sentinel` on an element right after the list,
 * outside any horizontally scrolling wrapper.
 */
export function useProgressiveCount(total, { name, initial, step }) {
  // Back must find the page as tall as it was, or the browser cannot return
  // the reader to the row they left.
  const [limit, setLimit] = useState(() => returnedByHistory() ? Math.max(initial, reached.get(name) || 0) : initial);
  const [node, setNode] = useState(null);
  const sentinel = useCallback(element => setNode(element), []);
  const more = limit < total;
  useEffect(() => { reached.set(name, limit); }, [name, limit]);
  useEffect(() => {
    if (!node || !more) return undefined;
    if (typeof IntersectionObserver === "undefined") { setLimit(total); return undefined; }
    // Observing again after every step also covers a sentinel that is still
    // within reach: the observer reports only changes.
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setLimit(value => value + step);
    }, { rootMargin: AHEAD });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, more, limit, step, total]);
  return { count: Math.min(limit, total), more, sentinel };
}
