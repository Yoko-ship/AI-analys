import { useCallback, useEffect, useState } from 'react';
import { dataFetch } from '../../session/dataFetch.js';
import { pageData } from '../../lib/pageData.js';

const SUMMARY = '/api/landing';
const STALE_AFTER = 5 * 60_000;

/** The public summary the page opens with, for every reader; re-read when the
 *  reader comes back to a page that has been open for a while. */
export function useLandingSummary() {
  const [state, setState] = useState(() => {
    const kept = pageData.peek(SUMMARY);
    return { status: kept ? 'ready' : 'loading', data: kept || null };
  });
  const [request, setRequest] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const keep = pageData.keeper(SUMMARY);
    let readAt = Date.now();
    dataFetch(SUMMARY, { signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error('Summary unavailable');
        // A half the server could not read must not replace one already on screen.
        setState(previous => {
          const merged = { issuers: data.issuers ?? previous.data?.issuers ?? null,
            market: data.market ?? previous.data?.market ?? null, news: data.news ?? previous.data?.news ?? null };
          keep(merged);
          return { status: 'ready', data: merged };
        });
      })
      .catch(error => {
        if (error.name !== 'AbortError') setState(previous => previous.data ? previous : { status: 'error', data: null });
      })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    const refresh = () => {
      if (document.visibilityState === 'visible' && Date.now() - readAt > STALE_AFTER) { readAt = Date.now(); setRequest(n => n + 1); }
    };
    document.addEventListener('visibilitychange', refresh);
    return () => { controller.abort(); document.removeEventListener('visibilitychange', refresh); };
  }, [request]);
  const retry = useCallback(() => {
    setBusy(true);
    setRequest(n => n + 1);
  }, []);
  return { ...state, busy, retry };
}
