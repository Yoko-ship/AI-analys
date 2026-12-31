import React from "react";
import { normalizeLanguage } from "../../shared/i18n.jsx";
import { BacktestProvider } from "./Context.jsx";
import { ChartCard } from "./chart/ChartCard.jsx";
import { withShortName } from "./model/names.js";
import { COPY, tradesNothing } from "./model/strategy.js";
import { firstSecurity } from "./model/run.js";
import { strategyName } from "./model/state.js";
import { openChart } from "./data/leave.js";
import { usePageState } from "./data/usePageState.js";
import { useSecurities, useSettings } from "./data/useMarket.js";
import { useStrategies } from "./data/useStrategies.js";
import { Panel } from "./panel/Panel.jsx";
import { Report } from "./report/Report.jsx";
import { TourProvider } from "./tour/Tour.jsx";
import { useBacktestTour } from "./tour/useBacktestTour.js";
import { Segmented } from "./ui/Choice.jsx";
import { Icon } from "./ui/Icon.jsx";
import { LayersProvider, useLayers } from "./ui/Layers.jsx";
import { ToastProvider, useToast } from "./ui/Toast.jsx";
import { resultOf, useCalculation, useObstacle, usePlaces } from "./useBacktestModel.js";
import "./backtest.css";

const Simulation = React.lazy(() => import("./sim/index.jsx").then((module) => ({ default: module.Simulation })));

/** The phone's line at the bottom: what is being tested, what came of it, and the way to the settings. */
function PhoneBar({ name, ticker, resultText, resultTone, copy }) {
  const { phone, show } = useLayers();
  if (!phone) return null;
  return (
    <div className="bt-phone-bar" data-testid="bt-phone-bar">
      <p><b>{name}</b><span>{ticker} · <em className={resultTone}>{resultText}</em></span></p>
      <button type="button" className="bt-button is-main" data-testid="bt-configure" onClick={() => show("settings")}><Icon name="settings-2" size={17} />{copy.configure}</button>
    </div>
  );
}

function Backtest({ state, act, byLink, settings, securities, userId, apiFetch, onSignIn, lang, copy }) {
  const toast = useToast();
  const places = usePlaces({ act });
  const { hide } = useLayers();
  const { setSaving, setSection, setDrawing, setTab, showSection, remember } = places;
  const strategies = useStrategies(userId, apiFetch);
  const calculation = useCalculation({ state, settings: settings.data, lang });
  const { history, outcome } = calculation;
  const obstacle = useObstacle({ state, act, copy, settings, securities, calculation, showSection });
  const items = securities.data?.items;
  const security = React.useMemo(() => {
    const listed = items?.find((item) => item.ticker === state.ticker);
    return listed || (history ? { ...withShortName({ ticker: history.ticker, name: history.name }), sector: history.sector, sector_label: history.sector_label, halted: history.halted, price: history.candles.at(-1)?.[4] } : null);
  }, [items, state.ticker, history]);
  React.useEffect(() => { if (history) remember(history.ticker); }, [history, remember]);
  useBacktestTour({ copy, section: places.section, setSection, setDrawing, tab: places.tab, setTab });

  const name = strategyName(state, strategies.list, lang);
  const figures = resultOf(outcome, state, copy, lang);
  const startSaving = () => { if (tradesNothing(state.strategy)) toast(copy.save.nothing); else setSaving(true); };
  const value = {
    state, act, copy, lang, toast, byLink, userId, apiFetch, onSignIn: () => { hide(); onSignIn(); }, settings: settings.data, securities, security, strategies, name, obstacle,
    ...calculation, ...places, ...figures, startSaving, stopSaving: () => setSaving(false),
  };
  const drawn = calculation.set?.bars.length > 0;
  return (
    <BacktestProvider value={value}>
      <div className="bt-layout">
        <Panel />
        <div className="bt-main"><ChartCard />{(drawn || !obstacle || obstacle.code === "loading") && <Report />}</div>
      </div>
      <PhoneBar name={strategyName(state, strategies.list, lang, "short")} ticker={state.ticker} resultText={figures.resultText} resultTone={figures.resultTone} copy={copy} />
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
  return (
    <main className="bt-page" data-testid="bt-page" data-uzt-skip="">
      <header className="bt-head">
        <div><h1>{copy.title}</h1><p>{simulating ? copy.mode.simLead : copy.lead}</p></div>
        <div className="bt-head-actions">
          {state.cameFrom === "chart" && <button type="button" className="bt-button" data-testid="bt-back" onClick={() => openChart(state.ticker)}><Icon name="arrow-left" size={16} />{copy.back}</button>}
          <div data-tour="mode"><Segmented value={state.mode} label={copy.mode.label} onChange={(mode) => act({ type: "mode", mode })}
            options={[{ key: "backtest", label: copy.mode.backtest, icon: "chart-no-axes-combined" }, { key: "sim", label: copy.mode.sim, icon: "circle-play" }]} /></div>
        </div>
      </header>
      {simulating ? (
        <React.Suspense fallback={<div className="bt-card bt-wait" role="status"><i aria-hidden="true" />{copy.mode.loading}</div>}>
          <Simulation address={state} onAddress={onAddress} settings={settings.data} onRetrySettings={settings.failed ? settings.retry : null} securities={securities.data?.items || null} lang={lang} signedIn={Boolean(userId)} apiFetch={apiFetch} />
        </React.Suspense>
      ) : <Backtest {...{ state, act, byLink, settings, securities, userId, apiFetch, onSignIn, lang, copy }} />}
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
