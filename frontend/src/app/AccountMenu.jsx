import { useLayoutEffect, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { accountInitials } from '../shared/accountIdentity.jsx';
import { normalizeLanguage, t } from '../shared/i18n.jsx';
import { LanguageSelect } from './LanguageSelect.jsx';
import './account-menu.css';

export const accountLabels = {
  ru: { account: 'Аккаунт и настройки', settings: 'Настройки', language: 'Язык', theme: 'Тема', dark: 'Тёмная', light: 'Светлая' },
  uz: { account: 'Akkaunt va sozlamalar', settings: 'Sozlamalar', language: 'Til', theme: 'Mavzu', dark: 'Tungi', light: 'Kunduzgi' },
  en: { account: 'Account and settings', settings: 'Settings', language: 'Language', theme: 'Theme', dark: 'Dark', light: 'Light' },
};

export function GuestAvatar() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <circle cx="12" cy="8" r="3.5" /><path d="M5 20v-1a7 7 0 0 1 14 0v1" />
  </svg>;
}

const THEMES = ['light', 'dark'];

/** Both themes side by side, like the home page's sector chips: the shown one
 * is pressed. Without onPick (the server-rendered header) the chips only show,
 * and the stylesheet presses the one the page starts in. */
export function ThemeChips({ copy, theme, onPick, labelledBy }) {
  if (!onPick) return <span className="theme-chips" aria-hidden="true">
    {THEMES.map(name => <span key={name} data-theme-option={name}>{copy[name]}</span>)}
  </span>;
  return <div className="theme-chips" role="group" aria-labelledby={labelledBy}>
    {THEMES.map(name => <button type="button" key={name} data-theme-option={name} aria-pressed={theme === name}
      onClick={() => onPick(name)}>{copy[name]}</button>)}
  </div>;
}

/** One press outside, or one Escape, closes one thing: the language list if it is open, or else
 * the menu. The library learns which of the two is on top a little after they are
 * drawn, so on a busy page a quick press closed both or was missed. Here the press
 * is judged by what was open at that moment. The menu waits for the click, so a
 * finger that lands outside to scroll does not close it. */
function useOutsidePress(open, onOpenChange) {
  const [listOpen, setListOpen] = useState(false);
  const content = useRef(null);
  const trigger = useRef(null);
  const press = useRef(null); // what the latest press is to close: 'list', 'menu' or null
  const closedByPress = useRef(false);
  const latest = useRef(null);
  useLayoutEffect(() => { latest.current = { listOpen, onOpenChange }; });
  useLayoutEffect(() => {
    if (!open) return undefined;
    closedByPress.current = false;
    const inMenu = target => Boolean(content.current?.contains(target) || trigger.current?.contains(target));
    const onPress = ({ target }) => {
      if (latest.current.listOpen) press.current = target.closest?.('.language-menu') ? null : 'list';
      else press.current = content.current && !inMenu(target) ? 'menu' : null;
    };
    const onCancel = () => { press.current = null; };
    const onClick = ({ target }) => {
      if (press.current === 'list') setListOpen(false);
      else if (press.current === 'menu' && !inMenu(target)) {
        closedByPress.current = true;
        latest.current.onOpenChange(false);
      }
    };
    // The library gives Escape to a closed list until it has faded out and a little longer.
    const onKey = event => {
      if (event.key !== 'Escape' || latest.current.listOpen) return;
      event.preventDefault();
      latest.current.onOpenChange(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('pointercancel', onCancel, true);
    document.addEventListener('click', onClick, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('pointercancel', onCancel, true);
      document.removeEventListener('click', onClick, true);
      press.current = null;
      setListOpen(false);
    };
  }, [open]);
  return {
    trigger,
    list: { open: listOpen, onOpenChange: setListOpen },
    content: {
      ref: content,
      onPointerDownOutside: event => { if (press.current === 'list') event.preventDefault(); },
      // After a press elsewhere the focus stays there; Escape still returns it to the avatar.
      onCloseAutoFocus: event => { if (closedByPress.current) event.preventDefault(); },
    },
  };
}

export function AccountMenu({ user, language, setLanguage, theme, setTheme, open, onOpenChange, onProfile, onLogout, landing }) {
  const copy = accountLabels[normalizeLanguage(language)];
  const outside = useOutsidePress(open, onOpenChange);
  return <Popover.Root open={open} onOpenChange={onOpenChange}>
    <div className="account-wrap">
      <Popover.Trigger asChild>
        <button ref={outside.trigger} className={`account-button account-avatar${user ? '' : ' account-avatar-guest'}`} type="button"
          aria-label={`${copy.account}${user ? `: ${user.full_name || user.email}` : ''}`}>
          {user ? (user.avatar_data_url ? <img src={user.avatar_data_url} alt="" /> : accountInitials(user)) : <GuestAvatar />}
        </button>
      </Popover.Trigger>
    </div>
    <Popover.Portal>
      <Popover.Content {...outside.content} className="account-menu account-preferences" align="end" sideOffset={8} collisionPadding={12} aria-label={copy.account}>
        <div className="account-menu-head">
          <strong>{user ? (user.full_name || user.email) : copy.settings}</strong>
          {user?.full_name && <span>{user.email}</span>}
        </div>
        {user && <button className="account-menu-action" type="button" onClick={onProfile}>{t(language, 'nav.profile')}</button>}
        <div className="account-preference-row">
          <span>{copy.language}</span>
          <LanguageSelect language={language} onChange={setLanguage} landing={landing} open={outside.list.open} onOpenChange={outside.list.onOpenChange} />
        </div>
        <div className="account-preference-row">
          <span id="account-theme-label">{copy.theme}</span>
          <ThemeChips copy={copy} theme={theme} onPick={setTheme} labelledBy="account-theme-label" />
        </div>
        {user && <div className="account-menu-footer">
          <button className="account-menu-action is-logout" type="button" onClick={onLogout}>{t(language, 'auth.logout')}</button>
        </div>}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
