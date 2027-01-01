import { BrandIcon } from "./BrandIcon.jsx";
import { DISCLAIMER } from "./DisclaimerNote.jsx";
import { normalizeLanguage } from "./i18n.jsx";
import { localizedPath } from "../lib/languagePath.js";
import { BONDS_ADDRESS } from "../lib/marketAddress.js";
import { tashkentStamp } from "../lib/tashkentTime.js";
import "./siteFooter.css";

const COPY = {
  ru: {
    about: "Котировки, отчёты и показатели компаний фондового рынка Узбекистана.",
    market: "Рынок", shares: "Акции", bonds: "Облигации", catalog: "Каталог", compare: "Сравнение компаний", backtest: "Бэктест",
    more: "Ещё", news: "Новости", calendar: "Календарь событий", currency: "Курсы валют в банках", feedback: "Обратная связь",
    sources: "Откуда данные", quotes: "Котировки", exchange: "РФБ «Тошкент»", reports: "Отчётность компаний",
  },
  uz: {
    about: "O‘zbekiston fond bozoridagi kompaniyalarning kotirovkalari, hisobotlari va ko‘rsatkichlari.",
    market: "Bozor", shares: "Aksiyalar", bonds: "Obligatsiyalar", catalog: "Katalog", compare: "Kompaniyalarni taqqoslash", backtest: "Bektest",
    more: "Yana", news: "Yangiliklar", calendar: "Voqealar taqvimi", currency: "Banklarda valyuta kurslari", feedback: "Fikr-mulohaza",
    sources: "Ma’lumotlar qayerdan", quotes: "Kotirovkalar", exchange: "“Toshkent” RFB", reports: "Kompaniyalar hisobotlari",
  },
  en: {
    about: "Quotes, reports and figures of the companies on Uzbekistan’s stock market.",
    market: "Market", shares: "Shares", bonds: "Bonds", catalog: "Catalog", compare: "Compare companies", backtest: "Backtest",
    more: "More", news: "News", calendar: "Events calendar", currency: "Bank exchange rates", feedback: "Feedback",
    sources: "Data sources", quotes: "Quotes", exchange: "Tashkent Stock Exchange", reports: "Company reports",
  },
};
const COLUMNS = [
  ["market", [["shares", "/market"], ["bonds", BONDS_ADDRESS], ["catalog", "/catalog"], ["compare", "/compare"], ["backtest", "/backtest"]]],
  ["more", [["news", "/news"], ["calendar", "/news?tab=calendar"], ["currency", "/currency"], ["feedback", "/feedback"]]],
];

/**
 * The end of every page a reader opens (specification of 28.12.2026). `quotesAt` is the
 * moment the board's header shows; without one only the exchange is named. `children`
 * are the credits a page owes besides (the charts' library).
 */
export function SiteFooter({ language, quotesAt = null, onOpen, children }) {
  const lang = normalizeLanguage(language);
  const copy = COPY[lang] || COPY.ru;
  const stamp = tashkentStamp(quotesAt);
  // Any other press (a new tab, a new window) is left to the browser.
  const press = (path) => (event) => {
    if (!onOpen || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpen(path);
  };
  return <footer className="site-footer">
    <div className="site-footer-inner">
      <div className="site-footer-grid">
        <div>
          <strong className="site-footer-brand"><BrandIcon className="site-footer-mark" decorative />UZStock</strong>
          <p>{copy.about}</p>
        </div>
        {COLUMNS.map(([column, links]) => <nav key={column} aria-label={copy[column]}>
          <h2>{copy[column]}</h2>
          <ul>{links.map(([key, path]) => <li key={key}><a href={localizedPath(path, lang)} onClick={press(path)}>{copy[key]}</a></li>)}</ul>
        </nav>)}
        <div>
          <h2>{copy.sources}</h2>
          <dl>
            <dt>{copy.quotes}</dt>
            <dd>{copy.exchange}{stamp && <>, <time dateTime={quotesAt}>{stamp}</time></>}</dd>
            <dt>{copy.reports}</dt>
            <dd>openinfo.uz</dd>
          </dl>
        </div>
      </div>
      <div className="site-footer-law">
        <p>{DISCLAIMER[lang] || DISCLAIMER.ru}</p>
        <span>© {new Date().getFullYear()} UZStock</span>
      </div>
      {children}
    </div>
  </footer>;
}
