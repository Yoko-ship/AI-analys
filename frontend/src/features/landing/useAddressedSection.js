import { useEffect } from 'react';

const READER_ACTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

/** Opens the page at its address's #section. The browser looked for it before
 *  the app had drawn it, and fonts and data still change what stands above, so
 *  the section is held in place until the reader acts or the page has settled. */
export function useAddressedSection() {
  useEffect(() => {
    const section = window.location.hash.length > 1 && document.getElementById(window.location.hash.slice(1));
    if (!section || window.scrollY > 0) return undefined;
    const hold = () => section.scrollIntoView({ behavior: 'instant' });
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
