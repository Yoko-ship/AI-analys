import { useEffect, useRef } from "react";

// What is open, in the order it was opened: Esc closes the top one only. A field marked
// `data-own-escape` has a use of its own for the key, and comes first.
const open = [];
let listening = false;

function onKey(event) {
  if (event.key !== "Escape" || event.defaultPrevented || !open.length || event.target.closest?.("[data-own-escape]")) return;
  event.preventDefault();
  event.stopPropagation();
  open.at(-1).current();
}

export function useEscape(active, close) {
  const run = useRef(close);
  run.current = close;
  useEffect(() => {
    if (!active) return undefined;
    if (!listening) { document.addEventListener("keydown", onKey, true); listening = true; }
    const entry = run;
    open.push(entry);
    return () => {
      open.splice(open.indexOf(entry), 1);
      if (!open.length) { document.removeEventListener("keydown", onKey, true); listening = false; }
    };
  }, [active]);
}
