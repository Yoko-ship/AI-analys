// The mobile app's «Избранное» tab (uzstock-mobile docs/DESIGN.md, screen 3):
// the reader's saved securities as one list they can scan on a phone — price and
// session move, the same figures the board shows, a tap away from the company.
// The website keeps its watchlist inside the profile workspace; only the app
// opens this screen (see lib/nativeApp.js nativeView).
import { useMemo } from "react";
import { prepareMarketRows } from "../lib/marketData.js";
import { marketDisplayPrice } from "../shared/marketModel.jsx";
import { formatChangePercent, formatMarketNumber } from "../shared/format.jsx";
import { CompanyLogo } from "../shared/CompanyLogo.jsx";
import { dayMonth } from "../lib/dayMonth.js";
import { t } from "../shared/i18n.jsx";
import { issuerDisplayName } from "../lib/issuerDisplayName.js";

const say = (language, ru, uz, en) => (language === "en" ? en : language === "uz" ? uz : ru);

const bell = (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />
  </svg>
);

/** «7 августа: 1 из 2 ваших бумаг выросла». */
function sessionSum(day, up, count, language) {
  const name = dayMonth(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}`, language);
  const rose = up % 10 === 1 && up % 100 !== 11 ? "выросла" : "выросли";
  return say(language, <>{name}: <b>{up} из {count} ваших бумаг {rose}</b></>, <>{name}: <b>{count} ta qog‘ozingizdan {up} tasi oshdi</b></>, <>{name}: <b>{up} of your {count} securities rose</b></>);
}

// The longest bar takes all the room there is; the rest are to its scale.
const BAR = 56;

function SessionBars({ items, language }) {
  const largest = Math.max(...items.map(({ change }) => Math.abs(change)), 1);
  const height = (change) => Math.max(4, Math.floor((Math.abs(change) / largest) * (change < 0 ? BAR / 2 : BAR)));
  const deepest = Math.max(0, ...items.filter(({ change }) => change < 0).map(({ change }) => height(change)));
  return (
    <div className="app-bars" style={{ "--app-deepest": `${deepest}px` }} role="img" aria-label={items.map(({ ticker, change }) => `${ticker} ${formatChangePercent(change, language)}`).join(", ")}>
      {items.map(({ ticker, change }) => (
        <div key={ticker} className="app-bars-one">
          <div className={`app-bar is-${change > 0 ? "up" : change < 0 ? "down" : "flat"}`}>
            <span>{formatChangePercent(change, language, 1)}</span>
            <i style={{ height: height(change) }} />
          </div>
          <b>{ticker}</b>
        </div>
      ))}
    </div>
  );
}

export function AppWatchlist({ language, favorites, loading, marketRows, tradeStats, securitiesMap, companies, onOpenCompany, onOpenMarket, onAlerts }) {
  const rows = useMemo(() => {
    const prepared = prepareMarketRows(marketRows, tradeStats);
    return Object.fromEntries(prepared.map(row => [String(row.ticker || "").toUpperCase(), row]));
  }, [marketRows, tradeStats]);
  const names = useMemo(() => Object.fromEntries((companies || []).map(c => [String(c.ticker || "").toUpperCase(), c.company_name])), [companies]);
  const sessionDay = useMemo(() => Object.values(rows).reduce((latest, row) => {
    const day = String(row.last_trade_date || "").replace(/-/g, "");
    return /^\d{8}$/.test(day) && (!latest || day > latest) ? day : latest;
  }, null), [rows]);
  const title = t(language, "profile.command.watchlist");
  // Only what traded in that session: an older move is not this day's.
  const moved = sessionDay ? favorites.map(item => String(item.ticker || "").toUpperCase())
    .map(ticker => ({ ticker, change: rows[ticker]?.changePercent, day: String(rows[ticker]?.last_trade_date || "").replace(/-/g, "") }))
    .filter(({ change, day }) => Number.isFinite(change) && day === sessionDay) : [];

  return (
    <section className="app-watchlist" aria-labelledby="app-watchlist-title">
      <header className="app-screen-top">
        <div className="app-screen-head">
          <h1 id="app-watchlist-title">{title}</h1>
          <button type="button" className="app-icon-button" onClick={onOpenMarket} aria-label={t(language, "profile.command.addTicker")}>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          </button>
        </div>
        {favorites.length > 0 && sessionDay && <p className="app-screen-sub">{sessionSum(sessionDay, moved.filter(({ change }) => change > 0).length, favorites.length, language)}</p>}
        {moved.length > 0 && <SessionBars items={moved} language={language} />}
      </header>
      {loading && !favorites.length ? (
        <p className="app-watchlist-empty" role="status">{say(language, "Загрузка…", "Yuklanmoqda…", "Loading…")}</p>
      ) : favorites.length ? (
        <ul className="app-watchlist-list">
          {favorites.map(item => {
            const ticker = String(item.ticker || "").toUpperCase();
            const row = rows[ticker];
            const price = row ? marketDisplayPrice(row) : null;
            const change = row?.changePercent ?? null;
            const tone = change === null || Math.abs(change) < 0.005 ? "flat" : change > 0 ? "up" : "down";
            // The short name the company page heads itself with, not the legal
            // «… aksiyadorlik jamiyati» form that fills a phone row.
            const legal = item.company_name || names[ticker] || row?.name || "";
            const name = issuerDisplayName({ ...(securitiesMap?.[ticker] || {}), name: legal || securitiesMap?.[ticker]?.name }, ticker);
            const hasAlert = Boolean(item.price_alert_enabled || item.news_alert_enabled || item.report_alert_enabled || item.pattern_alert_enabled);
            return (
              <li key={ticker} className="app-watchlist-item">
                <button type="button" className="app-watchlist-main" onClick={() => onOpenCompany(ticker)}>
                  <CompanyLogo logo={securitiesMap?.[ticker]?.logo_url} name={name || ticker} ticker={ticker} />
                  <span className="app-watchlist-id">
                    <strong>{ticker}</strong>
                    {name ? <small>{name}</small> : null}
                  </span>
                  <span className="app-watchlist-quote">
                    <strong>{formatMarketNumber(price, language)}</strong>
                    <small className={`is-${tone}`}>{change === null ? say(language, "нет сделок", "bitim yo'q", "no trades") : formatChangePercent(change, language)}</small>
                  </span>
                </button>
                <button type="button" className={`app-watchlist-alert${hasAlert ? " is-on" : ""}`} onClick={() => onAlerts(item)}
                  aria-label={`${t(language, "profile.command.alertSettings")}: ${ticker}`} aria-pressed={hasAlert}>
                  {bell}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="app-watchlist-empty">
          <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" /></svg>
          <p>{t(language, "profile.favoritesEmpty")}</p>
          <button type="button" className="app-primary-button" onClick={onOpenMarket}>{say(language, "Открыть рынок", "Bozorni ochish", "Open the market")}</button>
        </div>
      )}
    </section>
  );
}
