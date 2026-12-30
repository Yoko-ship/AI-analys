import React from "react";
import { createPortal } from "react-dom";
import { useLayers } from "./Layers.jsx";

const ToastContext = React.createContext(() => {});
export const useToast = () => React.useContext(ToastContext);

const SHOWN_MS = 3200, UNDO_MS = 6000;

/** toast(text, { action, onAction, ms }) — one at a time, the newest. */
export function ToastProvider({ children }) {
  const [now, setNow] = React.useState(null);
  const count = React.useRef(0);
  const show = React.useCallback((text, options = {}) => setNow({ id: (count.current += 1), text, ...options }), []);
  const close = React.useCallback(() => setNow(null), []);
  return <ToastContext.Provider value={show}>{children}{now && <Toast key={now.id} now={now} onClose={close} />}</ToastContext.Provider>;
}

function Toast({ now, onClose }) {
  const { phone, open } = useLayers();
  React.useEffect(() => {
    const timer = setTimeout(onClose, now.ms || (now.action ? UNDO_MS : SHOWN_MS));
    return () => clearTimeout(timer);
  }, [now, onClose]);
  return createPortal(
    // Over an open sheet it comes from the top: the sheet's buttons are at the bottom.
    <div className={`bt-toast ${phone && open ? "is-top" : ""}`} role="status" data-testid="bt-toast">
      <span>{now.text}</span>
      {now.action && <button type="button" onClick={() => { now.onAction(); onClose(); }}>{now.action}</button>}
    </div>, document.body);
}
