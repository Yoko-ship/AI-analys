import React from "react";
import { dataFetch as fetch } from "../../session/dataFetch.js";
import { chartAddress } from "../../lib/chartAddress.js";
import { readSavedView } from "../../lib/chartView.js";
import { localizedPath, locationLanguage } from "../../lib/languagePath.js";
import { prepareMarketRows } from "../../lib/marketData.js";
import { ChartMenu } from "../../shared/ChartMenu.jsx";
import { CompanyLogo } from "../../shared/CompanyLogo.jsx";
import { CompanyWatchRail } from "../../shared/CompanyWatchRail.jsx";
import { PriceChart } from "../../shared/PriceChart.jsx";
import { formatMarketChange, formatMarketNumber } from "../../shared/format.jsx";
import { useChartSettings } from "../../shared/useChartSettings.js";
import { useChartView } from "../../shared/useChartView.js";
import { useComparison } from "../../shared/useComparison.js";
import { useMediaQuery } from "../../shared/useMediaQuery.js";
import { useReturnedChart } from "../../shared/useReturnedChart.js";

const NOTHING = { history: null, adjustments: [], asOf: null };

/**
 * The chart on a page of its own, /chart/{TICKER}. Its address says what is on it, so
 * the view can be sent to somebody. The chart itself is the one of the company page.
 */
function AdvancedChart({ ticker, securitiesMap, marketRows, tradeStats, lang, favorites, onToggleFavorite, signedIn, apiFetch = fetch, onBack, onOpenCompany, onOpenChart, initial }) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const up = String(ticker || "").toUpperCase();
  const phone = useMediaQuery(ChartMenu.SHEET);
  const returned = useReturnedChart();
  // Back from the strategy test, the chart as it was left; else what the link names.
  const link = returned ? { ...initial, range: returned.range || "", interval: returned.interval, type: returned.type,
    from: returned.custom?.from || "", to: returned.custom?.to || "", indicators: returned.indicators, compare: returned.compare } : initial;
  const view = useChartView(up, link);
  const settings = useChartSettings({ signedIn, apiFetch, linked: link?.indicators });
  const [custom, setCustom] = React.useState(() => (link?.from && link?.to ? { from: link.from, to: link.to } : null));
  const rows = React.useMemo(() => prepareMarketRows(marketRows, tradeStats), [marketRows, tradeStats]);
  const compare = useComparison({ ticker: up, rows, securitiesMap, initial: link?.compare });

  const [{ history, adjustments, asOf }, setPrices] = React.useState(NOTHING);
  const [loading, setLoading] = React.useState(true);
  const [failed, setFailed] = React.useState(false);
  const [retry, setRetry] = React.useState(0);
  const [quality, setQuality] = React.useState(null);
  const [sec, setSec] = React.useState((securitiesMap || {})[up] || {});
  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    setFailed(false);
    fetch(`/api/price-history/${encodeURIComponent(up)}?months=360`).then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (d.ok) setPrices({ history: d.points || [], adjustments: d.adjustments || [], asOf: d.as_of || null });
        else setFailed(true);
      })
      .catch(() => { if (alive) setFailed(true); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [up, retry]);
  // Only whether the security trades often enough for a day to have a body.
  React.useEffect(() => {
    let alive = true;
    fetch(`/api/company/${encodeURIComponent(up)}/metrics?months=12`).then((r) => r.json())
      .then((d) => { if (alive) setQuality(d.ok ? d.quality : null); }).catch(() => { if (alive) setQuality(null); });
    return () => { alive = false; };
  }, [up]);
  React.useEffect(() => {
    let alive = true;
    fetch(`/api/securities/${encodeURIComponent(up)}/info?language=${lang}`).then((r) => r.json())
      .then((d) => { if (alive && d.ok) setSec({ ...(d.security || {}) }); }).catch(() => {});
    return () => { alive = false; };
  }, [up, lang]);

  const addressOf = React.useCallback((shown) => localizedPath(chartAddress(up, shown), locationLanguage()), [up]);
  const mirror = React.useCallback((shown) => { window.history.replaceState(window.history.state, "", addressOf(shown)); }, [addressOf]);

  const row = rows.find((one) => String(one.ticker || "").toUpperCase() === up) || null;
  const lastPrice = row?.lastPrice ?? sec.last_price ?? history?.at(-1)?.close ?? null;
  const openPeer = (one) => {
    if (!onOpenChart || one === up) return;
    // What the reader set up for that security before wins over the view here.
    const own = readSavedView(one);
    onOpenChart(one, { from: "", to: "", indicators: [], compare: [],
      ...(own ? { range: own.period || "auto", interval: own.interval, types: own.types } : { range: view.period || "auto", interval: view.interval, types: view.types }) });
  };
  const lists = (open) => (
    <CompanyWatchRail ticker={up} rows={rows} securitiesMap={securitiesMap} favorites={favorites} onToggleFavorite={onToggleFavorite}
      onOpen={(one) => open(() => openPeer(one))} signedIn={signedIn} search lang={lang} />
  );

  return (
    <div className="advanced-chart">
      <div className="ac-head">
        <button className="ac-back" type="button" onClick={onBack}>← {t("Назад", "Orqaga", "Back")}</button>
        <CompanyLogo logo={sec.company_logo_url || sec.logo_url || (securitiesMap || {})[up]?.logo_url} name={sec.company_name || sec.name || up} ticker={up} />
        <div className="ac-title">
          <h1>{sec.company_name || sec.name || up}</h1>
          <div className="ac-meta">
            <span className="ac-tk">{up}</span>
            {sec.isin && <span className="muted">{sec.isin}</span>}
            <span className="muted">{t("Расчётные цены закрытия · UZSE", "Hisob-kitob yopilish narxlari · UZSE", "Settled closing prices · UZSE")}</span>
          </div>
        </div>
        <div className="ac-quote">
          <span className="ac-price">{lastPrice != null ? formatMarketNumber(lastPrice, lang) : "—"}</span>
          {Number.isFinite(row?.changePercent) && (
            <span className={`ac-change ${row.changePercent >= 0 ? "pos" : "neg"}`}>{formatMarketChange(row.changeValue, row.changePercent, lang)}</span>
          )}
        </div>
        <button className="ac-open-company" type="button" onClick={() => onOpenCompany?.(up)}>{t("Страница компании →", "Kompaniya sahifasi →", "Company page →")}</button>
      </div>
      <PriceChart ticker={up} name={sec.company_name || sec.name || up} history={history} loading={loading} failed={failed} onRetry={() => setRetry((n) => n + 1)}
        view={view} settings={settings} compare={compare} custom={custom} onCustom={setCustom} adjustments={adjustments} asOf={asOf} quality={quality} lang={lang}
        surface="page" firstType="line" lists={lists} signedIn={signedIn} apiFetch={apiFetch} addressOf={addressOf} onShown={mirror} startAt={returned?.seen} />
      {phone && lists((go) => go())}
    </div>
  );
}

export { AdvancedChart };
