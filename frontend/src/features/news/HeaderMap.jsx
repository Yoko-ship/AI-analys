import React from "react";
import { MAP_HEIGHT, MAP_WIDTH, REGION_SHAPES } from "./regionMapPaths.js";
import { REGION_CODES } from "./newsRegions.js";
import { busiestRegion } from "./newsHeader.js";

// Seconds of the drawing that have to do with where a region lies: the west begins.
const west = code => REGION_SHAPES[code].x / MAP_WIDTH * .9;
// It is drawn once a visit; coming back to the page finds it finished.
let drawn = false;

/** The country behind the headline: regions with news in their colour, a pulse at the busiest or the chosen one. */
export function HeaderMap({ counts, region }) {
  const [arriving] = React.useState(() => !drawn), at = region || busiestRegion(counts);
  React.useEffect(() => { drawn = true; }, []);
  return <svg className={`newsdesk-head-map${arriving ? " is-drawing" : ""}`} viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} aria-hidden="true">
      {REGION_CODES.map(code => <path key={code} d={REGION_SHAPES[code].d} pathLength="1" className={`${counts?.[code] ? "has-news" : ""}${region && region !== code ? " is-aside" : ""}`}
        style={{ "--region": `var(--region-${code})`, "--after": `${west(code).toFixed(2)}s` }} />)}
      {at && <circle cx={REGION_SHAPES[at].x} cy={REGION_SHAPES[at].y} r="9" style={{ "--region": `var(--region-${at})` }} />}
    </svg>;
}
