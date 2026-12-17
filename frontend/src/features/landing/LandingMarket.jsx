import { useState } from 'react';
import { marketDisplayPrice } from '../../shared/marketModel.jsx';
import { sectorLabel } from '../../shared/marketCopy.jsx';
import { compact, price } from '../../lib/format.js';
import { shareName } from './CompanyCard.jsx';
import { RetryButton } from './RetryButton.jsx';
import { LANDING_SECTORS, changeText, dayDigits } from './landingData.js';

const SHOWN = 6;

export function LandingMarket({ copy, lang, shares, status, whole, signedIn, busy, go, company, onRetry }) {
  const [picked, setPicked] = useState('');
  const loading = status === 'loading' && !shares.length;
  const sectors = loading ? LANDING_SECTORS : LANDING_SECTORS.filter(sector => shares.some(share => share.sector === sector));
  // A refresh can leave the picked sector without trades; show everything then.
  const sector = sectors.includes(picked) ? picked : '';
  const rows = shares.filter(share => !sector || share.sector === sector).slice(0, SHOWN);
  return <section className="landing-block landing-market" id="landing-market" aria-labelledby="landing-market-title">
    <div className="landing-market-head">
      <header><h2 id="landing-market-title">{copy.marketTitle}</h2><p>{copy.marketDescription}</p></header>
      {sectors.length > 1 && <div className="landing-chips" role="group" aria-label={copy.sector}>
        {['', ...sectors].map(key => <button type="button" key={key} disabled={loading} aria-pressed={sector === key} onClick={() => setPicked(key)}>
          {key ? sectorLabel(lang, key) : copy.wholeMarket}</button>)}
      </div>}
    </div>
    {rows.length > 0 ? <>
      <div className="landing-table" role="table" aria-labelledby="landing-market-title">
        <div className="landing-row landing-row--head" role="row">
          <span role="columnheader">{copy.company}</span><span role="columnheader">{copy.price}</span>
          <span role="columnheader">{copy.change}</span><span role="columnheader" className="landing-turnover">{copy.turnover}</span>
        </div>
        {rows.map(share => <div className="landing-row" role="row" key={share.ticker} data-sector={share.sector}>
          <span role="cell" className="landing-row-company"><i aria-hidden="true" />
            <a {...company(`/company/${encodeURIComponent(share.ticker)}`, share.ticker)}><b>{share.ticker}</b><span>{shareName(share)}</span></a></span>
          <span role="cell">{price(marketDisplayPrice(share.row), lang)}</span>
          <span role="cell" className={share.row.changePercent < 0 ? 'is-down' : undefined}>{changeText(share.row.changePercent, lang)}</span>
          <span role="cell" className="landing-turnover">{compact(share.turnover, lang)}</span>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </div>)}
      </div>
      <p className="landing-source">{copy.source(dayDigits(rows[0].day))} {!whole && shares.length >= SHOWN && (sector ? copy.sectorOfSix : copy.onlySix)}</p>
      <a className="landing-more" {...go('market')}>{signedIn ? copy.fullMarket : copy.signInForAll}</a>
    </> : status === 'loading' ? <><div className="landing-table landing-awaiting" role="status" aria-label={copy.loading}>
      {Array.from({ length: SHOWN + 1 }, (_, i) => <div className="landing-row landing-row--empty" key={i} />)}
    </div>
      <noscript><a className="landing-more" {...go('market')}>{copy.signInForAll}</a></noscript></> : <div className="landing-unavailable" role="alert">
      <p>{copy.noTrading} <a {...go('issuers')}>{copy.openCatalog}</a></p>
      <RetryButton busy={busy} label={copy.retry} waiting={copy.loading} onRetry={onRetry} />
    </div>}
  </section>;
}
