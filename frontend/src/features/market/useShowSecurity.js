import {useCallback, useEffect, useRef, useState} from 'react';

/** Returns show(ticker): reveals the security in the table and brings its row on screen. */
export function useShowSecurity({visibleRows, wrapRef, reveal}) {
  const latest = useRef(reveal);
  useEffect(() => { latest.current = reveal; });
  const [asked, setAsked] = useState(null);
  const show = useCallback(ticker => {
    latest.current(ticker);
    setAsked({ticker});
  }, []);
  useEffect(() => {
    if (!asked) return;
    const row = wrapRef.current?.querySelector(`[data-track-control="company_open"][data-track-ticker="${CSS.escape(asked.ticker)}"]`)?.closest('tr');
    if (!row) return; // Not drawn yet; the next set of rows brings it.
    setAsked(null);
    // The site's header and the table's own one cover the top of the screen.
    const box = row.getBoundingClientRect(), covered = 160;
    if (box.top >= covered && box.bottom <= window.innerHeight - 24) return;
    row.scrollIntoView({block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  }, [asked, visibleRows, wrapRef]);
  return show;
}
