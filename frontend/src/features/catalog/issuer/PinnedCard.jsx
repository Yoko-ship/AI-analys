import React from 'react';

const AFTER = 120;

/**
 * The company's card stays under the header and, after 120px of scrolling, folds into
 * one line (acceptance of 25.12.2026, В.1). Its place in the page keeps the full height,
 * so nothing below moves when it folds.
 */
export function PinnedCard({ children }) {
  const place = React.useRef(null), card = React.useRef(null);
  const [small, setSmall] = React.useState(false);
  React.useEffect(() => {
    const read = () => setSmall(window.scrollY > AFTER);
    read();
    window.addEventListener('scroll', read, { passive: true });
    return () => window.removeEventListener('scroll', read);
  }, []);
  // The full height depends on the width and the name: it is read while the card is whole.
  React.useLayoutEffect(() => {
    if (small) return undefined;
    const read = () => {
      if (card.current.getAnimations({ subtree: true }).length) return;
      place.current.style.height = `${card.current.offsetHeight}px`;
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(card.current);
    return () => watch.disconnect();
  }, [small]);
  return <div className="cpin" ref={place}><div ref={card} className={`card chead-card${small ? ' is-small' : ''}`}>{children}</div></div>;
}
