// The mobile app's own navigation: a bottom tab bar, the «Ещё» screen and an
// offline notice. Rendered only inside the app (see lib/nativeApp.js); the website
// keeps its header navigation. Design: uzstock-mobile docs/DESIGN.md.
import { useEffect, useRef, useState } from "react";

const say = (language, ru, uz, en) => (language === "en" ? en : language === "uz" ? uz : ru);

// Which tab a screen belongs to: the one the reader came through. Tools and the
// account open from «Ещё», so that tab stays lit while they are on screen.
const MARKET_VIEWS = ["market", "company", "chart", "bond"];
const NEWS_VIEWS = ["news", "newsArticle", "announcementArticle"];
const MORE_VIEWS = ["heatmap", "issuers", "bankfx", "companyCompare", "catalog", "backtest", "profile", "auth", "feedback"];

export function appTabOf(view, moreOpen = false) {
  if (moreOpen || MORE_VIEWS.includes(view)) return "more";
  if (MARKET_VIEWS.includes(view)) return "market";
  if (view === "watchlist") return "watch";
  return NEWS_VIEWS.includes(view) ? "news" : null;
}

const icons = {
  market: <path d="M3 3v18h18M7 15l4-4 3 3 5-6" />,
  watch: <path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" />,
  news: <><path d="M4 5h13v14H6a2 2 0 0 1-2-2z" /><path d="M17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5" /></>,
  more: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></>,
};

function Icon({ name }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icons[name]}
    </svg>
  );
}

const typing = () => document.activeElement?.matches?.("input, textarea, select, [contenteditable]") || false;

// Android shrinks the page for the keyboard, which would lift the tabs over the
// field being typed in. Focus alone does not tell: closing the keyboard keeps it.
function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let width = window.innerWidth;
    let tallest = window.innerHeight;
    const update = () => {
      if (window.innerWidth !== width) { width = window.innerWidth; tallest = 0; }
      tallest = Math.max(tallest, window.innerHeight);
      setOpen(typing() && window.innerHeight < tallest * 0.8);
    };
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return open;
}

export function AppTabBar({ language, activeView, moreOpen, onMarket, onWatchlist, onNews, onMore }) {
  const current = appTabOf(activeView, moreOpen);
  const keyboardOpen = useKeyboardOpen();
  const tabs = [
    ["market", say(language, "Рынок", "Bozor", "Market"), onMarket],
    ["watch", say(language, "Избранное", "Tanlanganlar", "Watchlist"), onWatchlist],
    ["news", say(language, "Новости", "Yangiliklar", "News"), onNews],
    ["more", say(language, "Ещё", "Yana", "More"), onMore],
  ];
  return (
    <nav className="app-tabbar" hidden={keyboardOpen} aria-label={say(language, "Разделы", "Bo'limlar", "Sections")}>
      {tabs.map(([key, label, onSelect]) => (
        <button key={key} type="button" className="app-tab" aria-current={current === key ? "page" : undefined} onClick={onSelect}>
          <span className="app-tab-icon"><Icon name={key} /></span>
          <span className="app-tab-label">{label}</span>
        </button>
      ))}
    </nav>
  );
}

