// The mobile app's company header (uzstock-mobile docs/DESIGN.md §6): who, the
// price, the session's move and the price line, on the first screen.
import React from "react";
import { dayMonth } from "../../lib/dayMonth.js";
import { isoDay } from "../../lib/periods.js";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";
import { formatChangeAmount, formatChangePercent, formatMarketNumber } from "../../shared/format.jsx";
import { dailyCandles } from "../../shared/PriceChart.jsx";
import { AppPriceLine } from "./AppPriceLine.jsx";

const say = (lang, ru, uz, en) => (lang === "en" ? en : lang === "uz" ? uz : ru);
const Icon = ({ children, fill = "none" }) => <svg viewBox="0 0 24 24" width="24" height="24" fill={fill} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;

export function AppCompanyHead({ ticker, name, logo, typeLabel, price, change, day, history, asOf, loading, failed, onRetry, favorite, onFavorite, onAlert, onBack, lang }) {
  const candles = React.useMemo(() => dailyCandles(history), [history]);
  const [read, setRead] = React.useState(null);
  const session = isoDay(day);
  const sum = say(lang, "сум", "so‘m", "UZS");
  return (
    <div className="app-company-head">
      <div className="company-app-bar">
        <button className="app-icon-button" type="button" onClick={onBack} aria-label={say(lang, "Назад", "Orqaga", "Back")}><Icon><path d="M19 12H5M11 6l-6 6 6 6" /></Icon></button>
        <CompanyLogo logo={logo} name={name} ticker={ticker} />
        <div className="app-company-name"><h1>{name}</h1><p>{ticker}, {typeLabel}</p></div>
        {onFavorite && <button className={`app-icon-button company-app-fav${favorite ? " is-fav" : ""}`} type="button" aria-pressed={favorite}
          aria-label={say(lang, "Избранное", "Tanlanganlar", "Watchlist")} onClick={onFavorite}>
          <Icon fill={favorite ? "currentColor" : "none"}><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z" /></Icon>
        </button>}
      </div>
      <p className="app-company-price">{price == null ? say(lang, "Нет цены", "Narx yo‘q", "No price") : <>{formatMarketNumber(price, lang)}<small> {sum}</small></>}</p>
      <p className="app-company-move" aria-live="off">
        {read ? `${formatMarketNumber(read.close, lang)} ${sum}, ${dayMonth(isoDay(read.date), lang, { year: true }).replace(/\s*г\.$/, "")}`
          : change ? <>{formatChangeAmount(change.value, lang)} ({formatChangePercent(change.pct, lang)}){session && ` ${say(lang, `за сессию ${dayMonth(session, lang)}`, `${dayMonth(session, lang)} sessiyasida`, `in the ${dayMonth(session, lang)} session`)}`}</>
            : session ? say(lang, `Последняя сделка ${dayMonth(session, lang, { year: true })}`, `Oxirgi bitim: ${dayMonth(session, lang, { year: true })}`, `Last trade ${dayMonth(session, lang, { year: true })}`) : "\u00a0"}
      </p>
      <AppPriceLine candles={candles} asOf={asOf} loading={loading} failed={failed} onRetry={onRetry} lang={lang} onRead={setRead} />
      {onAlert && <button type="button" className="app-alert-button" onClick={onAlert}>
        <Icon><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" /></Icon>{say(lang, "Уведомить", "Xabar berish", "Alert me")}
      </button>}
    </div>
  );
}
