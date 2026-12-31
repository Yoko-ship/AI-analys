// Rendered at build time only. The page itself is the one React shows; the
// fallback navigation uses ordinary links and needs no client JavaScript.
import displayCyrillic from '../../assets/fonts/unbounded-cyrillic-600.woff2';
import displayLatin from '../../assets/fonts/unbounded-latin-600.woff2';
import textCyrillic from '../../assets/fonts/onest-cyrillic-400.woff2';
import textLatin from '../../assets/fonts/onest-latin-400.woff2';
import { BrandIcon } from '../../shared/BrandIcon.jsx';
import { t } from '../../shared/i18n.jsx';
import { mt } from '../../shared/marketCopy.jsx';
import { SiteFooter } from '../../shared/SiteFooter.jsx';
import { localizedPath } from '../../lib/languagePath.js';
import { LandingView } from './LandingView.jsx';
import { StaticThemeSwitch } from '../../app/ThemeSwitch.jsx';
import { GuestAvatar, ThemeChips, accountLabels } from '../../app/AccountMenu.jsx';

// The two faces of the first screen, in the reader's alphabet.
const FONTS = { ru: [displayCyrillic, textCyrillic], uz: [displayLatin, textLatin], en: [displayLatin, textLatin] };

export function StaticLanding({ language }) {
  const settings = accountLabels[language];
  const copy = {
    ru: { feedback: 'Обратная связь', signIn: 'Войти', menu: 'Меню' },
    uz: { feedback: 'Fikr-mulohaza', signIn: 'Kirish', menu: 'Menyu' },
    en: { feedback: 'Feedback', signIn: 'Sign in', menu: 'Menu' },
  }[language];
  const labels = [t(language, 'nav.main'), mt(language, 'nav'), t(language, 'nav.news'), copy.feedback];
  const paths = ['/', '/market', '/news', '/feedback'];
  const links = paths.map((path, i) => <a key={path} className={`topbar-nav-btn${i === 0 ? ' active' : ''}`} href={localizedPath(path, language)}>
    {labels[i]}{(i === 1 || i === 2) && <span className="nav-dd-caret" aria-hidden="true">▾</span>}
  </a>);
  return <div className="app-shell-wrap view-main landing-static" lang={language}>
    {FONTS[language].map(href => <link key={href} rel="preload" as="font" type="font/woff2" href={href} crossOrigin="" />)}
    <div className="app-shell">
      <header className="topbar">
        <details className="landing-static-menu">
          <summary className="topbar-burger" aria-label={copy.menu}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
          </summary>
          <nav>{links}</nav>
        </details>
        <a className="topbar-brand" href={localizedPath('/', language)} aria-label={`UZStock — ${labels[0]}`}>
          <BrandIcon decorative />
          <div className="brand-copy"><div className="brand-title">{t(language, 'brand')}</div></div>
        </a>
        <nav className="topbar-nav">{links}</nav>
        <div className="topbar-actions">
          <StaticThemeSwitch />
          <a className="account-signin" href={localizedPath('/login', language)}>{copy.signIn}</a>
          <details className="account-wrap account-static">
            <summary className="account-button account-avatar account-avatar-guest" aria-label={settings.account}><GuestAvatar /></summary>
            <div className="account-menu account-preferences">
              <div className="account-menu-head"><strong>{settings.settings}</strong></div>
              <div className="account-preference-row"><span>{settings.language}</span><div className="topbar-language">
              <a className="language-trigger" href={language === 'uz' ? '/' : '/uz'} aria-label={language === 'uz' ? 'Русский' : 'O‘zbekcha'}>
                <svg className="language-globe" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" /><ellipse cx="12" cy="12" rx="4" ry="9" /><path d="M3 12h18" />
                </svg>
                {language.toUpperCase()}
                <span className="language-chevron"><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg></span>
              </a>
              </div></div>
              <div className="account-preference-row"><span>{settings.theme}</span><ThemeChips copy={settings} /></div>
            </div>
          </details>
        </div>
      </header>
      <main className="content"><LandingView language={language} /></main>
      <SiteFooter language={language} />
    </div>
  </div>;
}
