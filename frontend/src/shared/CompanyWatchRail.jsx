import React from "react";
import { dataFetch as fetch } from "../session/dataFetch.js";
import { listingMatcher } from "../lib/listingSearch.js";
import { sectorOf } from "../lib/sectors.js";
import { sectorLabel } from "./marketCopy.jsx";
import { formatChangePercent, formatMarketNumber } from "./format.jsx";
import { useMediaQuery } from "./useMediaQuery.js";
import "./watchRail.css";

const upper = (row) => String(row.ticker || "").toUpperCase();
const toneOf = (change) => (change > 0 ? "pos" : change < 0 ? "neg" : "");
const SECTOR_ROWS = 12;
const LEADERS = 5;
// On a phone: so many, and the rest on request.
const SHORT = 6;

/**
 * A row's price line, from stored settled closes (/api/quotes/series). Without axis or
 * label: at this size only the shape can be read, and fewer than two sessions have no
 * shape. Its colour is that of the change printed beside it.
 */
function RailSparkline({ points, change }) {
  const closes = (Array.isArray(points) ? points : []).map((p) => Number(p?.[1])).filter((v) => v > 0);
  if (closes.length < 2) return <span className="rail-spark" />;
  const W = 56, H = 22, PAD = 2;
  const min = Math.min(...closes), range = Math.max(...closes) - min || 1;
  const d = closes.map((v, i) => `${i ? "L" : "M"}${(PAD + (i / (closes.length - 1)) * (W - PAD * 2)).toFixed(1)},${(PAD + (1 - (v - min) / range) * (H - PAD * 2)).toFixed(1)}`).join(" ");
  return (
    <svg className={`rail-spark tone-${toneOf(change) || "flat"}`} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" preserveAspectRatio="none">
      <path d={d} pathLength="1" />
    </svg>
  );
}

/** Which securities each list holds. Pure: the prices are fetched for exactly these. */
function watchRailLists({ ticker, rows, securitiesMap, favorites }) {
  const up = String(ticker || "").toUpperCase(), marked = favorites || new Set();
  const priced = (Array.isArray(rows) ? rows : []).filter((r) => r.lastPrice > 0);
  // sectorOf answers "other" for a ticker the catalog does not classify — a
  // bucket, not a sector. Listing its members as peers would put a fund next to
  // a cement plant and call them comparable.
  const mine = sectorOf(up, securitiesMap, null);
  const bySector = (!mine || mine === "other") ? [] : priced
    .filter((r) => upper(r) !== up && sectorOf(r.ticker, securitiesMap, null) === mine)
    .sort((a, b) => (b.marketCap || 0) - (a.marketCap || 0)).slice(0, SECTOR_ROWS);
  // Movers need a move: the exchange carries a close forward through sessions
  // with no executions, so an untraded security sits at exactly 0 % and would
  // otherwise fill the list from the middle outwards. `tradedToday` is the same
  // activity test the board uses — last == prev proves nothing on its own.
  const sorted = priced.filter((r) => Number.isFinite(r.changePercent) && r.tradedToday).sort((a, b) => b.changePercent - a.changePercent);
  const movers = [...sorted.slice(0, LEADERS), ...sorted.slice(-LEADERS).reverse()].filter((r, i, all) => all.indexOf(r) === i);
  return { priced, favRows: priced.filter((r) => marked.has(upper(r))), bySector, movers };
}

/** The recent closes of the securities listed, in one request. */
function useRailSeries(tickers) {
  const [series, setSeries] = React.useState({});
  const key = [...new Set(tickers)].sort().join(",");
  React.useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    // The security's own chart and figures take the first network slots.
    const timer = window.setTimeout(() => {
      fetch(`/api/quotes/series?tickers=${encodeURIComponent(key)}&days=30`).then((r) => r.json())
        .then((d) => { if (alive && d?.ok) setSeries(d.series || {}); }).catch(() => {});
    }, 700);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [key]);
  return series;
}

/**
 * Other securities in one card: «Избранное», «Сектор», «Лидеры» (specification of
 * 25.12.2026, §7). With `search` any security can be found here too.
 */