export function AppMoreSheet({ language, user, canAccessCatalog, theme, onToggleTheme, onLanguage, onOpen, onLogout, onClose }) {
  const panel = useRef(null);
  useEffect(() => {
    panel.current?.focus();
    const onKey = (event) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const tools = [
    ["heatmap", say(language, "Тепловая карта", "Issiqlik xaritasi", "Heat map")],
    ["bankfx", say(language, "Курсы валют в банках", "Banklarda valyuta kurslari", "Bank exchange rates")],
    ["issuers", say(language, "Эмитенты", "Emitentlar", "Issuers")],
    ["companyCompare", say(language, "Сравнение компаний", "Kompaniyalarni solishtirish", "Compare companies")],
    ["backtest", say(language, "Бэктест стратегий", "Strategiyalar bektesti", "Strategy backtest")],
    ...(canAccessCatalog ? [["catalog", say(language, "Каталог отчётов", "Hisobotlar katalogi", "Report catalog")]] : []),
  ];
  const account = [
    user ? ["profile", say(language, "Профиль", "Profil", "Profile")] : ["auth", say(language, "Войти", "Kirish", "Sign in")],
    ["feedback", say(language, "Обратная связь", "Fikr-mulohaza", "Feedback")],
  ];
  const row = ([view, label]) => (
    <button key={view} type="button" className="app-more-row" onClick={() => onOpen(view)}>
      <span>{label}</span><span className="app-more-chevron" aria-hidden="true">›</span>
    </button>
  );
  return (
    <div className="app-more" role="dialog" aria-modal="true" aria-label={say(language, "Ещё", "Yana", "More")} ref={panel} tabIndex={-1}>
      <header className="app-more-head">
        <h2>{say(language, "Ещё", "Yana", "More")}</h2>
        <button type="button" className="app-more-close" aria-label={say(language, "Закрыть", "Yopish", "Close")} onClick={onClose}>×</button>
      </header>
      {user ? <p className="app-more-account">{user.full_name || user.email}</p> : null}
      <h3>{say(language, "Инструменты", "Vositalar", "Tools")}</h3>
      <div className="app-more-group">{tools.map(row)}</div>
      <h3>{say(language, "Аккаунт", "Hisob", "Account")}</h3>
      <div className="app-more-group">{account.map(row)}</div>
      <h3>{say(language, "Настройки", "Sozlamalar", "Settings")}</h3>
      <div className="app-more-group">
        <button type="button" className="app-more-row" onClick={onToggleTheme}>
          <span>{say(language, "Тема", "Mavzu", "Theme")}</span>
          <span className="app-more-value">{theme === "dark" ? say(language, "Тёмная", "Qorong'i", "Dark") : say(language, "Светлая", "Yorug'", "Light")}</span>
        </button>
        <div className="app-more-row app-more-languages" role="group" aria-label={say(language, "Язык", "Til", "Language")}>
          {LANGUAGES.map(([code, name]) => (
            <button key={code} type="button" aria-pressed={language === code} onClick={() => onLanguage(code)}>{name}</button>
          ))}
        </div>
      </div>
      {user ? (
        <button type="button" className="app-more-logout" onClick={onLogout}>{say(language, "Выйти", "Chiqish", "Sign out")}</button>
      ) : null}
    </div>
  );
}

const LANGUAGES = [["ru", "Русский", "RU"], ["uz", "O'zbekcha", "UZ"], ["en", "English", "EN"]];

/**
 * The sign-in screen's language switch (DESIGN.md screen 9). The app hides the
 * site header there, so the language has to be reachable before signing in.
 * A native <select>: Android draws its own picker for it.
 */
export function AppLanguagePill({ language, onLanguage }) {
  const current = LANGUAGES.find(([code]) => code === language) || LANGUAGES[0];
  return (
    <label className="app-language-pill">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" /></svg>
      <span aria-hidden="true">{current[2]}</span>
      <select value={current[0]} onChange={event => onLanguage(event.target.value)} aria-label={say(language, "Язык", "Til", "Language")}>
        {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
    </label>
  );
}

export function OfflineNotice({ language }) {
  const [offline, setOffline] = useState(() => typeof navigator !== "undefined" && navigator.onLine === false);
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  if (!offline) return null;
  return (
    <div className="app-offline" role="alert">
      <strong>{say(language, "Нет подключения к интернету", "Internet aloqasi yo'q", "No internet connection")}</strong>
      <span>{say(language, "Данные обновятся, когда связь вернётся.", "Aloqa tiklanganda ma'lumotlar yangilanadi.", "Data will refresh when you are back online.")}</span>
    </div>
  );
}
