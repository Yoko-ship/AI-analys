import { useEffect, useRef, useState } from "react";
import { still } from "../shared/motion/arrival.js";
import { t } from "../shared/i18n.jsx";
import "./undoToast.css";

function ToastStack({ toasts, onDismiss, language }) {
  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="true">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast-${toast.tone} show`}>
          <div className="toast-label">{toast.tone === "error" ? t(language, "toasts.error") : toast.tone === "success" ? t(language, "toasts.success") : t(language, "toasts.info")}</div>
          <div className="toast-message">{toast.message}</div>
          <button className="toast-close" type="button" onClick={() => onDismiss(toast.id)}>
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

const OFFER_MS = 8000;

/** A toast that can take back what it reports. Stays while pointed at or focused. */
function UndoToast({ offer, onClose }) {
  const box = useRef(null);
  const [held, setHeld] = useState(false);
  const leave = (then) => {
    const element = box.current;
    if (!element || still()) { then(); return; }
    element.animate([{ transform: "none" }, { transform: "translateY(70px)", opacity: 0 }], { duration: 250, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" }).finished.then(then, then);
  };
  useEffect(() => {
    if (held) return undefined;
    const timer = setTimeout(() => leave(onClose), OFFER_MS);
    return () => clearTimeout(timer);
  }, [offer.id, held, onClose]);
  return <div className="undo-toast" ref={box} role="status" key={offer.id}
    onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <span>{offer.message}</span>
    <button type="button" onClick={() => { offer.onAction(); leave(onClose); }}>{offer.action}</button>
  </div>;
}

export { ToastStack, UndoToast };
