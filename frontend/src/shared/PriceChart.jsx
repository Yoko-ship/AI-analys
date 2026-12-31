import React from "react";
import LwCanvas from "../charts/LwCanvas.jsx";
import { DRAW_MS } from "../charts/motion.js";
import { toTime, uniqueByTime } from "../charts/lwCore.js";
import { uzbekDay } from "../lib/dayMonth.js";
import { placeEvents, placeSplits } from "../lib/chartEvents.js";
import { leastMinutes } from "../lib/chartIntervals.js";
import { priceSpread, timesText, usesLog } from "../lib/chartScale.js";
import { shownType } from "../lib/chartView.js";
import { compact } from "../lib/format.js";
import { barIndicators } from "../lib/indicators.js";
import { patternName } from "../lib/patterns.js";
import { periodReturns } from "../lib/periodReturns.js";
import { countedFrom, spanChange } from "../lib/periods.js";
import { openStrategy } from "../lib/strategyLink.js";
import { useProductObserver } from "../lib/useProductObservation.js";
import { barsFailed, compareDailyNote, hourlyNote, loadingBars, minuteNote, noBars } from "./intervalCopy.js";
import { DrawingStatus, DrawingText } from "./ChartDrawingTools.jsx";
import { ChartEventBadges, ChartSplitsNote, useChartEvents } from "./ChartEvents.jsx";
import { ChartMenu } from "./ChartMenu.jsx";
import { ALL_INDICATORS, COMPARISON_TYPES, ChartIcon, OHLC_TYPES, SYNTHETIC_TYPES, indicatorValue } from "./chartOptions.jsx";
import { ChartPeriods } from "./ChartPeriods.jsx";
import { CandleLine, ChartEdges } from "./ChartReadout.jsx";
import { chartSpec } from "./chartSpec.js";
import { ChartToolbar, FullButton, StrategyButton } from "./ChartToolbar.jsx";
import { formatChangePercent, formatMarketNumber } from "./format.jsx";
import { PatternList, applyPatternOverlay, patternKey, patternOverlay, usePatterns } from "./Patterns.jsx";
import { buildCompareAligned } from "./priceChartModel.jsx";
import { useChartDrawings } from "./useChartDrawings.js";
import { useFullscreen } from "./useFullscreen.js";
import { useLiquidityLevel } from "./useLiquidityLevel.js";
import { useMediaQuery } from "./useMediaQuery.js";
import { usePriceModel } from "./usePriceModel.js";
import { fmtRelVol, relativeVolume } from "./volume.js";
import "./priceChart.css";

const PANE = 92;
const LEAST_PANE = 44;
// How long the reader rests before a comparison starts from the first candle in view.
const REST_MS = 250;
const NO_PATTERNS = { chart: false, candle: false, cycle: false };
const BESIDE = "(min-width: 1180px)";

const number = (value) => (value != null ? Number(value) : null);

/** Daily candles of /api/price-history, oldest first. The turnover is money, not shares. */
export function dailyCandles(history) {
  return uniqueByTime((history || []).map((h) => (Array.isArray(h)
    ? { date: h[0], open: null, high: null, low: null, close: Number(h[1]) || 0, volume: 0, turnover: Number(h[2]) || 0, change: null }
    : { date: h.date || h.trade_date, open: number(h.open), high: number(h.high), low: number(h.low), close: Number(h.close ?? h.price ?? h.close_price ?? 0),
      volume: Number(h.volume ?? h.trading_volume ?? 0) || 0, turnover: Number(h.value ?? h.trading_value ?? 0) || 0,
      change: number(h.change), trades: number(h.trades) }))
    .filter((bar) => bar.close > 0 && bar.date).sort((a, b) => String(a.date).localeCompare(String(b.date))));
}

