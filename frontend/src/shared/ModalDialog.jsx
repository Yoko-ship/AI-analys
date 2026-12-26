import { useId, useLayoutEffect, useRef } from "react";
import "./modalDialog.css";

/**
 * A dialog over the page: the browser's own <dialog>, which holds the focus inside,
 * closes on Esc and gives the focus back. A press outside it closes it too.
 */
export function ModalDialog({ title, closeLabel, onClose, busy = false, wide = false, children }) {
  const dialog = useRef(null), id = useId(), pressed = useRef(false);
  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    element.querySelector("[data-autofocus]")?.focus();
    return () => element.close();
  }, []);
  const close = () => { if (!busy) onClose(); };
  return <dialog ref={dialog} className={`modal-dialog${wide ? " is-wide" : ""}`} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); close(); }}
    // Selecting text and letting go outside is not a press outside.
    onPointerDown={event => { pressed.current = event.target === event.currentTarget; }}
    onClick={event => { if (event.target === event.currentTarget && pressed.current) close(); }}>
    <div className="modal-dialog-body">
      <header><h2 id={id}>{title}</h2><button type="button" className="modal-dialog-close" aria-label={closeLabel} onClick={close}>✕</button></header>
      {children}
    </div>
  </dialog>;
}
