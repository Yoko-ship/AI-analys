// The mobile app's header (uzstock-mobile docs/DESIGN.md §6): the screen's name,
// the way back from a tool, the page's own buttons and the bell. The company, the
// watchlist and the sign-in screens draw a header of their own.
import { AppIcon } from "./AppIcon.jsx";

const say = (language, ru, uz, en) => (language === "en" ? en : language === "uz" ? uz : ru);

// The tabs' own screens have no way back; an article names itself, so its header
// only says where the reader is.
const TITLES = {
  market: ["Рынок", "Bozor", "Market"],
  news: ["Новости", "Yangiliklar", "News"],
  heatmap: ["Тепловая карта", "Issiqlik xaritasi", "Heat map"],
  issuers: ["Эмитенты", "Emitentlar", "Issuers"],
  bankfx: ["Курсы валют", "Valyuta kurslari", "Exchange rates"],
  companyCompare: ["Сравнение", "Solishtirish", "Compare"],
  backtest: ["Бэктест", "Bektest", "Backtest"],
  catalog: ["Каталог", "Katalog", "Catalog"],
  feedback: ["Обратная связь", "Fikr-mulohaza", "Feedback"],
  profile: ["Профиль", "Profil", "Profile"],
  privacy: ["Конфиденциальность", "Maxfiylik", "Privacy"],
  accountDeletion: ["Удаление аккаунта", "Hisobni o‘chirish", "Delete account"],
  admin: ["Админка", "Admin", "Admin"],
  newsArticle: ["Новость", "Yangilik", "News"],
  announcementArticle: ["Событие", "Voqea", "Event"],
  chart: ["График", "Grafik", "Chart"],
  bond: ["Облигация", "Obligatsiya", "Bond"],
};
const TABS = ["market", "news"];
// Their pages carry the heading: the story, the security, the reader's name.
const NAMED_BY_PAGE = ["newsArticle", "announcementArticle", "chart", "bond", "profile", "privacy", "accountDeletion"];
const OWN_HEADER = ["company", "watchlist", "auth"];

export function AppHeader({ language, activeView, onBack, children }) {
  const title = say(language, ...(TITLES[activeView] || TITLES.market));
  const Name = NAMED_BY_PAGE.includes(activeView) ? "strong" : "h1";
  return (
    <header className={`topbar app-header${TABS.includes(activeView) ? "" : " has-back"}`} hidden={OWN_HEADER.includes(activeView)}>
      {!TABS.includes(activeView) && <button type="button" className="app-icon-button" onClick={onBack} aria-label={say(language, "Назад", "Orqaga", "Back")}><AppIcon name="back" /></button>}
      <Name className="app-header-title">{title}</Name>
      <div className="topbar-actions">
        <div className="topbar-page-slot" id="topbar-page-slot" />
        {children}
      </div>
    </header>
  );
}
