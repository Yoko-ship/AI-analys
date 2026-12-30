import { locationLanguage, localizedPath } from "../../../lib/languagePath.js";
import { RETURN_KEY } from "../../../lib/strategyLink.js";

/** Where the chart the reader came from is; the company's page when that is not known. Never another site. */
export function chartAddress(ticker, storage = globalThis.sessionStorage) {
  let kept = null;
  try { kept = storage.getItem(RETURN_KEY); } catch { /* storage blocked */ }
  return /^\/(?![/\\])/.test(kept || "") ? kept : `/company/${encodeURIComponent(ticker || "")}`;
}

export function openChart(ticker) {
  window.history.pushState({}, "", localizedPath(chartAddress(ticker), locationLanguage()));
  window.dispatchEvent(new PopStateEvent("popstate"));
}
