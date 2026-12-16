import React from "react";
import { REGION_NAMES } from "./newsRegions.js";
import { visibleShare } from "./regionStrip.js";

const smooth = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";

/**
 * Every region with its count: the part of the map a keyboard or a screen
 * reader uses. On a narrow screen it is one row, moved by swiping, by the
 * arrows or by the coloured bar, which shows the regions now in sight.
 */
export function RegionList({ counts, total, region, language, tx, onRegion, pointed, onPoint }) {
  const names = REGION_NAMES[language] || REGION_NAMES.ru;
  const most = Math.max(1, ...Object.values(counts));
  const ordered = Object.keys(names).sort((a, b) => (counts[b] || 0) - (counts[a] || 0) || names[a].localeCompare(names[b], language));
  const row = React.useRef(null), track = React.useRef(null), held = React.useRef(null);
  // Undefined until the row is measured: its arrows keep their place meanwhile, or the page would move under the reader.
  const [sight, setSight] = React.useState(undefined);
  const order = ordered.join();

  const measure = React.useCallback(() => {
    const el = row.current;
    if (!el || el.scrollWidth <= el.clientWidth + 1) { setSight(null); return; }
    const buttons = [...el.querySelectorAll("[data-region]")].map(b => ({ code: b.dataset.region, left: b.offsetLeft - el.offsetLeft, width: b.offsetWidth }));
    setSight(visibleShare(buttons, { left: el.scrollLeft, width: el.clientWidth, total: el.scrollWidth }));
  }, []);
  React.useEffect(() => {
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(row.current);
    return () => observer.disconnect();
  }, [measure, order]);
  // A region chosen on the map or in a link can stand far along the row.
  React.useEffect(() => {
    const el = row.current, chosen = el?.querySelector("[aria-pressed=true]");
    if (chosen && el.scrollWidth > el.clientWidth) el.scrollLeft = chosen.offsetLeft - el.offsetLeft - (el.clientWidth - chosen.offsetWidth) / 2;
  }, [region, order]);

  const page = side => row.current.scrollBy({ left: side * row.current.clientWidth * .8, behavior: smooth() });
  const at = event => (event.clientX - track.current.getBoundingClientRect().left) / track.current.clientWidth;
  const drag = event => { if (held.current !== null) row.current.scrollLeft = (at(event) - held.current) * row.current.scrollWidth; };
  const grab = event => {
    const x = at(event), onThumb = x >= sight.start && x <= sight.start + sight.size;
    held.current = onThumb ? x - sight.start : sight.size / 2;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag(event);
  };
  const drop = () => { held.current = null; };
  // From the first region in sight to the last, or the chosen region's own colour.
  const colour = code => counts[code] ? `var(--region-${code})` : "var(--border-hover)";
  const paint = region ? `var(--region-${region})` : sight?.codes.length
    ? `linear-gradient(90deg, ${colour(sight.codes[0])}, ${colour(sight.codes[sight.codes.length - 1])})` : "var(--border-hover)";

  return <div className="region-choice">
      <div className="region-list" role="group" aria-label={tx.title} ref={row} onScroll={measure}>
        <button type="button" className="region-all" aria-pressed={!region} data-track-control="news_region" data-track-value="all"
          onClick={() => onRegion(null)}><span>{tx.all}</span><b>{total}</b></button>
        {ordered.map(code => <button key={code} type="button" data-region={code} aria-pressed={code === region}
          data-track-control="news_region" data-track-value={code}
          className={`${counts[code] ? "" : "is-empty"}${pointed === code ? " is-pointed" : ""}`} style={{ "--region": `var(--region-${code})` }}
          onClick={() => onRegion(code === region ? null : code)}
          onPointerEnter={() => onPoint(code)} onPointerLeave={() => onPoint(null)}>
            <span>{names[code]}</span>
            <i aria-hidden="true"><i style={{ width: `${100 * (counts[code] || 0) / most}%` }} /></i>
            <b>{counts[code] || 0}</b>
          </button>)}
      </div>
      {sight === undefined && <div className="region-scroll is-unknown" />}
      {sight && <div className="region-scroll">
        <button type="button" aria-label={tx.earlier} disabled={sight.start <= .002} onClick={() => page(-1)}>‹</button>
        <div className="region-track" ref={track} aria-hidden="true" onPointerDown={grab} onPointerMove={drag} onPointerUp={drop} onPointerCancel={drop}>
          <span style={{ left: `${100 * sight.start}%`, width: `${100 * sight.size}%`, background: paint }} />
        </div>
        <button type="button" aria-label={tx.later} disabled={sight.start + sight.size >= .998} onClick={() => page(1)}>›</button>
      </div>}
    </div>;
}
