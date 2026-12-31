// The leaders of the mobile app's board: one list at a time, moved by a finger.
import { useState } from "react";
import { changePeriodLabel } from "../../shared/marketPeriods.jsx";
import { formatCompactVolume } from "../../shared/marketModel.jsx";
import { formatChangePercent } from "../../shared/format.jsx";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";

const say = (lang, ru, uz, en) => (lang === "en" ? en : lang === "uz" ? uz : ru);

export function AppLeaders({ stats, lang, changePeriod, onOpenCompany, smap }) {
  const [shown, setShown] = useState("up");
  const lists = [
    ["up", say(lang, "Рост", "O‘sish", "Gainers"), stats.topGainers],
    ["down", say(lang, "Падение", "Tushish", "Losers"), stats.topLosers],
    ["vol", say(lang, "Ликвидность", "Likvidlik", "Turnover"), stats.topVolume],
  ];
  const rows = lists.find(([key]) => key === shown)[2];
  if (!lists.some(([, , list]) => list.length)) return null;
  return (
    <section className="app-leaders" aria-label={say(lang, "Лидеры", "Yetakchilar", "Leaders")}>
      <div className="app-leaders-tabs">
        {lists.map(([key, label]) => <button key={key} type="button" aria-pressed={shown === key} onClick={() => setShown(key)}>{label}</button>)}
        {changePeriod !== "1d" && <span>{changePeriodLabel(changePeriod, lang, "short")}</span>}
      </div>
      <div className="app-leaders-list" key={shown}>
        {rows.length ? rows.map((row) => (
          <button key={row.ticker} type="button" className="app-leader" onClick={() => onOpenCompany(row.ticker)}>
            <span><CompanyLogo logo={smap[row.ticker]?.logo_url} name={row.name || row.ticker} ticker={row.ticker} /><b>{row.ticker}</b></span>
            <strong className={`is-${shown}`}>{shown === "vol" ? formatCompactVolume(row.stockVolume, lang) : formatChangePercent(row.changePercent, lang, 1)}</strong>
          </button>
        )) : <p>{say(lang, "Таких бумаг нет", "Bunday qog‘ozlar yo‘q", "None")}</p>}
      </div>
    </section>
  );
}
