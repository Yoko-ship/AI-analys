import React from "react";

const inHistory = () => window.history.state?.eventCard || null;

/** The open event card is a step in the history: Back closes it, and Back from a company's page returns to it. */
export function useEventCard() {
  const [event, setEvent] = React.useState(inHistory), closing = React.useRef(null);
  React.useEffect(() => {
    const onPop = () => {
      const after = closing.current;
      closing.current = null;
      setEvent(inHistory());
      after?.();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // One card leads to another of the same company without adding a step.
  const open = React.useCallback(next => {
    window.history[inHistory() ? "replaceState" : "pushState"]({ ...window.history.state, eventCard: next }, "");
    setEvent(next);
  }, []);
  // `after` runs once the card is gone and the page has its scroll back.
  const close = React.useCallback((after = () => {}) => {
    if (closing.current) return;
    closing.current = after;
    window.history.back();
  }, []);
  return { event, open, close };
}
