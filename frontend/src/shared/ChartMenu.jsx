import React from "react";
import { createPortal } from "react-dom";
import { ChartIcon } from "./chartOptions.jsx";

const SHEET = "(max-width: 760px), (max-height: 500px) and (orientation: landscape)";
const STOPS = "button:not(:disabled), input, a[href]";

/**
 * A button of the chart's toolbar and what it opens: a list under it, on a phone a
 * sheet from the bottom of the screen. `open` is the id of the one menu open, `onOpen`
 * gets the next. A press elsewhere and Esc close it, Esc back to the button. `home` is
 * the element in full screen: nothing outside it is visible then.
 */
export function ChartMenu({ id, icon, label, title = label, value = null, open, onOpen, home = null, sheet, wide = false, disabled = false, children, closeLabel }) {
  const isOpen = open === id;
  const buttonRef = React.useRef(null), panelRef = React.useRef(null);
  const [shift, setShift] = React.useState(0);

  React.useLayoutEffect(() => {
    if (!isOpen) return;
    panelRef.current.querySelector(sheet ? "[data-menu-start]" : `[data-menu-start], ${STOPS}`)?.focus({ preventScroll: true });
    if (sheet) return;
    // Under its button, and never past the edge of the window.
    const { right } = panelRef.current.getBoundingClientRect();
    setShift((now) => Math.min(0, now + document.documentElement.clientWidth - 8 - right));
  }, [isOpen, sheet]);

  React.useEffect(() => {
    if (!isOpen) return undefined;
    const inside = (target) => buttonRef.current?.contains(target) || panelRef.current?.contains(target);
    const onPress = (event) => { if (!inside(event.target)) onOpen(null); };
    // Before the drawings and full screen, which listen for Esc too.
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onOpen(null);
      buttonRef.current?.focus({ preventScroll: true });
    };
    const onFocus = (event) => { if (!inside(event.target)) onOpen(null); };
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("focusin", onFocus);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("focusin", onFocus);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [isOpen, onOpen]);

  const onArrow = (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step || event.target.matches("input[type='date']")) return;
    event.preventDefault();
    const stops = [...panelRef.current.querySelectorAll(STOPS)];
    stops[(stops.indexOf(document.activeElement) + step + stops.length) % stops.length]?.focus();
  };
  const panel = isOpen && (
    <div className={`pc-menu ${wide ? "is-wide" : ""} ${sheet ? "is-sheet" : ""}`} ref={panelRef} role="group" aria-label={title}
      data-testid={`chart-menu-${id}`} style={sheet ? undefined : { transform: `translateX(${shift}px)` }} onKeyDown={onArrow}>
      {sheet && (
        <div className="pc-sheet-head">
          <strong>{title}</strong>
          <button type="button" className="pc-sheet-close" aria-label={closeLabel} onClick={() => { onOpen(null); buttonRef.current?.focus({ preventScroll: true }); }}>✕</button>
        </div>
      )}
      <div className="pc-menu-body">{children}</div>
    </div>
  );
  return (
    <div className="pc-slot">
      <button type="button" className={`pc-btn ${isOpen ? "is-open" : ""}`} ref={buttonRef} data-testid={`chart-${id}`} aria-haspopup="true"
        aria-expanded={isOpen} disabled={disabled} onClick={() => onOpen(isOpen ? null : id)}>
        <ChartIcon kind={icon} /><span>{label}</span>{value ? <em>{value}</em> : null}
      </button>
      {sheet ? isOpen && createPortal(<><div className="pc-shade" />{panel}</>, home || document.body) : panel}
    </div>
  );
}
ChartMenu.SHEET = SHEET;

/** One line of a menu: a switch, a choice or an action. */
export function MenuItem({ on = null, color = null, children, note = null, ...rest }) {
  return (
    <button type="button" className={`pc-item ${on ? "is-on" : ""}`} aria-pressed={on ?? undefined} {...rest}>
      {color && <i className="pc-dot" style={{ background: color }} aria-hidden="true" />}
      <span>{children}</span>{note != null && <small>{note}</small>}
      {on != null && <i className="pc-tick" aria-hidden="true" />}
    </button>
  );
}

/** A part of a menu that opens in place. */
export function MenuPart({ title, children, start = false, ...rest }) {
  const [open, setOpen] = React.useState(start);
  const partRef = React.useRef(null), wasOpen = React.useRef(open);
  React.useEffect(() => {
    if (open && !wasOpen.current) partRef.current.scrollIntoView({ block: "nearest" });
    wasOpen.current = open;
  }, [open]);
  return (
    <div className="pc-part" ref={partRef}>
      <button type="button" className="pc-item pc-part-head" aria-expanded={open} onClick={() => setOpen((now) => !now)} {...rest}>
        <span>{title}</span><i className="pc-chevron" aria-hidden="true" />
      </button>
      {open && <div className="pc-part-body">{children}</div>}
    </div>
  );
}
