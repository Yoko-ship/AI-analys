import React from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon.jsx";
import { useEscape } from "./escape.js";
import { SHEET_MS, useLeaving } from "./motion.js";
import { useToastPlace } from "./toastPlace.js";

const FOCUSABLE = "button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex='0']";
const CLOSE_PX = 110, FLICK = 0.5;

/** The page under an open sheet does not scroll. */
function useStillPage(active) {
  React.useLayoutEffect(() => {
    if (!active) return undefined;
    const { overflow } = document.body.style, root = document.documentElement.style.overflow;
    document.body.style.overflow = document.documentElement.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; document.documentElement.style.overflow = root; };
  }, [active]);
}

/** How much of the screen the phone's keyboard takes, for the sheet to stand on it. */
function useKeyboard(active) {
  const [taken, setTaken] = React.useState(0);
  React.useEffect(() => {
    const view = window.visualViewport;
    if (!active || !view) return undefined;
    const read = () => setTaken(view.scale > 1.01 ? 0 : Math.max(0, Math.floor(innerHeight - view.height - view.offsetTop)));
    read();
    view.addEventListener("resize", read);
    view.addEventListener("scroll", read);
    return () => { view.removeEventListener("resize", read); view.removeEventListener("scroll", read); setTaken(0); };
  }, [active]);
  return taken;
}

/**
 * A sheet from the bottom of a phone's screen: closes by a pull down, by its cross, by a
 * press on the shade and by Esc; on its way out it is no dialog any more. Notifications are shown inside it. `footer` stays in sight while the rest scrolls.
 */
export function Sheet({ open, title, closeLabel, onClose, footer = null, children, name, inert = false }) {
  const { mounted, shown } = useLeaving(open, SHEET_MS);
  const box = React.useRef(null), shade = React.useRef(null), drag = React.useRef(null);
  const [notes, setNotes] = React.useState(null);
  const id = React.useId();
  const keyboard = useKeyboard(open);
  useStillPage(open);
  useEscape(open, onClose);
  useToastPlace(notes, open);

  // Tab goes round inside the sheet and its notification. Heard on the document: what had
  // the focus may be gone, as a deleted row is.
  React.useEffect(() => {
    if (!open || inert) return undefined;
    const onTab = (event) => {
      const at = document.activeElement, layer = box.current?.parentElement;
      if (event.key !== "Tab" || !layer || (!layer.contains(at) && at.closest("[role=dialog]"))) return;
      const all = [...layer.querySelectorAll(FOCUSABLE)].filter((item) => item.getClientRects().length && !item.closest("[inert]"));
      const index = all.indexOf(at);
      if (event.shiftKey ? index > 0 : index >= 0 && index < all.length - 1) return;
      if (!event.shiftKey && index < 0 && at === box.current) return;
      event.preventDefault();
      all[event.shiftKey ? all.length - 1 : 0]?.focus();
    };
    document.addEventListener("keydown", onTab);
    return () => document.removeEventListener("keydown", onTab);
  }, [open, inert]);

  React.useEffect(() => {
    if (!open) return undefined;
    const back = document.activeElement;
    box.current?.focus({ preventScroll: true });
    return () => { if (back?.isConnected) back.focus?.({ preventScroll: true }); };
  }, [open]);
  // The field being typed in stays over the keyboard.
  React.useEffect(() => {
    const field = document.activeElement;
    if (keyboard && box.current?.contains(field) && field.matches("input, select")) field.scrollIntoView({ block: "center" });
  }, [keyboard]);

  if (!mounted) return null;

  const onDown = (event) => {
    if (event.target.closest("button")) return;
    drag.current = { y: event.clientY, at: event.timeStamp, by: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
    box.current.classList.add("is-dragged");
  };
  const onMove = (event) => {
    if (!drag.current) return;
    drag.current.by = Math.max(0, event.clientY - drag.current.y);
    box.current.style.transform = `translateY(${drag.current.by}px)`;
    shade.current.style.opacity = String(1 - drag.current.by / box.current.offsetHeight);
  };
  const onUp = (event) => {
    const held = drag.current;
    if (!held) return;
    drag.current = null;
    box.current.classList.remove("is-dragged");
    box.current.style.transform = shade.current.style.opacity = "";
    const quick = held.by > 24 && held.by / Math.max(1, event.timeStamp - held.at) > FLICK;
    if (event.type === "pointerup" && (held.by > CLOSE_PX || quick)) onClose();
  };
  return createPortal(
    <div className={`bt-layer ${shown ? "is-shown" : ""}`} data-sheet={name} data-uzt-skip="" role="dialog" aria-modal="true" aria-hidden={!open || undefined} aria-labelledby={id}>
      <div ref={setNotes} role="status" />
      <div className="bt-shade" ref={shade} onClick={onClose} data-testid="bt-shade" />
      <div className="bt-sheet" tabIndex={-1} ref={box}
        style={{ "--bt-keyboard": `${keyboard}px` }} {...(inert ? { inert: "" } : null)}>
        <header className="bt-grab" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <i aria-hidden="true" /><b id={id}>{title}</b>
          <button type="button" className="bt-close" aria-label={closeLabel} onClick={onClose}><Icon name="x" /></button>
        </header>
        <div className="bt-sheet-body">{children}</div>
        {footer && <footer className="bt-sheet-foot">{footer}</footer>}
      </div>
    </div>, document.body);
}
