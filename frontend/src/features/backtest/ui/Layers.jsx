import React from "react";
import { useMediaQuery } from "../../../shared/useMediaQuery.js";
import { Sheet } from "./Sheet.jsx";
import { useEscape } from "./escape.js";
import { useLeaving } from "./motion.js";

const Layers = React.createContext(null);
export const PHONE = "(max-width: 900px)";
const POPOVER_MS = 260;

/** One popover or sheet is open at a time; `open` names it. */
export function LayersProvider({ children }) {
  const phone = useMediaQuery(PHONE);
  const [open, setOpen] = React.useState(null);
  const value = React.useMemo(() => ({ phone, open, show: setOpen, hide: () => setOpen(null),
    toggle: (name) => setOpen((now) => (now === name ? null : name)) }), [phone, open]);
  return <Layers.Provider value={value}>{children}</Layers.Provider>;
}

export const useLayers = () => React.useContext(Layers);

/** A button with what it opens: a popover under it on a computer, a sheet on a phone. */
export function Popup({ name, title, closeLabel, button, align = "left", className = "", footer = null, children }) {
  const { phone, open, hide, toggle } = useLayers();
  const isOpen = open === name;
  const root = React.useRef(null);
  const id = React.useId();
  const trigger = React.cloneElement(button, { type: "button", "aria-expanded": isOpen, "aria-haspopup": "dialog",
    "aria-controls": isOpen ? id : undefined, onClick: () => toggle(name) });
  return (
    <div className={`bt-popup ${className}`} ref={root} data-popup={name}>
      {trigger}
      {phone ? <Sheet open={isOpen} name={name} title={title} closeLabel={closeLabel} onClose={hide} footer={footer}>{children}</Sheet>
        : <Popover id={id} root={root} open={isOpen} title={title} align={align} onClose={hide} footer={footer}>{children}</Popover>}
    </div>
  );
}

function Popover({ id, root, open, title, align, onClose, footer, children }) {
  const { mounted, shown } = useLeaving(open, POPOVER_MS);
  const box = React.useRef(null);
  const close = React.useRef(onClose);
  close.current = onClose;
  const back = () => { root.current?.querySelector("button")?.focus({ preventScroll: true }); onClose(); };
  useEscape(open, back);
  React.useEffect(() => {
    if (!open) return undefined;
    const away = (event) => {
      if (!root.current?.contains(event.target) && !event.target.closest(".bt-tour, .bt-toast")) close.current();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, root]);
  if (!mounted) return null;
  return (
    <div id={id} ref={box} className={`bt-popover is-${align} ${shown ? "is-shown" : ""}`} role="dialog" aria-label={title}>
      <div className="bt-popover-title">{title}</div>
      {footer ? <><div className="bt-popover-body">{children}</div>{footer}</> : children}
    </div>
  );
}
