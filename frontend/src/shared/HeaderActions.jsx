import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

/** Puts a page's own buttons into the header's slot (`#topbar-page-slot`). */
export function HeaderActions({ children }) {
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => setSlot(document.getElementById("topbar-page-slot")), []);
  return slot ? createPortal(children, slot) : null;
}
