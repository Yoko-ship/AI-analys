import { useEffect, useId, useRef, useState } from "react";
import { still } from "../shared/motion/arrival.js";
import { createCopy } from "./createCopy.js";
import "./createMenu.css";

const ICONS = {
  trade: "M12 5v14M5 12h14",
  alert: "M6 9a6 6 0 0 1 12 0c0 6 3 7 3 7H3s3-1 3-7M10 20h4",
  compare: "M7 20V10M12 20V4M17 20v-7M4 20h16",
};

/** «+ Создать» in the header (Б.2): a trade, a price alert, a comparison. */
export function CreateMenu({ language, open, onOpenChange, onPick }) {
  const copy = createCopy(language), id = useId();
  const wrap = useRef(null), panel = useRef(null), button = useRef(null);
  // The menu is taken off the page after it has faded, not at the press.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    if (open) { setDrawn(true); return undefined; }
    const element = panel.current;
    if (!element || still()) { setDrawn(false); return undefined; }
    const run = element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: "forwards" });
    run.finished.then(() => setDrawn(false), () => {});
    return () => run.cancel();
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = event => { if (!wrap.current?.contains(event.target)) onOpenChange(false); };
    const onKey = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onOpenChange(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", onKey); };
  }, [open, onOpenChange]);
  const items = () => [...(panel.current?.querySelectorAll("[role=menuitem]") || [])];
  const focusItem = at => { const all = items(); all[(at + all.length) % all.length]?.focus(); };
  const openFrom = at => { onOpenChange(true); requestAnimationFrame(() => requestAnimationFrame(() => focusItem(at))); };
  const onKeyDown = event => {
    const at = items().indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (event.key === "Tab") onOpenChange(false);
    if (to === undefined) return;
    event.preventDefault();
    focusItem(to);
  };
  return <div className="create-wrap" ref={wrap}>
    <button ref={button} type="button" className="create-button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={event => { if (open) onOpenChange(false); else if (event.detail === 0) openFrom(0); else onOpenChange(true); }}
      onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); openFrom(event.key === "ArrowDown" ? 0 : -1); } }}>
      <span aria-hidden="true">+</span> <span className="create-word">{copy.create}</span>
    </button>
    {(open || drawn) && <div className="create-menu" id={id} role="menu" aria-label={copy.create} ref={panel} inert={open ? undefined : ""} onKeyDown={onKeyDown}>
      {["trade", "alert", "compare"].map((key, i) => <button type="button" role="menuitem" tabIndex={-1} key={key} style={{ "--i": i }}
        onClick={() => { onOpenChange(false); button.current?.focus(); onPick(key); }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[key]} /></svg>{copy[key]}</button>)}
    </div>}
  </div>;
}
