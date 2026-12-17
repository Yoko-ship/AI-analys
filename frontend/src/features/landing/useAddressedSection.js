import { useEffect } from 'react';

const READER_ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
let opened = false;

/** The document was just opened at this address, not restored by Back or reload. */
function freshlyOpened() {
  const first = !opened;
  opened = true;
  return first && performance.getEntriesByType('navigation')[0]?.type === 'navigate';
}

/** Opens the page at its address's #section. The browser may already have
 *  jumped there in the prepared HTML, but fonts, data and the app itself still
 *  change what stands above, so the section is held in place until the reader
 *  acts or the page has settled. A restored position is left alone. */
export function useAddressedSection() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    const fresh = freshlyOpened();
    if (!id || !document.getElementById(id) || (window.scrollY > 0 && !fresh)) return undefined;
    // Looked up each time: the page is redrawn once an administrator is recognised.
    const hold = () => document.getElementById(id)?.scrollIntoView({ behavior: 'instant' });
    const sizes = new ResizeObserver(hold);
    const release = () => {
      sizes.disconnect();
      clearTimeout(timer);
      for (const act of READER_ACTS) window.removeEventListener(act, release);
    };
    const timer = setTimeout(release, 5000);
    for (const act of READER_ACTS) window.addEventListener(act, release, { passive: true });
    sizes.observe(document.body);
    hold();
    return release;
  }, []);
}
