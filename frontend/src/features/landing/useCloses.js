import { useEffect, useMemo, useState } from 'react';
import { dataFetch } from '../../session/dataFetch.js';

const NONE = {};

/**
 * The closes behind the cards' lines. The public summary brings those of its own eight
 * shares; a reader with access gets the rest in one request, once for each share.
 */
export function useCloses(tickers, known = NONE, canRead = false) {
  const [read, setRead] = useState(NONE);
  const missing = canRead ? tickers.filter(ticker => !known[ticker] && !read[ticker]).sort().join() : '';
  useEffect(() => {
    if (!missing) return undefined;
    const controller = new AbortController();
    dataFetch(`/api/quotes/series?tickers=${encodeURIComponent(missing)}&days=30`, { signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error('Series unavailable');
        // A share without a history is remembered as such and not asked for again.
        setRead(now => ({ ...now, ...Object.fromEntries(missing.split(',').map(ticker => [ticker, (data.series?.[ticker] || []).map(([, close]) => close)])) }));
      })
      // The cards stand without their lines.
      .catch(() => {});
    return () => controller.abort();
  }, [missing]);
  return useMemo(() => ({ ...read, ...known }), [read, known]);
}
