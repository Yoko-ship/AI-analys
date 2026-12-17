import { useEffect, useMemo } from 'react';
import photo1440 from '../../assets/landing/registan-night-1440.webp';
import photo2560 from '../../assets/market/registan-night.webp';
import stamp from '../../assets/landing/khwarizmi-stamp.webp';
import { normalizeLanguage } from '../../shared/i18n.jsx';
import { localizedPath } from '../../lib/languagePath.js';
import { CompanyPreviewProvider } from '../market/index.js';
import { interceptNav } from '../news/index.js';
import { CompanyCard } from './CompanyCard.jsx';
import { LandingMarket } from './LandingMarket.jsx';
import { LandingNews } from './LandingNews.jsx';
import { LandingStory } from './LandingStory.jsx';
import { LANDING_COPY } from './landingCopy.js';
import { sectorLeaders, sessionShares, summaryMarket } from './landingData.js';
import { useLandingScene } from './useLandingScene.js';
import { useLandingSummary } from './useLandingSummary.js';

const PATHS = { issuers: '/issuers', market: '/market', news: '/news' };
const PHOTO = 'https://commons.wikimedia.org/wiki/File:Registan_square_Samarkand,_Uzbekistan,_at_night.jpg';
const STAMP = 'https://commons.wikimedia.org/wiki/File:1983_CPA_5426_(1).png';
const LICENCE = 'https://creativecommons.org/licenses/by-sa/4.0/';

// Every link is a real address, so the same markup works before and without
// JavaScript: StaticLanding renders this component at build time.
export function LandingView({ isAdmin = false, ...page }) {
  const reading = useLandingSummary();
  return <CompanyPreviewProvider enabled={isAdmin} lang={normalizeLanguage(page.language)} changePeriod="1d" onOpenCompany={page.onOpenCompany}>
    <LandingPage {...page} reading={reading} />
  </CompanyPreviewProvider>;
}

// Inside the provider, which redraws what it holds when an administrator is
// recognised: the scene must then take hold of the new elements, not the old.
function LandingPage({ language, onNavigate, onOpenCompany, onOpenNews, market, reading, signedIn = false }) {
  const lang = normalizeLanguage(language);
  const copy = LANDING_COPY[lang];
  const scene = useLandingScene();
  const { status, data, busy, retry } = reading;
  // The summary opens the page at once for everyone. A signed-in reader's own
  // market data then takes over, once both of its parts have arrived.
  const own = signedIn && market?.marketRows.length > 0 ? market : null;
  const summary = data?.market;
  const complete = own && Object.keys(own.marketTradeStats).length > 0;
  const board = useMemo(() => (complete || !summary ? own : null) || summaryMarket(summary), [complete, own, summary]);
  const shares = useMemo(() => board ? sessionShares(board) : [], [board]);
  const leaders = useMemo(() => sectorLeaders(shares), [shares]);
  const waiting = status === 'loading' && !data;

  // The browser looked for the address's #section before the app had drawn it.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id && window.scrollY === 0) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' });
  }, []);

  const link = (path, open) => ({ href: localizedPath(path, lang), onClick: interceptNav(open) });
  const go = view => link(PATHS[view], () => onNavigate(view));
  const company = (path, ticker) => link(path, () => onOpenCompany(ticker));
  const article = (path, id) => link(path, () => onOpenNews(id));
  const { photo, dim, after, stamp: stampRef, stampBlock } = scene.refs;

  return <div className="landing-view" id="landing-top" style={{ '--opening': scene.introDelay }}>
    <div className="landing-photo" aria-hidden="true">
      <img ref={photo} src={photo1440} srcSet={`${photo1440} 1440w, ${photo2560} 2560w`} sizes="116vw" width="2560" height="1615" alt="" decoding="async" fetchPriority="high" />
    </div>
    <div className="landing-scrim" aria-hidden="true" />
    <div className="landing-dim" ref={dim} aria-hidden="true" />

    <LandingStory copy={copy} lang={lang} scene={scene} shares={shares} leaders={leaders} issuers={data?.issuers}
      failed={!waiting} go={go} company={company} />

    <div className="landing-after" ref={after}>
      <section className="landing-block" aria-labelledby="landing-steps-title">
        <header><h2 id="landing-steps-title">{copy.stepsTitle}</h2><p>{copy.stepsDescription}</p></header>
        <ol className="landing-steps">{copy.steps.map(([title, text], i) => <li key={title}>
          <span className="landing-step-number" aria-hidden="true">{i + 1}</span><h3>{title}</h3><p>{text}</p></li>)}</ol>
      </section>

      <section className="landing-block landing-khwarizmi" ref={stampBlock} aria-labelledby="landing-khwarizmi-title">
        <figure ref={stampRef}>
          <img src={stamp} width="696" height="966" loading="lazy" decoding="async" alt={copy.stampAlt} />
          <figcaption>{copy.stampCaption}</figcaption>
        </figure>
        <div className="landing-khwarizmi-copy">
          <h2 id="landing-khwarizmi-title">{copy.khwarizmiTitle}</h2>
          {copy.khwarizmi.map(text => <p key={text}>{text}</p>)}
          <p className="landing-khwarizmi-now">{copy.khwarizmiNow}</p>
        </div>
      </section>

      <LandingMarket copy={copy} lang={lang} shares={shares} status={waiting ? 'loading' : 'ready'} whole={board === own && Boolean(own)} signedIn={signedIn} busy={busy}
        go={go} company={company} onRetry={() => { retry(); if (signedIn) market.loadMarketStocks('stock').catch(() => {}); }} />
      <LandingNews copy={copy} lang={lang} items={data?.news} status={waiting ? 'loading' : 'ready'} busy={busy} go={go} article={article} onRetry={retry} />

      <section className="landing-block landing-start" aria-labelledby="landing-start-title">
        <header><h2 id="landing-start-title">{copy.startTitle}</h2><p>{copy.startDescription}</p>
          <a className="landing-button is-primary" {...go('issuers')}>{copy.explore}</a></header>
        {shares[1] && <CompanyCard share={shares[1]} copy={copy} lang={lang} link={company} />}
      </section>
    </div>

    <footer className="landing-footer">
      <strong>UZStock</strong><p>{copy.footer}</p><a href="#landing-top">{copy.backTop}</a>
      <small>{copy.photoBy} <a href={PHOTO} target="_blank" rel="noopener noreferrer">Benjamin Goetzinger</a>, <a href={LICENCE} target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>, {copy.photoChanged} {copy.stampBy} <a href={STAMP} target="_blank" rel="noopener noreferrer">{copy.stampSource}</a>, {copy.publicDomain}</small>
    </footer>
  </div>;
}
