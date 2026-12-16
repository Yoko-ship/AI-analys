import React from "react";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";
import { REGION_NAMES, storyCount } from "./newsRegions.js";

/** What the stories below are about: the chosen region, how many, and whom they name. */
export function RegionBar({ region, counts, tickers, language, tx, securitiesMap, onRegion, onOpenCompany }) {
  const names = REGION_NAMES[language] || REGION_NAMES.ru;
  return <section className="region-bar" aria-labelledby="region-bar-title" style={{ "--region": `var(--region-${region})` }}>
      <div className="region-bar-name">
        <h2 id="region-bar-title">{names[region]}</h2>
        <span className="region-bar-count">{storyCount(counts[region] || 0, undefined, language)}</span>
      </div>
      {tickers?.length > 0 && <div className="region-bar-tickers" role="group" aria-label={tx.tickers}>
          {tickers.map(({ ticker, count }) => <button key={ticker} type="button" onClick={() => onOpenCompany(ticker)}>
              <CompanyLogo logo={securitiesMap?.[ticker]?.logo_url} name="" ticker={ticker} />{ticker}<b>{count}</b>
            </button>)}
        </div>}
      <button type="button" className="region-back" data-track-control="news_region" data-track-value="all" onClick={() => onRegion(null)}>← {tx.all}</button>
    </section>;
}
