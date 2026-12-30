import React from "react";
import { CHART_INTERVALS, chartInterval } from "../lib/chartIntervals.js";
import { listingMatcher } from "../lib/listingSearch.js";
import { ChartIcon, CHART_TYPES, COMPARISON_TYPES, INDICATORS, MORE_AVERAGES, MORE_TYPES, PANE_INDICATORS } from "./chartOptions.jsx";
import { ChartMenu, MenuItem, MenuPart } from "./ChartMenu.jsx";
import { DrawingMenu } from "./ChartDrawingTools.jsx";
import { PatternMenuItems } from "./Patterns.jsx";
import { SharePanel } from "./Share.jsx";
import { CompanyLogo } from "./CompanyLogo.jsx";
import { formatChangePercent, formatMarketNumber } from "./format.jsx";
import { compareDailyNote, customDailyNote, quietIntervalsNote } from "./intervalCopy.js";
import { QC_MAX } from "./priceChartModel.jsx";

const upper = (row) => String(row.ticker || "").toUpperCase();

/** Search by ticker and name; until something is typed, the nearest issuers. */
function CompareMenu({ compare, lang, t, onFull }) {
  const [query, setQuery] = React.useState("");
  const { rows, peers, selected, securitiesMap } = compare;
  const needle = query.trim();
  const found = React.useMemo(() => {
    const priced = (rows || []).filter((row) => row.lastPrice > 0 && upper(row) !== compare.ticker);
    if (!needle) return peers;
    const matches = listingMatcher(needle, (rows || []).map((row) => ({ ticker: row.ticker, isin: row.isin, names: [row.name] })));
    return priced.filter((row) => matches(row.ticker)).slice(0, 40);
  }, [needle, rows, peers, compare.ticker]);
  const chosen = selected.map((ticker) => (rows || []).find((row) => upper(row) === ticker) || { ticker, name: ticker });
  const list = [...chosen, ...found.filter((row) => !selected.includes(upper(row)))];
  return (
    <>
      <input className="pc-search" type="search" data-menu-start data-testid="chart-compare-search" value={query} onChange={(event) => setQuery(event.target.value)}
        placeholder={t("Тикер или название", "Tiker yoki nom", "Ticker or name")} aria-label={t("Поиск бумаги", "Qog‘oz qidirish", "Search securities")} />
      <small className="pc-menu-note">{t(`До ${QC_MAX === 3 ? "трёх" : QC_MAX} бумаг, шкала в процентах`, `${QC_MAX} tagacha qog‘oz, shkala foizda`, `Up to ${QC_MAX} securities, on a percent scale`)}</small>
      {list.map((row) => {
        const ticker = upper(row), on = selected.includes(ticker);
        return (
          <button key={ticker} type="button" className={`pc-item pc-peer ${on ? "is-on" : ""}`} aria-pressed={on} data-peer={ticker}
            onClick={() => { if (!on && selected.length >= QC_MAX) onFull(); else compare.toggle(ticker); }}>
            {on ? <i className="pc-dot" style={{ background: compare.colorOf(ticker) }} aria-hidden="true" />
              : <CompanyLogo logo={(securitiesMap || {})[ticker]?.logo_url} name={row.name || ticker} ticker={ticker} />}
            <span><b>{ticker}</b><small>{row.name && row.name !== ticker ? row.name : ""}</small></span>
            <span className="pc-peer-figures">{row.lastPrice > 0 ? formatMarketNumber(row.lastPrice, lang) : ""}
              {Number.isFinite(row.changePercent) && <small className={row.changePercent > 0 ? "pos" : row.changePercent < 0 ? "neg" : ""}>{formatChangePercent(row.changePercent, lang)}</small>}</span>
            <i className="pc-tick" aria-hidden="true" />
          </button>
        );
      })}
      {!list.length && <p className="pc-menu-note">{needle ? t("Ничего не нашлось. Проверьте тикер.", "Hech narsa topilmadi. Tikerni tekshiring.", "Nothing found. Check the ticker.")
        : t("Загрузка списка…", "Ro‘yxat yuklanmoqda…", "Loading the list…")}</p>}
    </>
  );
}

