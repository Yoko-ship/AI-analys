import React from "react";
import { normalizeLanguage } from "../../shared/i18n.jsx";
import { BacktestProvider } from "./Context.jsx";
import { ChartCard } from "./chart/ChartCard.jsx";
import { Liquidity } from "./chart/Liquidity.jsx";
import { useFittedRange } from "./chart/PeriodRow.jsx";
import { TopBar } from "./chart/TopBar.jsx";
import { percent, priceText } from "./model/format.js";
import { withShortName } from "./model/names.js";
import { COPY, tradesNothing } from "./model/strategy.js";
import { firstSecurity } from "./model/run.js";
import { strategyName } from "./model/state.js";
import { strategyTitle } from "./model/title.js";
import { openChart } from "./data/leave.js";
import { usePageState } from "./data/usePageState.js";
import { useSecurities, useSettings } from "./data/useMarket.js";
import { useStrategies } from "./data/useStrategies.js";
import { Security } from "./panel/Security.jsx";
import { Current, SecurityRow } from "./panel/SecurityRow.jsx";
import { Report } from "./report/Report.jsx";
import { tone } from "./report/tone.js";
import { TourProvider } from "./tour/Tour.jsx";
import { useBacktestTour } from "./tour/useBacktestTour.js";
import { Segmented } from "./ui/Choice.jsx";
import { Divider } from "./ui/Divider.jsx";
import { Icon } from "./ui/Icon.jsx";
import { LayersProvider, useLayers } from "./ui/Layers.jsx";
import { ToastProvider, useToast } from "./ui/Toast.jsx";
import { REPORT_HEIGHT, resultOf, useCalculation, useObstacle, usePlaces } from "./useBacktestModel.js";
import { useTrades } from "./useTrades.js";
import "./backtest.css";

const Simulation = React.lazy(() => import("./sim/index.jsx").then((module) => ({ default: module.Simulation })));

function Backtest({ state, act, byLink, settings, securities, userId, apiFetch, onSignIn, lang, copy, nav }) {
  const toast = useToast();
  const places = usePlaces({ act });
  const { phone, show, hide } = useLayers();
  const { setSaving, setSection, setDrawing, setTab, showSection, remember } = places;
  const strategies = useStrategies(userId, apiFetch);
  const calculation = useCalculation({ state, settings: settings.data, lang });
  const { history, outcome, set } = calculation;
  const trading = useTrades({ result: outcome.result, phone, setTab, chartRef: places.chartRef });
  useFittedRange({ state, act, set, history, copy, toast });
  const obstacle = useObstacle({ state, act, copy, settings, securities, calculation, showSection });
  const items = securities.data?.items;
  const security = React.useMemo(() => {
    const listed = items?.find((item) => item.ticker === state.ticker);
    return listed || (history ? { ...withShortName({ ticker: history.ticker, name: history.name }), sector: history.sector, sector_label: history.sector_label, halted: history.halted, price: history.candles.at(-1)?.[4] } : null);
  }, [items, state.ticker, history]);
  React.useEffect(() => { if (history) remember(history.ticker); }, [history, remember]);
  useBacktestTour({ copy, section: places.section, setSection, setDrawing, tab: places.tab, setTab, setExpanded: places.setExpanded });

  const name = strategyName(state, strategies.list, lang);
  const figures = resultOf(outcome, state, copy, lang);
  const startSaving = () => { if (tradesNothing(state.strategy)) toast(copy.save.nothing); else { show("settings"); setSaving(true); } };
  const value = {
    state, act, copy, lang, toast, byLink, userId, apiFetch, onSignIn: () => { hide(); onSignIn(); }, settings: settings.data, securities, security, strategies, name, title: strategyTitle(state, strategies.list, lang), obstacle,
    ...calculation, ...places, ...trading, ...figures, startSaving, stopSaving: () => setSaving(false),
  };
  const drawn = set?.bars.length > 0, reported = drawn || !obstacle || obstacle.code === "loading";
  const last = set?.all.at(-1), before = set?.all.at(-2), { expanded, reportHeight, setReportHeight } = places;
  return (
    <BacktestProvider value={value}>
      <div className={`bt-terminal ${expanded && reported && !phone ? "is-expanded" : ""}`} data-testid="bt-terminal">
        <SecurityRow search={<Security />} nav={nav}>
          <Current ticker={state.ticker} security={security} note={security?.sector_label}>
            {last && <p className="bt-chart-price"><b>{priceText(last.close, lang)} {copy.sum}</b> {before && <span className={tone((last.close / before.close - 1) * 100)}>{percent((last.close / before.close - 1) * 100, lang, 2)}</span>}</p>}
            {history && settings.data && <Liquidity />}
          </Current>
        </SecurityRow>
        <TopBar /><ChartCard />
        {reported && !phone && !expanded && <Divider height={reportHeight} onChange={setReportHeight} min={REPORT_HEIGHT.min} max={REPORT_HEIGHT.max} label={copy.screen.divider} />}
        {reported && <Report />}
      </div>
    </BacktestProvider>
  );
}

