import { CompanyPreviewLogo } from '../market/index.js';
import { marketDisplayPrice } from '../../shared/marketModel.jsx';
import { sectorLabel } from '../../shared/marketCopy.jsx';
import { compact, price } from '../../lib/format.js';
import { issuerDisplayName } from '../../lib/issuerDisplayName.js';
import { changeText, dayDigits } from './landingData.js';

export function shareName({ ticker, row, company, security }) {
  return issuerDisplayName({ ...row, ...company, ...security }, ticker);
}

/** One share of the latest session: who it is, its price, day's change and turnover. */
export function CompanyCard({ share, copy, lang, link, primary = false }) {
  const { ticker, row, security } = share;
  const name = shareName(share);
  return <article className="landing-card landing-company-example" aria-label={`${name}, ${ticker}`}>
    <div className="landing-card-head">
      <span className="landing-card-logo"><CompanyPreviewLogo row={row} security={{ ...row, ...security, logo_url: security.logo_url || row.logo_url }} /></span>
      <div><h3>{name}</h3><p>{ticker} · {sectorLabel(lang, share.sector)}</p></div>
    </div>
    <dl>
      <div><dt>{copy.priceShort}</dt><dd>{price(marketDisplayPrice(row), lang)} <small>{copy.sum}</small></dd></div>
      <div><dt>{copy.change}</dt><dd className={row.changePercent < 0 ? 'is-down' : undefined}>{changeText(row.changePercent, lang)}</dd></div>
      <div><dt>{copy.turnoverShort}</dt><dd><Sum value={share.turnover} lang={lang} unit={copy.sum} /></dd></div>
    </dl>
    <div className="landing-card-foot">
      <time dateTime={`${share.day.slice(0, 4)}-${share.day.slice(4, 6)}-${share.day.slice(6)}`}>{copy.session} {dayDigits(share.day)}</time>
      <a className={`landing-button landing-button--small${primary ? ' is-primary' : ''}`} {...link(`/company/${encodeURIComponent(ticker)}`, ticker)}>{copy.openCompany}</a>
    </div>
  </article>;
}

// «359,59 млн сум»: the figure large, its scale and currency small.
function Sum({ value, lang, unit }) {
  const [, digits, scale] = compact(value, lang).match(/^([\d\s.,]+)(.*)$/u) || [null, compact(value, lang), ''];
  return <>{digits.trim()} <small>{`${scale.trim()} ${unit}`.trim()}</small></>;
}
