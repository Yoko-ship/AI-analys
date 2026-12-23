import { useCallback, useEffect, useState } from "react";

/** Sessions whose minute candles were not saved, a page of them at a time. */
export function useMinuteGaps(apiFetch) {
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ data: null, error: false });
  useEffect(() => {
    let alive = true;
    setState({ data: null, error: false });
    apiFetch(`/api/admin/minutes/missing?limit=30&offset=${offset}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || !data?.ok) throw new Error(`HTTP ${res.status}`);
        if (alive) setState({ data, error: false });
      })
      .catch(() => { if (alive) setState({ data: null, error: true }); });
    return () => { alive = false; };
  }, [apiFetch, offset, attempt]);
  return { ...state, offset, setOffset, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
