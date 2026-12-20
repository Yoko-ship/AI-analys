import React from 'react';
import {sectorLabel} from '../../shared/marketCopy.jsx';
import {issuerDisplayName} from '../../lib/issuerDisplayName.js';

// Rows are mounted fifty at a time: the next fifty join when the end of the
// list scrolls into view, so a long catalogue never mounts every issuer at
// once, and the selected issuer is always among the mounted rows.
export const ISSUER_STEP = 50;

export function mountedIssuerCount(total, requested, selectedIndex) {
  const withSelected = selectedIndex >= 0 ? Math.ceil((selectedIndex + 1) / ISSUER_STEP) * ISSUER_STEP : 0;
  return Math.min(total, Math.max(requested, withSelected));
}

export const CatalogIssuerList = React.memo(function CatalogIssuerList({companies, ticker, lang, onSelect}) {
  const [requested, setRequested] = React.useState(ISSUER_STEP);
  const sentinel = React.useRef(null);
  const shown = mountedIssuerCount(companies.length, requested, companies.findIndex(c => c.ticker === ticker));
  const more = shown < companies.length;
  React.useEffect(() => {
    const node = sentinel.current;
    if (!more || !node || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setRequested(count => Math.max(count, shown) + ISSUER_STEP);
    }, {root:node.parentElement, rootMargin:'0px 0px 240px 0px'});
    observer.observe(node);
    return () => observer.disconnect();
  }, [more, shown]);
  return <div className="cs-list">
    {companies.slice(0, shown).map(c => {
      const on = ticker === c.ticker;
      const tickers = c.tickers?.length ? c.tickers : [c.ticker];
      return <button key={c.ticker} type="button" className={`it catalog-company-item${on ? ' on' : ''}`}
        onClick={() => onSelect(c.ticker)} aria-pressed={on}>
        <b>{issuerDisplayName(c, c.ticker)}</b>
        <small><span className="mono">{tickers.slice(0, 2).join(' · ')}</span> · {sectorLabel(lang, c.sector || 'other')}</small>
      </button>;
    })}
    {more && <div className="cs-list-more" ref={sentinel} aria-hidden="true" />}
  </div>;
});
