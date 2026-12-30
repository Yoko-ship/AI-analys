import React from "react";

/** Where notifications are shown: in the sheet opened last, which hides the rest of the page from the keyboard and screen readers. */
export const ToastPlace = React.createContext(() => () => {});

/** The element of an open sheet that takes the notifications while it is open. */
export function useToastPlace(element, open) {
  const enter = React.useContext(ToastPlace);
  React.useLayoutEffect(() => (open && element ? enter(element) : undefined), [enter, element, open]);
}
