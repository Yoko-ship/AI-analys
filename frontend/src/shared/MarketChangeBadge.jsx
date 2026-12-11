
import { marketTone } from "../lib/marketData.js";
import { formatChangePercent, formatMarketChange } from "./format.jsx";

function MarketChangeBadge({ value, percent, language }) {
  const tone = marketTone(percent);
  // A change over a WINDOW arrives as a percent alone: its absolute counterpart
  // would subtract a live price from a settled close of weeks ago, two figures
  // the exchange never puts side by side. The session's change carries both,
  // because both come off the same row.
  if (value === undefined && Number.isFinite(percent)) {
    return (
      <span className={`market-change-badge tone-${tone}`}>
        {formatChangePercent(percent, language)}
      </span>
    );
  }
  // The amount and the percent are one string («+309 · +7,71%»); the amount is
  // wrapped so a narrow screen can keep the percent alone (native-app.css).
  const text = formatMarketChange(value, percent, language);
  const cut = text.lastIndexOf(" · ");
  return (
    <span className={`market-change-badge tone-${tone}`}>
      {cut > 0 ? <><span className="market-change-abs">{text.slice(0, cut + 3)}</span>{text.slice(cut + 3)}</> : text}
    </span>
  );
}

export { MarketChangeBadge };
