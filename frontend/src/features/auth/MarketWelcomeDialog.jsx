import { useLayoutEffect } from 'react';
import { localizedPath } from '../../lib/languagePath.js';
import { WELCOME_COPY } from './marketWelcomeCopy.js';

// Open and close positions in the illustration, independent of market feeds.
const candles = [
  [184, 175], [175, 165], [166, 177], [171, 157], [154, 143], [145, 153],
  [149, 132], [127, 116], [119, 131], [125, 110], [109, 94], [95, 106],
  [103, 88], [86, 75], [77, 91], [85, 66], [64, 47], [49, 59],
  [55, 38], [34, 23], [25, 36], [32, 16],
];
const closes = candles.map(([, close], i) => `${8 + i * 14},${close}`).join(' ');

function MarketPreview({ copy }) {
  return <aside className="welcome-market-preview" aria-label={copy.overview}>
    <figure className="welcome-chart">
      <header><small>{copy.market}</small><h2>{copy.overview}</h2></header>
      <svg viewBox="0 0 310 204" aria-hidden="true" preserveAspectRatio="none">
        {[20, 60, 100, 140, 180].map(y => <line key={y} className="welcome-gridline" x1="0" x2="310" y1={y} y2={y} />)}
        <polyline points={closes} fill="none" stroke="currentColor" strokeWidth="1.2" />
        {candles.map(([open, close], i) => {
          const x = 8 + i * 14;
          const top = Math.min(open, close);
          return <g key={x} className={close > open ? 'welcome-down' : 'welcome-up'}>
            <line x1={x} x2={x} y1={top - 5} y2={Math.max(open, close) + 5} stroke="currentColor" />
            <rect x={x - 2.1} y={top} width="4.2" height={Math.abs(close - open)} fill="currentColor" />
          </g>;
        })}
      </svg>
      <figcaption>{copy.chart}</figcaption>
    </figure>
    <figure className="welcome-map">
      <figcaption><strong>{copy.map}</strong><small>{copy.example}</small></figcaption>
      <div className="welcome-map-tiles" aria-hidden="true"><span>A</span><span>B</span><span>C</span></div>
    </figure>
  </aside>;
}

export function MarketWelcomeDialog({ language, dialogRef, onAuthTab, onClose }) {
  const copy = WELCOME_COPY[language];
  useLayoutEffect(() => {
    dialogRef.current.showModal();
  }, [dialogRef]);

  const selectTab = tab => {
    onAuthTab(tab);
    dialogRef.current.close();
  };
  return <dialog ref={dialogRef} className="guest-welcome landing-view" aria-labelledby="welcome-title" onClose={onClose}>
    <header className="welcome-intro">
      <button type="button" className="welcome-close" aria-label={copy.close} onClick={() => dialogRef.current.close()}>×</button>
      <h2>{copy.market}</h2>
      <p>{copy.subtitle}</p>
    </header>
    <div className="welcome-columns">
      <MarketPreview copy={copy} />
      <article className="welcome-letter" aria-labelledby="welcome-title">
        <span className="welcome-status">{copy.status}</span>
        <h2 id="welcome-title">{copy.title}</h2>
        <p><strong>{copy.greeting}</strong></p>
        <p>{copy.introduction}</p>
        <p>{copy.account}<button type="button" className="welcome-signin" onClick={() => selectTab('login')}>{copy.signIn}</button>{copy.afterSignIn}</p>
        <p><a href={localizedPath('/feedback', language)}>{copy.feedback}</a></p>
        <p>{copy.thanks}</p>
        <p><strong>{copy.team}</strong></p>
        <button type="button" className="landing-button welcome-register" onClick={() => selectTab('register')}>{copy.register}</button>
      </article>
    </div>
  </dialog>;
}
