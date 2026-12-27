import { formatRatio } from '../../shared/format.jsx';
import { distribution } from '../../lib/distribution.js';
import { useArrival } from '../../shared/motion/arrival.js';
import { portfolioCopy } from './copy.js';
import './distributionBar.css';

/** What the portfolio is made of, as one bar with its legend (Б.9). */
export function DistributionBar({ items, complete, lang }) {
  const text = portfolioCopy(lang), arrival = useArrival();
  const parts = distribution(items, complete);
  if (!parts) return null;
  const name = part => part.ticker || `${text('others')} (${part.count})`;
  const percent = part => `${formatRatio(part.percent, 1, lang)}%`;
  return <figure className="distribution" ref={arrival} aria-label={text('distribution')}>
    <div className="distribution-bar" aria-hidden="true">{parts.map(part => <i key={name(part)} style={{ flexGrow: part.percent, background: part.colour }} title={`${name(part)} ${percent(part)}`} />)}</div>
    <figcaption><ul>{parts.map(part => <li key={name(part)}><i style={{ background: part.colour }} aria-hidden="true" /><b>{name(part)}</b> {percent(part)}</li>)}</ul></figcaption>
  </figure>;
}
