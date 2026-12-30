import { plain } from "../model/format.js";

/** «37%», and «×23,5» far beyond the goal. Not «100%» before it is reached. */
export function goalText(pct, lang) {
  if (pct >= 1000) return `×${plain(pct / 100, lang, 1)}`;
  return `${plain(Math.trunc(pct) || 0, lang, 0)}%`;   // never «-0%»
}