/** Dates typed by hand: applied together once both are there. */
function DatesForm({ custom, onCustom, t }) {
  const [dates, setDates] = React.useState(custom || { from: "", to: "" });
  const change = (key) => (event) => {
    const next = { ...dates, [key]: event.target.value };
    setDates(next);
    if (next.from && next.to && next.from <= next.to) onCustom(next);
  };
  return (
    <div className="pc-dates">
      <label>{t("С", "Dan", "From")}<input type="date" value={dates.from} max={dates.to || undefined} onChange={change("from")} /></label>
      <label>{t("По", "Gacha", "To")}<input type="date" value={dates.to} min={dates.from || undefined} onChange={change("to")} /></label>
      {custom && <button type="button" className="pc-link" onClick={() => { setDates({ from: "", to: "" }); onCustom(null); }}>{t("Сбросить", "Tozalash", "Clear")}</button>}
    </div>
  );
}

/**
 * The buttons over a price chart (specification of 25.12.2026, §2): one row with
 * labels, five of them on a phone, where the look of the chart moves into «Ещё» and
 * full screen to the corner of the plot (PriceChart.jsx).
 */
export function ChartToolbar({ menu, setMenu, phone, home, lang, price, least, type, synthetic, indicators, onIndicator, drawings, compare, comparing,
  custom, onCustom, patterns, log, onLog, prefs, onPref, share, onType, isFull, onFull, onStrategy, onTest, onHint, onExpand }) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const li = lang === "uz" ? 1 : lang === "en" ? 2 : 0;
  const shared = { open: menu, onOpen: setMenu, sheet: phone, home, closeLabel: t("Закрыть", "Yopish", "Close") };
  const interval = chartInterval(price.picked);
  const types = (list) => list.map((one) => (
    <MenuItem key={one.key} on={type === one.key} data-type={one.key} disabled={comparing && !COMPARISON_TYPES.has(one.key)}
      onClick={() => { onType(one.key); setMenu(null); }}>{one.label[li]}</MenuItem>
  ));
  const switches = (list) => list.map((one) => (
    <MenuItem key={one.key} on={indicators.includes(one.key)} color={one.color} data-indicator={one.key} disabled={synthetic}
      onClick={() => onIndicator(one.key)}>{one.label[li]}</MenuItem>
  ));
  const daily = comparing ? compareDailyNote(lang) : custom ? customDailyNote(lang) : null;
  const drawnOn = drawings.state.items.length;
  const intervals = CHART_INTERVALS.filter((one) => !(one.minutes && one.minutes < least));
  return (
    <div className="pc-toolbar" role="toolbar" aria-label={t("Инструменты графика", "Grafik asboblari", "Chart tools")} data-testid="chart-toolbar">
      <ChartMenu id="interval" icon="candle" label={interval.label[li]} title={t("Интервал", "Interval", "Interval")} {...shared}>
        {!phone && <span className="pc-menu-head">{t("Интервал", "Interval", "Interval")}</span>}
        <div className="pc-grid">
          {intervals.map((one) => (
            <MenuItem key={one.key} on={price.picked === one.key} data-interval={one.key} disabled={Boolean(daily && one.minutes)} title={daily && one.minutes ? daily : undefined}
              onClick={() => { price.pressInterval(one.key, synthetic || custom ? null : price.place()); setMenu(null); }}>{one.name[li]}</MenuItem>
          ))}
        </div>
        {daily && <p className="pc-menu-note">{daily}</p>}
        {least > 0 && <p className="pc-menu-note">{quietIntervalsNote(lang)}</p>}
      </ChartMenu>
      {!phone && <ChartMenu id="type" icon={type} label={t("Вид графика", "Grafik turi", "Chart type")} {...shared}>{types(CHART_TYPES)}</ChartMenu>}
      <ChartMenu id="indicators" icon="indicators" label={t("Индикаторы", "Indikatorlar", "Indicators")} value={indicators.length || null} {...shared}>
        <span className="pc-menu-head">{t("На графике", "Grafikda", "On the chart")}</span>{switches(INDICATORS)}
        <span className="pc-menu-head">{t("Под графиком", "Grafik ostida", "Under the chart")}</span>{switches(PANE_INDICATORS)}
        {comparing && <p className="pc-menu-note">{t("При сравнении объём не показан", "Taqqoslashda hajm ko‘rsatilmaydi", "The volume is not shown while comparing")}</p>}
      </ChartMenu>
      <ChartMenu id="draw" icon="draw" label={t("Рисовать", "Chizish", "Draw")} value={drawnOn || null} disabled={synthetic} {...shared}>
        <DrawingMenu drawings={drawings} lang={lang} onDone={() => { setMenu(null); drawings.focusChart(); }} onHint={onHint} />
      </ChartMenu>
      <ChartMenu id="compare" icon="compare" label={t("Сравнить", "Taqqoslash", "Compare")} value={compare.selected.length || null} wide {...shared}>
        <CompareMenu compare={compare} lang={lang} t={t} onFull={() => onHint(t("Можно сравнить до трёх бумаг", "Uchtagacha qog‘ozni taqqoslash mumkin", "Up to three securities can be compared"))} />
      </ChartMenu>
      <ChartMenu id="more" icon="more" label={t("Ещё", "Yana", "More")} {...shared}>
        {phone && <><span className="pc-menu-head">{t("Вид графика", "Grafik turi", "Chart type")}</span><div className="pc-grid">{types(CHART_TYPES)}</div></>}
        <MenuItem on={log} data-testid="chart-log" disabled={synthetic} onClick={() => (comparing
          ? onHint(t("При сравнении шкала показывает проценты", "Taqqoslashda shkala foizni ko‘rsatadi", "While comparing the scale shows percent")) : onLog(!log))}>
          {t("Логарифмическая шкала", "Logarifmik shkala", "Logarithmic scale")}</MenuItem>
        <MenuItem on={prefs.events} data-testid="chart-events-toggle" onClick={() => onPref("events")}>
          {t("Отчёты, дивиденды и сплиты", "Hisobotlar, dividendlar va splitlar", "Reports, dividends and splits")}</MenuItem>
        <MenuPart title={t("Паттерны", "Patternlar", "Patterns")} data-testid="chart-patterns" start={patterns.wanted}>
          <PatternMenuItems patternsOn={patterns.on} setPatternsOn={patterns.setOn} sensitivity={patterns.sensitivity}
            setSensitivity={patterns.setSensitivity} available={patterns.available} onDaily={patterns.onDaily} lang={lang} />
        </MenuPart>
        <MenuPart title={t("Поделиться", "Ulashish", "Share")} data-testid="chart-share"><SharePanel {...share()} lang={lang} /></MenuPart>
        <span className="pc-menu-line" aria-hidden="true" />
        <MenuPart title={t("Свои даты", "O‘z sanalari", "Custom dates")} data-testid="chart-dates" start={Boolean(custom)}><DatesForm custom={custom} onCustom={onCustom} t={t} /></MenuPart>
        <MenuPart title={t("Другие виды графика", "Boshqa grafik turlari", "Other chart types")} data-testid="chart-more-types">{types(MORE_TYPES)}</MenuPart>
        <MenuPart title={t("Другие средние", "Boshqa o‘rtachalar", "Other averages")} data-testid="chart-more-averages">{switches(MORE_AVERAGES)}</MenuPart>
        <MenuPart title={t("Оформление", "Ko‘rinish", "Appearance")} data-testid="chart-appearance">
          {[["cursor", t("Перекрестие", "Kursor chiziqlari", "Crosshair")], ["grid", t("Сетка", "To‘r", "Grid")], ["fill", t("Заливка", "To‘ldirish", "Area fill")],
            ["lastPrice", t("Последняя цена", "So‘nggi narx", "Last price")]].map(([key, name]) => (
            <MenuItem key={key} on={prefs[key]} data-pref={key} onClick={() => onPref(key)}>{name}</MenuItem>
          ))}
        </MenuPart>
        {phone && isFull && <MenuItem data-testid="chart-strategy-item" onClick={onTest}>{t("Проверить стратегию", "Strategiyani tekshirish", "Test a strategy")}</MenuItem>}
        {onExpand && <MenuItem data-testid="chart-expand" onClick={onExpand}>{t("Открыть график отдельной страницей", "Grafikni alohida sahifada ochish", "Open the chart on its own page")}</MenuItem>}
      </ChartMenu>
      {!phone && <FullButton isFull={isFull} onFull={onFull} lang={lang} />}
      {onStrategy && <StrategyButton onClick={onStrategy} lang={lang} />}
    </div>
  );
}

export function FullButton({ isFull, onFull, lang, bare = false }) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const name = isFull ? t("Обычный вид", "Oddiy ko‘rinish", "Normal view") : t("Во весь экран", "To‘liq ekran", "Full screen");
  return (
    <button type="button" className={bare ? "pc-corner" : "pc-btn"} data-testid="chart-full" aria-pressed={isFull} aria-label={name} title={name} onClick={onFull}>
      <ChartIcon kind={isFull ? "restore" : "full"} />{!bare && <span>{name}</span>}
    </button>
  );
}

export function StrategyButton({ onClick, lang, className = "" }) {
  return (
    <button type="button" className={`pc-strategy ${className}`} data-testid="chart-strategy" onClick={onClick}>
      <ChartIcon kind="strategy" /><span>{lang === "uz" ? "Strategiyani tekshirish" : lang === "en" ? "Test a strategy" : "Проверить стратегию"}</span>
    </button>
  );
}