function CompanyWatchRail({ ticker, rows, securitiesMap, favorites, onToggleFavorite, onOpen, signedIn, search = false, lang }) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const up = String(ticker || "").toUpperCase(), marked = favorites || new Set();
  const short = useMediaQuery("(max-width: 760px)");
  const [picked, setPicked] = React.useState(null);
  const [all, setAll] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const { priced, favRows, bySector, movers } = React.useMemo(() => watchRailLists({ ticker, rows, securitiesMap, favorites }), [ticker, rows, securitiesMap, favorites]);
  const series = useRailSeries([...favRows, ...bySector, ...movers].map(upper));
  const matches = React.useMemo(() => (query.trim() ? listingMatcher(query.trim(), priced.map((r) => ({ ticker: r.ticker, isin: r.isin, names: [r.name] }))) : null), [query, priced]);
  if (!priced.length) return null;

  const lists = [
    { key: "favorites", title: t("Избранное", "Tanlanganlar", "Watchlist"), items: favRows,
      empty: signedIn ? t("Пока пусто: отметьте бумагу звёздочкой", "Hozircha bo‘sh: qog‘ozni yulduzcha bilan belgilang", "Empty: mark a security with a star")
        : t("Войдите, чтобы вести список", "Ro‘yxat uchun kiring", "Sign in to keep a list") },
    { key: "sector", title: t("Сектор", "Soha", "Sector"), items: bySector, empty: t("Других бумаг этого сектора нет", "Bu sohada boshqa qog‘oz yo‘q", "No other securities in this sector") },
    { key: "leaders", title: t("Лидеры", "Liderlar", "Leaders"), items: movers, empty: t("Сегодня сделок ещё не было", "Bugun hali bitim bo‘lmagan", "No trades yet today") },
  ];
  // Until the reader picks one, the first with something in it.
  const current = lists.find((one) => one.key === picked) || lists.find((one) => one.items.length) || lists[0];
  const items = matches ? priced.filter((r) => matches(r.ticker)).slice(0, 40) : current.items;
  const shown = short && !all ? items.slice(0, SHORT) : items;
  const row = (r) => {
    const tk = upper(r), isFav = marked.has(tk);
    return (
      <div className={`rail-row ${tk === up ? "is-current" : ""}`} key={tk}>
        <button type="button" className="rail-row-open" aria-current={tk === up ? "true" : undefined} onClick={() => onOpen?.(tk)}>
          <span className="rail-row-name"><span className="rail-row-ticker">{tk}</span>
            <span className="rail-row-sub">{matches ? r.name || "" : sectorLabel(lang, sectorOf(tk, securitiesMap, null))}</span></span>
          <RailSparkline points={series[tk]} change={r.changePercent} />
          <span className="rail-row-figures">
            <span className="rail-row-price">{formatMarketNumber(r.lastPrice, lang)}</span>
            <span className={`rail-row-change ${toneOf(r.changePercent)}`}>{Number.isFinite(r.changePercent) ? formatChangePercent(r.changePercent, lang) : "—"}</span>
          </span>
        </button>
        <button type="button" className={`rail-fav ${isFav ? "on" : ""}`} aria-pressed={isFav}
          aria-label={`${isFav ? t("Убрать из избранного", "Tanlanganlardan olib tashlash", "Remove from the watchlist") : t("В избранное", "Tanlanganlarga", "Add to the watchlist")}: ${tk}`}
          onClick={() => onToggleFavorite?.(tk, r.name)}>{isFav ? "★" : "☆"}</button>
      </div>
    );
  };
  return (
    <section className="company-watch-rail co-sidebar-block" data-testid="watch-rail" aria-label={t("Другие бумаги", "Boshqa qog‘ozlar", "Other securities")}>
      {search && <input className="rail-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)}
        placeholder={t("Поиск бумаги", "Qog‘oz qidirish", "Search securities")} aria-label={t("Поиск бумаги", "Qog‘oz qidirish", "Search securities")} />}
      {!matches && (
        <div className="rail-tabs" role="group">
          {lists.map((one) => <button key={one.key} type="button" data-list={one.key} aria-pressed={one === current} onClick={() => { setPicked(one.key); setAll(false); }}>{one.title}</button>)}
        </div>
      )}
      {items.length ? <div className="rail-rows" key={matches ? "found" : current.key}>{shown.map(row)}</div>
        : <p className="rail-empty muted">{matches ? t("Ничего не нашлось. Проверьте тикер.", "Hech narsa topilmadi. Tikerni tekshiring.", "Nothing found. Check the ticker.") : current.empty}</p>}
      {shown.length < items.length && <button type="button" className="rail-all" onClick={() => setAll(true)}>{t("Показать все", "Hammasini ko‘rsatish", "Show all")} ({items.length})</button>}
    </section>
  );
}

export { CompanyWatchRail, watchRailLists };
