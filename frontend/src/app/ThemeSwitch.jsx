import { normalizeLanguage } from '../shared/i18n.jsx';
import './theme-switch.css';

const LABELS = { ru: 'Тёмная тема', uz: 'Tungi mavzu', en: 'Dark theme' };

const Knob = () => <span className="theme-switch-knob" aria-hidden="true">
  <svg className="is-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 3v1M12 20v1M3 12h1M20 12h1M6 6l.7.7M17.3 17.3l.7.7M6 18l.7-.7M17.3 6.7L18 6" /></svg>
  <svg className="is-moon" viewBox="0 0 24 24" fill="currentColor"><path d="M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z" /></svg>
</span>;

/** Day and night in the header (acceptance of 25.12.2026, А.2). `theme` is the chosen
 * one: the knob moves at the press, before the page turns under the silk (silk.js). */
export function ThemeSwitch({ theme, onPick, language }) {
  const dark = theme === 'dark';
  return <button type="button" className="theme-switch" role="switch" aria-checked={dark} data-night={dark || undefined}
    aria-label={LABELS[normalizeLanguage(language)]} data-track-control="theme_switch" data-track-value={dark ? 'light' : 'dark'}
    onClick={() => onPick(dark ? 'light' : 'dark')}><Knob /></button>;
}

/** Its place in the server-rendered header, where the stylesheet knows the theme. */
export const StaticThemeSwitch = () => <span className="theme-switch is-static" aria-hidden="true"><Knob /></span>;
