import { useCallback, useState } from "react";

const SHOWN_MS = 3600;

export function useToasts() {
  const [toasts, setToasts] = useState([]);
  // The time a toast with a button stays is counted by the toast itself (toasts.jsx):
  // it waits while the reader points at it.
  const [offer, setOffer] = useState(null);

  const addToast = (message, tone = "info") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, SHOWN_MS);
  };
  /** «UZMK удалена — Отменить» (Б.11): one at a time, the newest. */
  const offerUndo = useCallback((message, action, onAction) => setOffer({ id: Date.now(), message, action, onAction }), []);
  const closeOffer = useCallback(() => setOffer(null), []);
  return { addToast, setToasts, toasts, offer, offerUndo, closeOffer };
}
