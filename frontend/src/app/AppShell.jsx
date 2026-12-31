// The mobile app's own navigation: a bottom tab bar, the «Ещё» screen and an
// offline notice. Rendered only inside the app (see lib/nativeApp.js); the website
// keeps its header navigation. Design: uzstock-mobile docs/DESIGN.md.
import { useEffect, useRef, useState } from "react";
import { CompanyLogo } from "../shared/CompanyLogo.jsx";
import { AppIcon } from "./AppIcon.jsx";

const say = (language, ru, uz, en) => (language === "en" ? en : language === "uz" ? uz : ru);

// Which tab a screen belongs to: the one the reader came through. Tools and the
// account open from «Ещё», so that tab stays lit while they are on screen.
const MARKET_VIEWS = ["market", "company", "chart", "bond"];
const NEWS_VIEWS = ["news", "newsArticle", "announcementArticle"];
const MORE_VIEWS = ["heatmap", "issuers", "bankfx", "companyCompare", "catalog", "backtest", "profile", "auth", "feedback", "privacy", "accountDeletion"];

export function appTabOf(view, moreOpen = false) {
  if (moreOpen || MORE_VIEWS.includes(view)) return "more";
  if (MARKET_VIEWS.includes(view)) return "market";
  if (view === "watchlist") return "watch";
  return NEWS_VIEWS.includes(view) ? "news" : null;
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
          <span className="app-tab-icon"><AppIcon name={key} /></span>
          <span className="app-tab-label">{label}</span>
        </button>
      ))}
    </nav>
  );
}

// What each tool looks like, so the tile is found by its picture. Drawn, not data.
const PICTURES = {
  heatmap: <span className="app-tile-map">{["up", "down", "strong", "soft", "up", "fall"].map((tone, i) => <i key={i} className={`is-${tone}`} />)}</span>,
  bankfx: <span className="app-tile-money">$ € ₽</span>,
  companyCompare: <svg viewBox="0 0 136 44" width="136" height="44" fill="none" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path stroke="#ffc522" d="M2 32 28 24 52 28 80 12 106 16 134 4" /><path stroke="#4fd0c0" d="M2 20 28 28 52 18 80 28 106 24 134 27" /></svg>,
  backtest: <svg viewBox="0 0 136 44" width="136" height="44" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M2 40H134" opacity=".35" /><path d="M2 34 30 26 58 30 84 14" /><path d="M84 14 108 18 134 5" strokeDasharray="1 8" /></svg>,
  catalog: <span className="app-tile-bars">{[20, 28, 25, 35, 44].map(height => <i key={height} style={{ height }} />)}</span>,
};
// The largest issuers by turnover, whose marks readers know.
const KNOWN = ["UZTL", "HMKB", "SQBN"];

export function AppMoreSheet({ language, user, canAccessCatalog, theme, onToggleTheme, onLanguage, onOpen, onRegister, onLogout, onClose, logos }) {
  const panel = useRef(null);
  useEffect(() => {
    panel.current?.focus();
    const onKey = (event) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const tools = [
    ["heatmap", say(language, "Тепловая карта", "Issiqlik xaritasi", "Heat map")],
    ["issuers", say(language, "Эмитенты", "Emitentlar", "Issuers")],
    ["bankfx", say(language, "Курсы валют в банках", "Banklarda valyuta kurslari", "Bank exchange rates")],
    ["companyCompare", say(language, "Сравнение компаний", "Kompaniyalarni solishtirish", "Compare companies")],
    ["backtest", say(language, "Бэктест стратегий", "Strategiyalar bektesti", "Strategy backtest")],
    ...(canAccessCatalog ? [["catalog", say(language, "Каталог отчётов", "Hisobotlar katalogi", "Report catalog")]] : []),
  ];
  const title = say(language, "Ещё", "Yana", "More");
  return (
    <div className="app-more" role="dialog" aria-modal="true" aria-label={title} ref={panel} tabIndex={-1}>
      <header className="app-more-head">
        <h2>{title}</h2>
        {user ? <>
          <p>{user.full_name || user.email}</p>
          <div className="app-more-account">
            <button type="button" className="is-main" onClick={() => onOpen("profile")}>{say(language, "Профиль", "Profil", "Profile")}</button>
            <button type="button" onClick={onLogout}>{say(language, "Выйти", "Chiqish", "Sign out")}</button>
          </div>
        </> : <>
          <p>{say(language, "Войдите, и избранное с уведомлениями сохранится на всех устройствах.", "Kiring, tanlanganlar va bildirishnomalar barcha qurilmalarda saqlanadi.", "Sign in to keep your watchlist and alerts on every device.")}</p>
          <div className="app-more-account">
            <button type="button" className="is-main" onClick={() => onOpen("auth")}>{say(language, "Войти", "Kirish", "Sign in")}</button>
            <button type="button" onClick={onRegister}>{say(language, "Создать аккаунт", "Hisob ochish", "Create account")}</button>
          </div>
        </>}
      </header>
      <div className="app-tiles">
        {tools.map(([view, label]) => (
          <button key={view} type="button" className={`app-tile is-${view}`} onClick={() => onOpen(view)}>
            <span className="app-tile-art" aria-hidden="true">{view === "issuers"
              ? KNOWN.map(ticker => <CompanyLogo key={ticker} logo={logos?.[ticker]?.logo_url} name={ticker} ticker={ticker} />) : PICTURES[view]}</span>
            <span className="app-tile-name">{label}</span>
          </button>
        ))}
      </div>
      <button type="button" className="app-more-row" onClick={onToggleTheme}>
        <AppIcon name="moon" /><span>{say(language, "Тема", "Mavzu", "Theme")}</span>
        <span className="app-more-value">{theme === "dark" ? say(language, "Тёмная", "Qorong'i", "Dark") : say(language, "Светлая", "Yorug'", "Light")}</span>
      </button>
      <div className="app-more-row app-more-languages" role="group" aria-label={say(language, "Язык", "Til", "Language")}>
        <AppIcon name="globe" />
        {LANGUAGES.map(([code, name]) => (
          <button key={code} type="button" aria-pressed={language === code} onClick={() => onLanguage(code)}>{name}</button>
        ))}
      </div>
      <button type="button" className="app-more-row" onClick={() => onOpen("feedback")}>
        <AppIcon name="feedback" /><span>{say(language, "Обратная связь", "Fikr-mulohaza", "Feedback")}</span>
      </button>
      <button type="button" className="app-more-row" onClick={() => onOpen("privacy")}>
        <AppIcon name="privacy" /><span>{say(language, "Конфиденциальность", "Maxfiylik", "Privacy")}</span>
      </button>
      {user?.is_admin && <button type="button" className="app-more-row" onClick={() => onOpen("admin")}>
        <AppIcon name="more" /><span>{say(language, "Админка", "Admin", "Admin")}</span>
      </button>}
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