// On its side a phone shows the prices, the volume and the dates together, under the site's header.
const LANDSCAPE = 500, HEADER = 72;
// From here on the list of securities has room beside the chart.
const WIDE = 1180;
const preferredHeight = (phone) => (typeof window === "undefined" ? 420
  : phone && window.innerHeight <= LANDSCAPE && window.innerWidth > window.innerHeight ? Math.max(150, window.innerHeight - HEADER)
  : phone ? Math.max(300, Math.min(400, window.innerHeight * 0.52)) : Math.max(340, Math.min(660, window.innerHeight * 0.58)));

/**
 * The price chart of the site, on the company page (`surface` "company") and on a page
 * of its own ("page"): the buttons, the line of figures, the canvas, the periods, full
 * screen and what is said underneath (specification of 25.12.2026).
 *
 * `view` is useChartView's, `settings` useChartSettings', `compare` useComparison's.
 * `custom` = { from, to } typed by hand, with `onCustom`. `lists(open)` draws the lists
 * of securities; `open(go)` runs `go` and stays in full screen. `addressOf(shown)` is the
 * link to share. `strategyRef` receives the function that opens the strategy test,
 * for a button elsewhere on the page; `strategyBeside`: there is one beside a wide chart.
 * `startAt` = { from, to } of candles to open at, after a visit to the strategy test;
 * `keep` is what else of the page to bring back then. `onExpand` opens the page of its own.
 */
