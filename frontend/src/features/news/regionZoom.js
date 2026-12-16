// Where the map moves when a region is chosen. Outlines use absolute M, L and Z only.
import { MAP_HEIGHT, MAP_WIDTH, REGION_SHAPES } from "./regionMapPaths.js";

// The capital would fill the drawing at forty times its size and lose every neighbour.
export const MAX_ZOOM = 6;
// How much of the drawing the chosen region may take.
const FILL = 0.72;

export function regionBounds(d) {
  const numbers = d.match(/[\d.]+/g).map(Number);
  const xs = numbers.filter((_, i) => i % 2 === 0), ys = numbers.filter((_, i) => i % 2);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export function regionZoom(code) {
  if (!code) return { scale: 1, x: 0, y: 0 };
  const { left, top, right, bottom } = regionBounds(REGION_SHAPES[code].d);
  const scale = Math.min(MAX_ZOOM, FILL * MAP_WIDTH / (right - left), FILL * MAP_HEIGHT / (bottom - top));
  return { scale, x: MAP_WIDTH / 2 - scale * (left + right) / 2, y: MAP_HEIGHT / 2 - scale * (top + bottom) / 2 };
}

export const WEST_TO_EAST = Object.keys(REGION_SHAPES).sort((a, b) => REGION_SHAPES[a].x - REGION_SHAPES[b].x);
