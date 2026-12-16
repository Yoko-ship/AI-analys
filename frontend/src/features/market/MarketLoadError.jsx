import { mt } from "../../shared/marketCopy.jsx";

/** The quotes did not arrive. Never worded as an empty filter result: the reader
 * would conclude that the security is not listed. */
export function MarketLoadError({ lang, onRetry }) {
  return <div className="market-empty-cell market-load-error" role="alert">
    <p>{mt(lang, "loadFailed")}</p>
    <button type="button" className="ghost-btn" onClick={onRetry}>{mt(lang, "retry")}</button>
  </div>;
}
