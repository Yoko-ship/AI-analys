import { marketDisplayPrice } from '../../shared/marketModel.jsx';
import { useArrival } from '../../shared/motion/arrival.js';
import { linePath } from '../../lib/priceLine.js';
import { price } from '../../lib/format.js';
import { shareName } from './CompanyCard.jsx';
import { changeText, dayDigits } from './landingData.js';

export const SHOWN = 8;
const WIDTH = 160, HEIGHT = 44;

/** A share of «Лидеры сессии» and «Ваше избранное» (Б.0): price, change, its last month as a line, and the star. */
function ShareTile({ share, closes, session, starred, place, copy, lang, link, onStar, inFavorites }) {
  const { ticker, row, day } = share, name = shareName(share);
  // A favourite may not have traded in the latest session: its own last move, with its day.
  const past = Boolean(day && session && day < session);
  const percent = past ? row.latestTradeChange?.percent : row.changePercent;
  const tone = percent < 0 ? 'is-down' : percent > 0 ? 'is-up' : 'is-flat';
  const path = linePath(closes, WIDTH, HEIGHT);
  return <li className="landing-tile rise-card" style={{ '--i': place }} data-ticker={ticker} data-favorite-row={inFavorites ? ticker : undefined} data-favorite-card={inFavorites ? '' : undefined}>
    <div className="landing-tile-head">
      <a {...link(`/company/${encodeURIComponent(ticker)}`, ticker)}><b>{ticker}</b><span>{name}</span></a>
      <button type="button" aria-pressed={starred} aria-label={starred ? copy.unstar(ticker) : copy.star(ticker)} onClick={() => onStar(ticker, name)}><span aria-hidden="true">{starred ? '★' : '☆'}</span></button>
    </div>
    <p className="landing-tile-price"><strong>{price(marketDisplayPrice(row), lang)}</strong> <small>{copy.sum}</small></p>
    <p className={`landing-tile-change ${tone}`}>{changeText(percent, lang)}{past && <time dateTime={`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`}>{dayDigits(day)}</time>}</p>
    {/* The line has the colour of the day's change, as the figure over it. */}
    <svg className={`spk ${tone}`} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">{path && <path d={path} vectorEffect="non-scaling-stroke" />}</svg>
  </li>;
}

export function ShareTiles({ shares, closes, session, favorites, inFavorites = false, ...rest }) {
  return <ul className="landing-tiles" ref={useArrival(2200)}>
    {shares.map((share, i) => <ShareTile key={share.ticker} share={share} place={i} closes={closes[share.ticker]} session={session} starred={favorites.has(share.ticker)} inFavorites={inFavorites} {...rest} />)}
  </ul>;
}

export const EmptyTiles = ({ count = SHOWN, label }) => <div className="landing-tiles landing-awaiting" role="status" aria-label={label}>
  {Array.from({ length: count }, (_, i) => <div className="landing-tile landing-tile--empty" key={i} />)}
</div>;
