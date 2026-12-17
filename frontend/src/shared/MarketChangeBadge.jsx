import { marketTone } from "../lib/marketData.js";
import { formatChangeAmount, formatChangePercent } from "./format.jsx";

// From a thousand percent up the hundredths say nothing, and one «+5 131,32%»
// pushed the whole column off a phone's screen.
const percentDigits = percent => Math.abs(percent) >= 1000 ? 0 : 2;

function MarketChangeBadge({ value, percent, language }) {
  // A change over a WINDOW arrives as a percent alone: its absolute counterpart
  // would subtract a live price from a settled close of weeks ago, two figures
  // the exchange never puts side by side. The session's change carries both,
  // because both come off the same row.
  return (
    <span className={`market-change-badge tone-${marketTone(percent)}`}>
      <span className="market-change-pct">{formatChangePercent(percent, language, percentDigits(percent))}</span>
      {Number.isFinite(value) && <span className="market-change-abs">{formatChangeAmount(value, language)}</span>}
    </span>
  );
}

export { MarketChangeBadge };