export function PriceChart({ ticker, name, history, loading, failed = false, onRetry, view, settings, compare, custom = null, onCustom = () => {}, adjustments, asOf: marketAsOf,
  quality, lang, surface = "company", lists = null, signedIn = false, apiFetch = null, addressOf, strategyRef = null, strategyBeside = false, startAt = null,
  firstType = "area", onShown = null, onExpand = null, keep = null }) {
  const t = (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
  const observeChart = useProductObserver({ kind: "chart_open", ticker, language: lang });
  const phone = useMediaQuery(ChartMenu.SHEET), beside = useMediaQuery(BESIDE);
  const shellRef = React.useRef(null);
  const [isFull, toggleFull, keepFull] = useFullscreen(shellRef);
  const [menu, setMenu] = React.useState(null);
  const [listsOpen, setListsOpen] = React.useState(() => ({ page: surface === "page" && window.innerWidth >= WIDE, full: false }));
  const [hover, setHover] = React.useState(null);
  const [prefs, setPrefs] = React.useState({ cursor: true, grid: true, fill: true, lastPrice: true, events: true });
  const [focus, setFocus] = React.useState(null);
  const [indicators, toggleIndicator] = settings;

  // ── The candles ─────────────────────────────────────────────────────────
  const daily = React.useMemo(() => dailyCandles(history), [history]);
  const asOf = countedFrom(marketAsOf, daily);
  const comparing = compare.selected.length > 0;
  const least = leastMinutes(useLiquidityLevel(ticker));
  const price = usePriceModel({ ticker, view, daily, asOf, lang, comparing, custom, least, wheel: surface === "page" || isFull ? "plain" : "hover" });
  const { interval, minutes, model, source, rangeWindow, intraday, visible, showHint } = price;
  const picked = shownType(view, interval, firstType);
  // A share that rarely trades is drawn as steps by the day; within the day every candle is made of trades.
  const steps = !minutes && quality?.candles_enabled === false;

  // A period is measured from the last close before it, as its return under the chart is.
  const before = (index) => source[Math.max(0, index - 1)]?.date;
  const beganAt = custom ? rangeWindow[0]?.date : before(model.from);
  const peerLines = compare.lines;
  const opened = React.useMemo(() => (minutes ? null : buildCompareAligned(source, peerLines, beganAt)), [minutes, source, beganAt, peerLines]);
  const cmpOn = Boolean(opened?.series.length);
  // Moved by the reader, a comparison starts from the first candle they see.
  const [from, setFrom] = React.useState(null);
  const seen = cmpOn && visible?.changed ? String(before(visible.from) || "") : null;
  React.useEffect(() => {
    const timer = window.setTimeout(() => setFrom(seen), seen ? REST_MS : 0);
    return () => window.clearTimeout(timer);
  }, [seen]);
  const cmp = React.useMemo(() => {
    if (!cmpOn) return null;
    const moved = from ? buildCompareAligned(source, peerLines, from) : null;
    return moved?.series.length === opened.series.length ? moved : opened;
  }, [cmpOn, opened, from, source, peerLines]);

  const type = cmpOn && !COMPARISON_TYPES.has(picked) ? "line" : picked;
  const synthetic = SYNTHETIC_TYPES.has(type);
  // A synthetic figure is made of the period's closes; everything else draws the whole archive and opens on the period.
  const points = synthetic ? price.tradedWindow : source;
  const values = React.useMemo(() => (synthetic ? {} : barIndicators(indicators, points)), [synthetic, indicators, points]);

  // ── The scale ───────────────────────────────────────────────────────────
  const spread = React.useMemo(() => priceSpread(rangeWindow), [rangeWindow]);
  const canLog = !cmpOn && !synthetic;
  const log = canLog && usesLog(view.scale, spread.ratio);
  const pickLog = (on) => view.pickScale(on ? "log" : "normal");
  const scaleNote = canLog && usesLog(null, spread.ratio);

  // ── Patterns and drawings ───────────────────────────────────────────────
  const [patternsOn, setPatternsOn] = React.useState(NO_PATTERNS);
  const [sensitivity, setSensitivity] = React.useState("medium");
  const [chosenPattern, setChosenPattern] = React.useState(null);
  React.useEffect(() => { setChosenPattern(null); }, [ticker, sensitivity]);
  const patternsWanted = patternsOn.chart || patternsOn.candle || patternsOn.cycle;
  const patternsAvailable = !synthetic && !cmpOn && interval === "D";
  const patternData = usePatterns(ticker, patternsWanted, sensitivity);
  const patterns = React.useMemo(() => (patternsAvailable && patternData?.signals
    ? patternData.signals.filter((one) => (one.family === "chart" ? patternsOn.chart : patternsOn.candle)) : []), [patternsAvailable, patternData, patternsOn]);
  // Names on the chart up to about a year of sessions in view; wider, only the marks.
  const patternNames = Boolean(visible) && visible.to - visible.from <= 300;

  const peersKey = compare.selected.join(",");
  const drawings = useChartDrawings({ ticker, adjustments, bars: points, base: cmp ? cmp.base0 : null, off: synthetic, lang, signedIn, apiFetch,
    view: `${view.opened}|${custom?.from}|${custom?.to}|${interval}|${picked}|${peersKey}` });
  const drawing = Boolean(drawings.state.tool);
  const openMenu = React.useCallback((id) => { setMenu(id); setHover(null); if (id) drawings.escapeTool(); }, [drawings.escapeTool]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── The canvas ──────────────────────────────────────────────────────────
  const paneCount = synthetic ? 0 : ["rsi", "macd", "stoch"].filter((key) => indicators.includes(key)).length;
  const [base, setBase] = React.useState(() => preferredHeight(phone));
  React.useEffect(() => {
    const onResize = () => setBase(preferredHeight(phone));
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [phone]);
  // In full screen the canvas has what the buttons and the periods leave.
  const stageRef = React.useRef(null);
  const [room, setRoom] = React.useState(null);
  React.useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!isFull || !stage) { setRoom(null); return undefined; }
    const measure = () => setRoom(Math.floor(stage.clientHeight));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [isFull]);
  const height = isFull && room ? room : Math.floor(base) + paneCount * PANE;
  const paneHeight = isFull ? Math.max(LEAST_PANE, Math.min(PANE, Math.floor((height * 0.54) / Math.max(1, paneCount)))) : PANE;

  const splits = React.useMemo(() => (synthetic || minutes ? [] : placeSplits(adjustments, points)), [adjustments, points, synthetic, minutes]);
  const events = useChartEvents(ticker);
  const badges = React.useMemo(() => (synthetic || minutes || !prefs.events ? []
    : [...splits, ...placeEvents(events, points)].map(({ event, index }) => ({ event, time: toTime(points[index].date) }))),
  [events, prefs.events, points, splits, synthetic, minutes]);

  const level = (custom ? rangeWindow[0] : source[Math.max(0, model.from - 1)])?.close;
  const spec = React.useMemo(() => {
    const made = chartSpec({ type, points, cmp, values, indicators, level, steps, within: Boolean(minutes), prefs, paneHeight, lang });
    if (made && patterns.length) {
      applyPatternOverlay(made.series, patternOverlay(patterns, points.map((bar) => toTime(bar.date)), lang, patternNames,
        patterns.find((one) => patternKey(one) === chosenPattern) || null));
    }
    return made;
  }, [type, points, cmp, values, indicators, level, steps, minutes, prefs, paneHeight, lang, patterns, patternNames, chosenPattern]);
  const initialView = React.useMemo(() => (synthetic || !points.length ? null
    : { from: cmpOn ? Math.max(model.from, opened.baseIdx) : model.from, to: model.to }), [synthetic, points, cmpOn, opened, model]);
  const viewKey = `${price.viewKey}|${synthetic ? type : "t"}|${cmpOn ? opened.baseIdx : "-"}`;

  // What is drawn anew from left to right, and how long it takes (charts/motion.js).
  const look = `${type}|${cmpOn ? opened.series.map((peer) => peer.ticker).join(",") : ""}`;
  const [reveal, setReveal] = React.useState(() => ({ ticker, interval, look, key: `${ticker}|${interval}|${look}`, ms: DRAW_MS.opening }));
  if (reveal.ticker !== ticker || reveal.interval !== interval || reveal.look !== look) {
    setReveal({ ticker, interval, look, key: `${ticker}|${interval}|${look}`,
      ms: reveal.ticker !== ticker ? DRAW_MS.opening : reveal.interval !== interval ? DRAW_MS.interval : DRAW_MS.look });
  }

  // Back from the strategy test: the candles that were in view.
  const returned = React.useRef(startAt);
  React.useEffect(() => {
    if (!returned.current || !visible || loading) return undefined;
    const timer = window.setTimeout(() => {
      setFocus({ from: toTime(returned.current.from), to: toTime(returned.current.to) });
      returned.current = null;
    }, 80);
    return () => window.clearTimeout(timer);
  }, [visible, loading]);

  // ── What the page around needs ──────────────────────────────────────────
  const shown = { range: custom ? null : view.period, ...(custom || null), type: picked, interval: price.picked, indicators, compare: compare.selected };
  const shownKey = JSON.stringify(shown);
  React.useEffect(() => { onShown?.(JSON.parse(shownKey)); }, [shownKey, onShown]);
  const seenBars = visible?.changed ? { from: String(points[visible.from]?.date), to: String(points[visible.to]?.date) } : null;
  const goTest = () => openStrategy({ ticker, interval: price.picked, period: view.period || view.lastPeriod }, { ...shown, custom, seen: seenBars, ...keep });
  React.useEffect(() => { if (strategyRef) strategyRef.current = goTest; });

  const returns = React.useMemo(() => periodReturns(daily, asOf), [daily, asOf]);
  const pickPeriod = (key) => { if (custom) onCustom(null); price.pressPeriod(key); };
  const openFrom = (go) => { keepFull(); go(); };

  const li = lang === "uz" ? 1 : lang === "en" ? 2 : 0;
  const locale = lang === "en" ? "en-US" : "ru-RU";
  const dateText = (value) => (lang === "uz" ? uzbekDay(String(value), { day: true, month: "short", year: true }) : new Date(`${String(value).slice(0, 10)}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC", year: "2-digit", month: "short", day: "numeric" }));
  const at = prefs.cursor && !drawing && hover && points[hover.index] ? hover.index : null;
  const reading = at ?? points.length - 1;

  // ── States without a chart ──────────────────────────────────────────────
  const retry = (run) => <button className="primary-btn" type="button" onClick={run}>{t("Повторить", "Qayta urinish", "Retry")}</button>;
  const state = loading ? t("Загрузка…", "Yuklanmoqda…", "Loading…")
    : failed ? <><p>{t("Не удалось загрузить историю цен.", "Narxlar tarixini yuklab bo‘lmadi.", "Failed to load the price history.")}</p>{onRetry && retry(onRetry)}</>
      : price.blank ? loadingBars(lang)
        : minutes && !price.waiting && !source.length ? (intraday.failed ? <><p>{barsFailed(lang)}</p>{retry(intraday.retry)}</> : noBars(interval, lang, price.market))
          : !minutes && model.empty && daily.length > 1 ? (custom ? t("За выбранные даты сделок не было", "Tanlangan sanalarda bitim bo‘lmagan", "No trades on the dates picked")
            : t("В источниках нет цен за выбранный период", "Manbalarda tanlangan davr uchun narxlar yo‘q", "No prices are available from the sources for the selected period"))
            : !spec ? t("История цен недоступна", "Narxlar tarixi mavjud emas", "Price history unavailable") : null;

  const chips = [
    ...(cmp ? [{ key: "own", color: spec?.color, text: ticker, value: formatChangePercent(cmp.basePct[reading], lang, 1) }] : []),
    ...(cmp?.series || []).map((peer) => ({ key: peer.ticker, color: peer.color, text: peer.ticker, off: () => compare.toggle(peer.ticker),
      value: peer.pct[reading] == null ? "—" : `${formatChangePercent(peer.pct[reading], lang, 1)} · ${formatMarketNumber(peer.closes[reading], lang)}` })),
    ...(synthetic ? [] : ALL_INDICATORS.filter((one) => one.key !== "volume" && indicators.includes(one.key))).map((one) => {
      const value = indicatorValue(one.key, values, reading);
      return { key: one.key, color: one.color, text: one.label[li], off: () => toggleIndicator(one.key), value: value == null ? "—" : formatMarketNumber(value, lang) };
    }),
    ...(patternsWanted ? [{ key: "patterns", color: "var(--accent)", text: t("Паттерны", "Patternlar", "Patterns"), off: () => { setPatternsOn(NO_PATTERNS); setChosenPattern(null); } }] : []),
  ];
  const signals = at == null ? [] : patterns.filter((one) => one.signal_date === String(points[at].date).slice(0, 10));
  const brick = synthetic && at != null && spec ? spec.series[0].data[at] : null;
  const relative = interval === "D" && !synthetic && points[reading] ? relativeVolume(daily, points[reading].date, points[reading].turnover) : null;

  const strategy = <StrategyButton onClick={goTest} lang={lang} />;
  const canList = Boolean(lists) && !phone && (isFull || surface === "page");
  const where = isFull ? "full" : "page", showsList = canList && listsOpen[where];
  const lastBar = daily.at(-1), lastDay = String(lastBar?.date || "").slice(0, 10), marketDay = String(asOf || "").slice(0, 10);
  const inView = visible && !synthetic && !state ? points.slice(visible.from, visible.to + 1) : [];
  const moved = inView.length && !cmpOn ? spanChange(daily, inView[0].date, inView.at(-1).date, { fromFirst: !custom && view.lastPeriod === "max" })?.pct ?? null : null;
  const turnover = inView.reduce((sum, bar) => sum + (bar.turnover > 0 ? bar.turnover : 0), 0);

  return (
    <section className={`price-chart is-${surface} ${isFull ? "is-full" : ""} ${phone ? "is-phone" : ""}`} ref={shellRef} data-testid="price-chart"
      aria-label={t(`График цены ${ticker}`, `${ticker} narx grafigi`, `${ticker} price chart`)}>
      <ChartToolbar menu={menu} setMenu={openMenu} phone={phone} home={isFull ? shellRef.current : null} lang={lang} price={price} least={least} type={picked} synthetic={synthetic}
        indicators={indicators} onIndicator={toggleIndicator} drawings={drawings} compare={compare} comparing={comparing} custom={custom} onCustom={onCustom}
        patterns={{ on: patternsOn, setOn: setPatternsOn, sensitivity, setSensitivity, available: patternsAvailable, wanted: patternsWanted,
          // A comparison has to go first; anything else gives way to the days patterns are read off.
          onDaily: comparing ? null : () => view.openDaily(synthetic || custom ? null : price.place()) }}
        log={log} onLog={pickLog} prefs={prefs} onPref={(key) => setPrefs((now) => ({ ...now, [key]: !now[key] }))}
        share={() => ({ url: `${window.location.origin}${addressOf(shown)}`, title: `${ticker} | UZStock`, text: t(`График ${ticker}`, `${ticker} grafigi`, `${ticker} chart`) })}
        onType={(key) => view.pickType(key, interval)} isFull={isFull} onFull={toggleFull} onHint={showHint} onExpand={onExpand} onTest={goTest}
        onStrategy={phone || (strategyBeside && beside && !isFull) ? null : goTest} />

      {scaleNote && !state && (
        <div className="pc-scale" role="status" data-testid="chart-scale-note">
          <span>{log ? t(`${spread.rose ? "Рост" : "Падение"} в ${timesText(spread.ratio, "ru")}: включена логарифмическая шкала`,
            `Narx ${timesText(spread.ratio, "uz")} ${spread.rose ? "o‘sgan" : "tushgan"}: logarifmik shkala yoqildi`,
            `The price ${spread.rose ? "rose" : "fell"} ${timesText(spread.ratio, "en")}: the logarithmic scale is on`)
            : t("На обычной шкале начало почти не видно", "Oddiy shkalada boshlanishi deyarli ko‘rinmaydi", "On a normal scale the start is hardly visible")}</span>
          <button type="button" onClick={() => pickLog(!log)}>{log ? t("Обычная", "Oddiy", "Normal") : t("Логарифмическая", "Logarifmik", "Logarithmic")}</button>
        </div>
      )}

      <div className="pc-readout">
        {isFull && <b className="pc-name" title={name}>{ticker}</b>}
        {!state && (synthetic
          ? <p className="candle-line" data-testid="candle-line">{brick && <><span>{dateText(spec.labels?.get(brick.time) || "")}</span>
              <span className="candle-line-close">{formatMarketNumber(brick.close ?? brick.value, lang)}</span></>}</p>
          : <CandleLine interval={interval} bars={points} lang={lang} note={price.note} index={at} ohlc={OHLC_TYPES.has(type)}
              extra={[relative != null && !phone && { key: "relative", text: `${fmtRelVol(relative, lang)} ${t("к среднему", "o‘rtachaga", "of average")}` },
                ...signals.map((one) => ({ key: one.type, text: `${one.direction === "bullish" ? "↑" : "↓"} ${patternName(one.type, lang)}`, tone: one.direction === "bullish" ? "up" : "down" }))]} />)}
        {phone && <FullButton isFull={isFull} onFull={toggleFull} lang={lang} bare />}
      </div>
      {chips.length > 0 && !state && (
        <div className="pc-legend" data-testid="chart-legend">
          {chips.map((chip) => (chip.off
            ? <button key={chip.key} type="button" data-chip={chip.key} onClick={chip.off} title={t("Убрать с графика", "Grafikdan olib tashlash", "Remove from the chart")}>
                <i style={{ background: chip.color }} />{chip.text}{chip.value && <b>{chip.value}</b>}<span aria-hidden="true">✕</span></button>
            : <span key={chip.key} data-chip={chip.key}><i style={{ background: chip.color }} />{chip.text}<b>{chip.value}</b></span>))}
        </div>
      )}

      <div className="pc-body">
        {showsList && <div className="pc-lists" data-testid="chart-lists">{lists(openFrom)}</div>}
        {canList && (
          <button type="button" className="pc-lists-toggle" data-testid="chart-lists-toggle" aria-expanded={showsList} onClick={() => setListsOpen((now) => ({ ...now, [where]: !now[where] }))}
            aria-label={showsList ? t("Скрыть список бумаг", "Ro‘yxatni yashirish", "Hide the list of securities") : t("Показать список бумаг", "Ro‘yxatni ko‘rsatish", "Show the list of securities")}>
            {showsList ? "‹" : <ChartIcon kind="lists" size={16} />}</button>
        )}
        <div className="pc-stage" ref={stageRef} style={isFull ? undefined : { minHeight: height }}>
          {state ? <div className="pc-state muted" style={isFull ? undefined : { height }}>{state}</div> : (
            <div className="pc-plot" ref={drawings.rootRef}>
              <LwCanvas spec={spec} height={height} lang={lang} grid={prefs.grid} crosshair={prefs.cursor} onReady={observeChart} pan={!drawing} followNewBars
                viewKey={viewKey} initialView={initialView} focus={focus} explore={price.explore} axis={synthetic ? null : price.axis} log={log} reveal={reveal}
                overlay={badges.length ? (layout) => <ChartEventBadges ticker={ticker} layout={layout} items={badges} lang={lang} logo={!paneCount} /> : null}
                onHover={setHover} onRange={price.onRange} drawing={drawings.canvas} {...drawings.attributes}
                className={`${surface === "page" ? "ac-canvas" : "company-price-chart"} ${drawing ? "is-drawing" : ""}`}
                data-chart-type={type} data-chart-interval={interval} data-last-price-date={lastDay} data-scale={cmpOn ? "percent" : log ? "log" : "normal"}
                data-series={spec.series.map((one) => one.key).join(",")} data-panes={1 + spec.panes.length} data-grid={prefs.grid ? "on" : "off"}
                data-visible-bars={visible ? visible.to - visible.from + 1 : spec.series[0].data.length} data-patterns={patterns.length}
                data-at-end={visible ? String(visible.atEnd) : undefined}
                aria-label={t("График истории цены. Колесо над графиком меняет масштаб, перетаскивание и стрелки показывают историю.",
                  "Narx tarixi grafigi. G‘ildirak masshtabni o‘zgartiradi, sudrash va strelkalar tarixni ko‘rsatadi.",
                  "Price history chart. The wheel over the chart zooms; drag or use the arrow keys to browse history.")} />
              <ChartEdges {...price.edges} start={synthetic ? null : price.edges.start} away={!synthetic && price.edges.away} hint={null} />
              {!phone && <DrawingStatus drawings={drawings} lang={lang} />}
              <DrawingText drawings={drawings} lang={lang} />
            </div>
          )}
          {price.hint && <span className="chart-edge-hint" data-testid="chart-hint" role="status">{price.hint}</span>}
        </div>
      </div>

      {!failed && (
        <div className="pc-foot">
          <ChartPeriods returns={returns} active={price.active} onPick={pickPeriod} hintFor={price.periodHint} ticker={ticker} lang={lang} />
        </div>
      )}
      {/* On the chart of a phone it would cover the very drawing it speaks of. */}
      {phone && !failed && <DrawingStatus drawings={drawings} lang={lang} />}
      {phone && !isFull && strategy}

      {!isFull && (
        <div className="pc-notes">
          {inView.length > 0 && (
            <p className="pc-range" data-testid="chart-visible-range" data-from={inView[0].date} data-to={inView.at(-1).date}>
              <span>{dateText(inView[0].date)} — {dateText(inView.at(-1).date)}{moved != null && <> · <b className={moved > 0 ? "pos" : moved < 0 ? "neg" : ""}>{formatChangePercent(moved, lang)}</b></>}{turnover > 0 && ` · ${t("оборот", "aylanma", "turnover")} ${compact(turnover, lang)} ${t("сум", "so‘m", "UZS")}`}</span>
              {visible.changed && <button type="button" onClick={view.reopen}>{t("Сбросить", "Tiklash", "Reset")}</button>}
            </p>
          )}
          {lastBar && (
            <p data-testid="company-price-freshness" role="status">
              {t("Последняя цена в истории", "Tarixdagi oxirgi narx", "Last recorded price")}: <time dateTime={lastDay}>{dateText(lastDay)}</time>
              {" · "}<strong>{formatMarketNumber(lastBar.close, lang)} {t("сум", "so‘m", "UZS")}</strong>
              {/^\d{4}-\d{2}-\d{2}$/.test(marketDay) && lastDay < marketDay && <span className="pc-gap">{" "}{t("Более свежих цен в источниках нет", "Manbalarda yangiroq narxlar yo‘q", "No newer prices are available from the sources")}.
                {" "}{t("Рыночная сессия", "Bozor sessiyasi", "Market session")}: <time dateTime={marketDay}>{dateText(marketDay)}</time></span>}
            </p>
          )}
          {comparing && <p data-testid="chart-compare-daily">{compareDailyNote(lang)}</p>}
          {minutes === 60 && !state && <p data-testid="chart-hourly-note">{hourlyNote(source, lang)}</p>}
          {minutes && minutes < 60 && !state && <p data-testid="chart-minute-note">{minuteNote(price.since, lang, source, price.market)}</p>}
          {steps && !state && <p data-testid="chart-steps-note">{t("Цена показана ступенями — между сделками она не менялась", "Narx pog‘onalar bilan ko‘rsatilgan — bitimlar orasida u o‘zgarmagan",
            "The price is drawn as steps — between trades it did not move")}{/* the server gives its reason in Russian only */}{lang === "ru" && quality?.reason ? ` — ${quality.reason}` : ""}.</p>}
          {(synthetic || type === "heikin_ashi") && !state && <p>{t("Расчётный вид по ценам закрытия выбранного периода; значения фигур синтетические и не являются ценами сделок.",
            "Tanlangan davr yopilish narxlari asosidagi hisobiy ko‘rinish; shakl qiymatlari sintetik va bitim narxlari emas.",
            "Calculated from the period's closes; figure values are synthetic and are not traded prices.")}</p>}
          {cmp?.start && <p>{t(`Сравнение считается с ${dateText(cmp.start)} — раньше сохранённых котировок нет.`, `Taqqoslash ${dateText(cmp.start)} dan hisoblanadi — undan oldingi saqlangan kotirovkalar yo‘q.`,
            `The comparison starts on ${dateText(cmp.start)} — there are no stored quotes before it.`)}</p>}
          {opened?.dropped.length > 0 && !compare.loading && <p>{t("Нет сохранённых котировок за этот период: ", "Bu davr uchun saqlangan kotirovkalar yo‘q: ", "No stored quotes for this period: ")}
            {opened.dropped.map((peer) => peer.ticker).join(", ")}</p>}
          {prefs.events && !state && <ChartSplitsNote splits={splits} lang={lang} />}
          {patternsWanted && (patternsAvailable || patternsOn.cycle ? (
            <PatternList data={patternData} signals={patterns} lang={lang} visibleFrom={inView[0]?.date} visibleTo={inView.at(-1)?.date}
              families={{ chart: patternsAvailable && patternsOn.chart, candle: patternsAvailable && patternsOn.candle, cycle: patternsOn.cycle }} selectedKey={chosenPattern}
              onPick={(one) => {
                setChosenPattern(patternKey(one));
                setFocus({ from: toTime(one.start_date) - 10 * 86400, to: toTime(one.exit_date || one.signal_date) + 10 * 86400 });
              }} />
          ) : (
            <p className="pattern-note" data-testid="pattern-list">{t("Паттерны строятся по дневным свечам в сумах — без сравнения, других интервалов и синтетических видов.",
              "Patternlar kunlik shamlarda quriladi — taqqoslash, boshqa intervallar va sintetik turlarsiz.",
              "Patterns are read off daily bars in сум — not while comparing, on other intervals or synthetic types.")}</p>
          ))}
        </div>
      )}
    </section>
  );
}
