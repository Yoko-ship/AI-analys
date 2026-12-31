import React from "react";

const STEP = 30;

/** The height of what stands under a divider, kept in this browser: [height, setHeight]. */
export function usePanelHeight(key, { min, max, first }) {
  const within = React.useCallback((value) => Math.trunc(Math.min(max, Math.max(min, value))), [min, max]);
  const [height, setHeight] = React.useState(() => {
    try { const kept = Number(localStorage.getItem(key)); return kept ? within(kept) : first; } catch { return first; }
  });
  const change = React.useCallback((value) => {
    const next = within(value);
    setHeight(next);
    try { localStorage.setItem(key, String(next)); } catch { /* storage blocked: for this visit only */ }
  }, [key, within]);
  return [height, change];
}

/** The line between the chart and what is under it: dragged, or moved by the arrows; higher is more for the lower part. */
export function Divider({ height, onChange, min, max, label }) {
  const held = React.useRef(null);
  const onPointerDown = (event) => {
    if (event.button) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current = { y: event.clientY, height };
  };
  const onPointerMove = (event) => { if (held.current) onChange(held.current.height + held.current.y - event.clientY); };
  const drop = () => { held.current = null; };
  const onKeyDown = (event) => {
    const to = { ArrowUp: height + STEP, ArrowDown: height - STEP, Home: max, End: min }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(to);
  };
  return (
    <div className="bt-divider" role="separator" aria-orientation="horizontal" aria-label={label} aria-valuenow={height} aria-valuemin={min} aria-valuemax={max} tabIndex={0} data-testid="bt-divider"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={drop} onPointerCancel={drop} onKeyDown={onKeyDown}><i aria-hidden="true" /></div>
  );
}