function Screen({ lang, copy, apiFetch, userId, onSignIn, logos }) {
  const [state, act, byLink] = usePageState();
  const settings = useSettings(), listed = useSecurities(lang);
  const securities = React.useMemo(() => (listed.data ? { ...listed, data: { ...listed.data, items: listed.data.items.map((item) => ({ ...withShortName(item), logo: logos?.[item.ticker]?.logo_url })) } } : listed), [listed, logos]);
  const items = listed.data?.items;
  React.useEffect(() => {
    const first = !state.ticker && items && firstSecurity(items);
    if (first) act({ type: "firstTicker", ticker: first.ticker });
  }, [state.ticker, items, act]);
  const simulating = state.mode === "sim";
  const onAddress = React.useCallback(({ played, account = {} }) => {
    if (played !== undefined) act({ type: "played", ticker: played });
    for (const [key, value] of Object.entries(account)) act({ type: "account", key, value });
  }, [act]);
  const nav = <>
    {state.cameFrom === "chart" && <button type="button" className="bt-button" data-testid="bt-back" onClick={() => openChart(state.ticker)}><Icon name="arrow-left" size={16} />{copy.back}</button>}
    <div data-tour="mode"><Segmented value={state.mode} label={copy.mode.label} onChange={(mode) => act({ type: "mode", mode })}
      options={[{ key: "backtest", label: copy.mode.backtest, icon: "chart-no-axes-combined" }, { key: "sim", label: copy.mode.sim, icon: "circle-play" }]} /></div>
  </>;
  return (
    <main className="bt-page" data-testid="bt-page" data-uzt-skip="">
      <h1 className="bt-sr">{copy.title}</h1>
      {simulating ? (
        <React.Suspense fallback={<div className="bt-card bt-wait" role="status"><i aria-hidden="true" />{copy.mode.loading}</div>}>
          <Simulation address={state} onAddress={onAddress} settings={settings.data} onRetrySettings={settings.failed ? settings.retry : null} securities={securities.data?.items || null} lang={lang} nav={nav} />
        </React.Suspense>
      ) : <Backtest {...{ state, act, byLink, settings, securities, userId, apiFetch, onSignIn, lang, copy, nav }} />}
      <p className="bt-lead">{simulating ? copy.mode.simLead : copy.lead}</p>
      <p className="bt-disclaimer">{copy.disclaimer}</p>
    </main>
  );
}

export function BacktestView({ language, apiFetch, userId = null, onSignIn, logos }) {
  const lang = normalizeLanguage(language), copy = COPY[lang];
  return (
    <LayersProvider><ToastProvider><TourProvider copy={copy.tour}>
      <Screen lang={lang} copy={copy} apiFetch={apiFetch} userId={userId} onSignIn={onSignIn} logos={logos} />
    </TourProvider></ToastProvider></LayersProvider>
  );
}
