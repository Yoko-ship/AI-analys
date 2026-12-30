import React from "react";
import { createPortal } from "react-dom";
import { ToastPlace } from "./toastPlace.js";

const ToastContext = React.createContext(() => {});
export const useToast = () => React.useContext(ToastContext);

const SHOWN_MS = 3200, UNDO_MS = 6000;

/** toast(text, { action, onAction, ms }) — one at a time, the newest, over the page or in the sheet that is open. */
export function ToastProvider({ children }) {
  const [now, setNow] = React.useState(null);
  const [page, setPage] = React.useState(null);
  const [sheets, setSheets] = React.useState([]);
  const count = React.useRef(0);
  const show = React.useCallback((text, options = {}) => setNow({ id: (count.current += 1), text, ...options }), []);
  const close = React.useCallback(() => setNow(null), []);
  const enter = React.useCallback((element) => {
    setSheets((all) => [...all, element]);
    return () => setSheets((all) => all.filter((one) => one !== element));
  }, []);
  const place = sheets.at(-1) || page;
  return (
    <ToastContext.Provider value={show}>
      <ToastPlace.Provider value={enter}>{children}</ToastPlace.Provider>
      {createPortal(<div ref={setPage} role="status" />, document.body)}
      {now && place && <Toast key={now.id} now={now} place={place} inSheet={place !== page} onClose={close} />}
    </ToastContext.Provider>
  );
}

function Toast({ now, place, inSheet, onClose }) {
  const box = React.useRef(null), button = React.useRef(null);
  const [held, setHeld] = React.useState(false);
  React.useEffect(() => {
    if (held) return undefined;
    const timer = setTimeout(onClose, now.ms || (now.action ? UNDO_MS : SHOWN_MS));
    return () => clearTimeout(timer);
  }, [now, held, onClose]);
  // What was pressed may be gone, as a deleted row is: the way back takes the focus over.
  React.useEffect(() => { if (document.activeElement === document.body) button.current?.focus({ preventScroll: true }); }, []);
  // It does not leave while someone is on it, by the keyboard or by the mouse.
  const check = () => setHeld(Boolean(box.current?.matches(":hover") || box.current?.querySelector(":focus-visible")));
  const act = () => {
    const sheet = place.parentElement.querySelector(".bt-sheet");
    now.onAction();
    onClose();
    if (inSheet) sheet?.focus({ preventScroll: true });
  };
  return createPortal(
    // Over an open sheet it comes from the top: the sheet's buttons are at the bottom.
    <div className={`bt-toast ${inSheet ? "is-top" : ""}`} ref={box} data-testid="bt-toast" onFocus={check} onBlur={() => requestAnimationFrame(check)} onMouseEnter={check} onMouseLeave={check}>
      <span>{now.text}</span>
      {now.action && <button type="button" ref={button} onClick={act}>{now.action}</button>}
    </div>, place);
}
