import React from "react";
import { MAP_HEIGHT, MAP_WIDTH, REGION_SHAPES } from "./regionMapPaths.js";
import { REGION_CODES } from "./newsRegions.js";

const boxes = new Map();
/** The shape's own corner of the map, with a little air around it. */
function boxOf(code) {
  if (!boxes.has(code)) {
    const points = [...REGION_SHAPES[code].d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)]);
    const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
    const left = Math.min(...xs), top = Math.min(...ys), width = Math.max(...xs) - left, height = Math.max(...ys) - top, air = Math.max(width, height) * .12;
    boxes.set(code, [left - air, top - air, width + 2 * air, height + 2 * air].map(value => value.toFixed(1)).join(" "));
  }
  return boxes.get(code);
}

/** A story's photo; without one, the outline of its region in the region's colour, or of the country. */
export function StoryArt({ picture, onPictureError, region, className, first = false }) {
  return <span className={`story-art ${className}`} style={region ? { "--region": `var(--region-${region})` } : undefined}>
      {picture ? <img src={picture} alt="" {...(first ? { fetchPriority: "high" } : { loading: "lazy" })} decoding="async" onError={onPictureError} />
        : region ? <svg viewBox={boxOf(region)} aria-hidden="true"><path d={REGION_SHAPES[region].d} /></svg>
          : <svg className="is-country" viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} aria-hidden="true">{REGION_CODES.map(code => <path key={code} d={REGION_SHAPES[code].d} />)}</svg>}
    </span>;
}
