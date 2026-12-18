import { CompanyLogo } from '../../shared/CompanyLogo.jsx';
import { sectorLabel } from '../../shared/marketCopy.jsx';
import { CompanyCard } from './CompanyCard.jsx';
import { dayWords } from './landingData.js';

/** The opening: three texts that take turns over the night photo. */
export function LandingStory({ copy, lang, scene, shares, leaders, issuers, failed, go, company }) {
  const leader = shares[0];
  // Every text stays reachable from the keyboard: focus brings its own one up.
  const own = panel => ({ onFocus: () => scene.showPanel(panel) });
  return <section className="landing-story" ref={scene.refs.story} aria-labelledby="landing-headline">
    <div className="landing-stage" ref={scene.refs.stage} data-panel="a">
      <i className="landing-ruler" ref={scene.refs.ruler} aria-hidden="true" />
      <div className="landing-panel landing-hero" {...own('a')}>
        <div className="landing-hero-copy">
          <h1 className="lv-h1" id="landing-headline">{copy.title.map((line, i) => <span key={line} className="landing-line" style={{ '--line': i }}>{i > 0 && ' '}<span>{line}</span></span>)}</h1>
          <p className="landing-hero-description">{copy.description}</p>
          <div className="landing-actions">
            <a className="landing-button is-primary landing-hero-primary" {...go('issuers')}>{copy.explore}</a>
            <a className="landing-button landing-hero-secondary" href="#landing-market">{copy.market}</a>
          </div>
          <p className="landing-live" data-shown={Boolean(leader) || undefined}>{leader && <><i aria-hidden="true" /><span>{copy.trading(dayWords(leader.day, lang, true))} {issuers ? copy.issuers(issuers) : ''}</span></>}</p>
        </div>
        <p className="landing-hint" aria-hidden="true"><em />{copy.hint}</p>
      </div>
      <div className="landing-panel landing-leader" {...own('b')}>
        <div className="landing-note">
          <h2>{copy.leaderTitle}</h2>
          {leader ? <><p>{copy.leaderText(dayWords(leader.day, lang), leader.ticker)}</p>
            <CompanyCard share={leader} copy={copy} lang={lang} link={company} primary /></>
            : failed && <p>{copy.noTrading}</p>}
        </div>
      </div>
      <div className="landing-panel landing-sectors" {...own('c')}>
        <div className="landing-sectors-copy">
          <h2>{copy.sectorsTitle}</h2>
          <p>{copy.sectorsDescription}</p>
          {leaders.length > 0 && <>
            <p className="landing-leaders-title" id="landing-leaders-title">{copy.sectorLeaders}</p>
            <ul className="landing-leaders" aria-labelledby="landing-leaders-title">
              {leaders.map(({ ticker, sector, row, security }) => <li key={sector}><a data-sector={sector} {...company(`/company/${encodeURIComponent(ticker)}`, ticker)}>
                <span className="landing-leader-logo" aria-hidden="true"><CompanyLogo logo={security.logo_url || row.logo_url} name="" ticker={ticker} /></span>
                {ticker} <span className="landing-leader-sector">{sectorLabel(lang, sector).toLocaleLowerCase()}</span></a></li>)}
            </ul>
          </>}
        </div>
      </div>
    </div>
  </section>;
}
