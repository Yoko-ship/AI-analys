import React from "react";

/** How far down the page the reader is, drawn under the site's header in the chosen region's colour. */
export function ReadingProgress({ region }) {
  const line = React.useRef(null);
  React.useEffect(() => {
    let frame = 0;
    const draw = () => {
      frame = 0;
      const { scrollHeight, clientHeight } = document.documentElement, left = scrollHeight - clientHeight;
      line.current.style.transform = `scaleX(${left > 0 ? Math.min(1, Math.max(0, window.scrollY / left)) : 0})`;
    };
    const ask = () => { frame ||= requestAnimationFrame(draw); };
    ask();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    // The page grows as stories load, with no scrolling of its own.
    const size = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(ask);
    size?.observe(document.body);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", ask); window.removeEventListener("resize", ask); size?.disconnect(); };
  }, []);
  return <div className="reading-progress" ref={line} aria-hidden="true" style={region ? { "--from": `var(--region-${region})`, "--to": `var(--region-${region})` } : undefined} />;
}
