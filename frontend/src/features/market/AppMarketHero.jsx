// The top of the mobile app's board (uzstock-mobile docs/DESIGN.md §6): how many
// securities rose and fell, and a small map of the most traded ones. The figures
// are the board's own (marketSummary.js); nothing is counted here.
import { useEffect, useRef } from "react";
import { dayMonth } from "../../lib/dayMonth.js";
import { formatChangePercent } from "../../shared/format.jsx";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";
import { HeaderActions } from "../../shared/HeaderActions.jsx";
import { changePeriodLabel } from "../../shared/marketPeriods.jsx";
import { mt } from "../../shared/marketCopy.jsx";
import { heatStep } from "./heatStep.js";
import { squarifyTreemap } from "./squarify.js";

const say = (lang, ru, uz, en) => (lang === "en" ? en : lang === "uz" ? uz : ru);
const one = (count) => count % 10 === 1 && count % 100 !== 11;
// The map is laid out in this box and drawn in percents of it, so it fits any phone.
const W = 328, H = 200;
// By area alone the leader of a quiet session takes the whole map and the rest
// cannot be read, so the weight is softened. It is a picture of who trades, not a scale.
const weight = (turnover) => turnover ** 0.55;

const MagnifierIcon = () => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></svg>;
const CrossIcon = () => <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>;

export function AppMarketHero({ lang, stats, leaders, changePeriod, smap, bonds, query, onQueryChange, searching, onSearching, onOpenCompany }) {
  const field = useRef(null);
  useEffect(() => { if (searching) field.current?.focus(); }, [searching]);
  const close = () => { onQueryChange(""); onSearching(false); };
  const day = stats.boardDay ? dayMonth(`${stats.boardDay.slice(0, 4)}-${stats.boardDay.slice(4, 6)}-${stats.boardDay.slice(6, 8)}`, lang) : null;
  const over = changePeriod === "1d" ? day : changePeriodLabel(changePeriod, lang, "label");
  const tiles = squarifyTreemap(leaders.map((row) => ({ row, value: weight(row.stockVolume) })), 0, 0, W, H);
  return (
    <section className="app-market-hero">
      {!bonds && <HeaderActions>
        <button type="button" className="app-icon-button" aria-expanded={searching} onClick={() => (searching ? close() : onSearching(true))}
          aria-label={searching ? say(lang, "Закрыть поиск", "Qidiruvni yopish", "Close search") : say(lang, "Поиск", "Qidiruv", "Search")}>
          {searching ? <CrossIcon /> : <MagnifierIcon />}
        </button>
      </HeaderActions>}
      {searching && !bonds ? (
        <input ref={field} className="app-search" type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder={mt(lang, "search")} aria-label={mt(lang, "search")} />
      ) : <>
        {over && <p className="app-market-sum">{over}: <b>{stats.advancers} {say(lang, one(stats.advancers) ? "выросла" : "выросли", "oshdi", "up")}</b>, <b>{stats.decliners} {say(lang, one(stats.decliners) ? "упала" : "упали", "tushdi", "down")}</b></p>}
        {!bonds && tiles.length > 0 && <div className="app-heat" role="group" aria-label={say(lang, "Карта рынка", "Bozor xaritasi", "Market map")}>
          {tiles.map(({ row, x, y, w, h }) => {
            const large = w > 66 && h > 78;
            return (
              <button key={row.ticker} type="button" onClick={() => onOpenCompany(row.ticker)} className={`app-heat-tile is-${heatStep(row.changePercent)}${large ? " is-large" : ""}`}
                style={{ left: `${(x / W) * 100}%`, top: `${(y / H) * 100}%`, width: `calc(${(w / W) * 100}% - 3px)`, height: `calc(${(h / H) * 100}% - 3px)` }}>
                {large && <CompanyLogo logo={smap[row.ticker]?.logo_url} name={row.name || row.ticker} ticker={row.ticker} />}
                <b>{row.ticker}</b><span>{formatChangePercent(row.changePercent, lang, 1)}</span>
              </button>
            );
          })}
        </div>}
      </>}
    </section>
  );
}
