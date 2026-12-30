import React from "react";

const TYPED = "input, select, textarea, [contenteditable=true]";
const OWN_ARROWS = "[role=menu], [role=toolbar], [role=listbox], [role=tablist]";

/**
 * Space plays and pauses, → gives the next day, B and S open a purchase and a sale (§6д).
 * They belong to the page unless something is typed (Esc leaves the ticket's field), a sheet is open or the tour runs. A
 * button in focus keeps its own space, but for those of the time.
 */
export function useKeys({ active, onToggle, onNext, onSide }) {
  const run = React.useRef(null);
  run.current = (event) => {
    const { target } = event;
    if (!active || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || document.body.classList.contains("bt-touring")) return;
    if (target.closest?.(TYPED)) { if (event.key === "Escape" && target.closest(".sim-ticket") && !target.closest("[role=dialog]")) target.blur(); return; }
    const button = target.closest?.("button, a, [role=button]");
    const act = {
      Space: button && !button.closest(".sim-controls") ? null : () => { if (!event.repeat) onToggle(); },
      ArrowRight: event.shiftKey || target.closest?.(OWN_ARROWS) ? null : onNext,
      KeyB: () => onSide("buy"), KeyS: () => onSide("sell"),
    }[event.code];
    if (!act) return;
    event.preventDefault();
    // The chart would take the arrow for a move to the side, where there is nothing yet.
    event.stopPropagation();
    act();
  };
  React.useEffect(() => {
    const onKey = (event) => run.current(event);
    // Space presses a button on its way up.
    const onUp = (event) => { if (event.code === "Space" && event.target.closest?.(".sim-controls button")) event.preventDefault(); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onUp, true);
    return () => { window.removeEventListener("keydown", onKey, true); window.removeEventListener("keyup", onUp, true); };
  }, []);
}
