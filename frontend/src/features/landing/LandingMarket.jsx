import { RetryButton } from './RetryButton.jsx';
import { EmptyTiles, SHOWN, ShareTiles } from './ShareTile.jsx';
import { dayDigits } from './landingData.js';

/** «Лидеры сессии» (Б.0): the eight shares with the largest turnover. */
export function LandingMarket({ copy, lang, shares, closes, favorites, onStar, status, marketOpen, busy, go, company, onRetry }) {
  const rows = shares.slice(0, SHOWN);
  return <section className="landing-block landing-market" id="landing-market" aria-labelledby="landing-market-title">
    <header><h2 id="landing-market-title">{copy.marketTitle}</h2><p>{rows.length > 0 && rows.length < SHOWN ? copy.marketFew : copy.marketDescription}</p></header>
    {rows.length > 0 ? <>
      <ShareTiles shares={rows} closes={closes} session={rows[0].day} favorites={favorites} copy={copy} lang={lang} link={company} onStar={onStar} />
      <p className="landing-source">{copy.source(dayDigits(rows[0].day))}</p>
      <a className="landing-more" {...go('market')}>{marketOpen ? copy.fullMarket : copy.signInForAll}</a>
    </> : status === 'loading' ? <><EmptyTiles label={copy.loading} />
      <noscript><a className="landing-more" {...go('market')}>{marketOpen ? copy.fullMarket : copy.signInForAll}</a></noscript></> : <div className="landing-unavailable" role="alert">
      <p>{copy.noTrading} <a {...go('issuers')}>{copy.openCatalog}</a></p>
      <RetryButton busy={busy} label={copy.retry} waiting={copy.loading} onRetry={onRetry} />
    </div>}
  </section>;
}

/** «Ваше избранное» (Б.0): the same cards for the reader's own shares, in the reader's order. */
export function LandingFavorites({ copy, lang, shares, total, session, closes, favorites, onStar, ready, go, company }) {
  const rows = shares.slice(0, SHOWN);
  return <section className="landing-block landing-favorites" aria-labelledby="landing-favorites-title">
    <div className="landing-favorites-head"><h2 id="landing-favorites-title">{copy.favoritesTitle}</h2><a className="landing-more" {...go('market')}>{copy.wholeTable}</a></div>
    {rows.length > 0 ? <ShareTiles shares={rows} closes={closes} session={session} favorites={favorites} copy={copy} lang={lang} link={company} onStar={onStar} inFavorites />
      : total > 0 && !ready ? <EmptyTiles count={Math.min(total, SHOWN)} label={copy.loading} />
      : <p className="landing-favorites-empty">{total > 0 ? copy.favoritesQuiet : copy.favoritesEmpty}</p>}
  </section>;
}
