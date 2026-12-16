import React from "react";
import { MiniMap, PeriodSwitch } from "./RegionMap.jsx";
import { REGION_NAMES, storyCount } from "./newsRegions.js";

// The panel's own strip under the header: it comes once nothing of the map is left below it.
const PANEL = 88;

/** The map in small, under the site header, once the map itself has been scrolled past. */
export function RegionFloat({ anchor, counts, total, region, days, language, tx, onRegion, onDays }) {
  const toMap = React.useRef(null);
  const [passed, setPassed] = React.useState(false);
  React.useEffect(() => {
    if (!anchor.current || typeof IntersectionObserver === "undefined") return undefined;
    const header = document.querySelector(".topbar")?.offsetHeight || 0;
    const observer = new IntersectionObserver(([entry]) => setPassed(!entry.isIntersecting && entry.boundingClientRect.top < 0), { rootMargin: `-${header + PANEL}px 0px 0px 0px` });
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, [anchor]);
  const back = () => {
    anchor.current.scrollIntoView({ block: "start" });
    // The panel leaves with the map in view; the reader's place moves to the map.
    anchor.current.querySelector("h2").focus({ preventScroll: true });
  };
  const clear = () => { toMap.current.focus({ preventScroll: true }); onRegion(null); };
  const name = region ? (REGION_NAMES[language] || REGION_NAMES.ru)[region] : tx.all;
  return passed && <aside className="region-float" aria-label={tx.float}>
    <MiniMap counts={counts} region={region} onRegion={onRegion} />
    <p><strong>{name}</strong><span>{storyCount(region ? counts[region] || 0 : total, undefined, language)}</span></p>
    <PeriodSwitch days={days} tx={tx} onDays={onDays} />
    <button type="button" className="region-to-map" ref={toMap} onClick={back}>{tx.toMap} ↑</button>
    {region && <button type="button" className="region-clear" aria-label={tx.clear} data-track-control="news_region" data-track-value="all" onClick={clear}>×</button>}
  </aside>;
}
