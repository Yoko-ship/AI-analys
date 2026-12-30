import React from "react";
import { startOf } from "../../../lib/backtest/bars.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { CompanyLogo } from "../../../shared/CompanyLogo.jsx";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { dateText, dayText, percent, plain } from "../model/format.js";
import { Notes, Obstacle } from "../report/Notes.jsx";
import { Indicators } from "./Indicators.jsx";
import { IntervalPeriod } from "./IntervalPeriod.jsx";
import { Liquidity } from "./Liquidity.jsx";
import { PriceChart } from "./PriceChart.jsx";
import { ValueLine } from "./ValueLine.jsx";
import { intervalLabel } from "./labels.js";

function Head() {
  const { state, security, history, set, copy, lang } = useBacktest();
  const last = set?.bars.at(-1), first = set?.bars[0];
  const change = last ? (last.close / first.close - 1) * 100 : null;
  return (
    <header className="bt-chart-head">
      <span className="bt-logo"><CompanyLogo logo={security?.logo} ticker={state.ticker} name="" /></span>
      <div className="bt-chart-name"><h2>{state.ticker}</h2><p>{history?.name || security?.name}{security?.sector_label && <small> · {security.sector_label}</small>}</p></div>
      {history && <Liquidity />}
      {last && <p className="bt-chart-price"><b>{plain(last.close, lang, last.close < 1 ? 4 : 2)} {copy.sum}</b> <span className={change > 0 ? "is-up" : change < 0 ? "is-down" : ""}>{percent(change, lang)} {copy.bar.forPeriod}</span></p>}
    </header>
  );
}

function Share() {
  const { copy, toast } = useBacktest();
  const share = async () => {
    try { await navigator.clipboard.writeText(window.location.href); toast(copy.share.copied); } catch { toast(copy.share.failed); }
  };
  return <button type="button" className="bt-tool is-iconic" aria-label={copy.share.aria} title={copy.share.aria} data-testid="bt-share" onClick={share}><Icon name="link" size={17} /><span>{copy.share.open}</span></button>;
}

export function ChartCard() {
  const { state, set, minutes, outcome, obstacle, drawing, setDrawing, copy, lang } = useBacktest();
  const [hover, setHover] = React.useState(null);
  const [zoomed, setZoomed] = React.useState(false);
  const [resets, setResets] = React.useState(0);
  const reset = React.useCallback(() => setResets((n) => n + 1), []);
  React.useEffect(() => setHover(null), [set]);
  const bars = set?.bars || [], hours = Boolean(intervalMinutes(state.interval));
  return (
    <section className="bt-card bt-chart-card" aria-label={copy.chart.label(state.ticker)}>
      <Head />
      <Notes />
      <div className="bt-tools">
        <IntervalPeriod /><Indicators /><span className="bt-gap" />
        <button type="button" className="bt-tool is-iconic" aria-label={copy.draw.aria} title={copy.draw.aria} aria-pressed={drawing} data-testid="bt-draw" disabled={!bars.length} onClick={() => setDrawing(!drawing)}><Icon name="pencil" size={17} /><span>{copy.draw.open}</span></button>
        <Share />
      </div>
      {hours && minutes.since && <p className="bt-hint bt-minutes" data-testid="bt-minutes">{copy.time.minutes(dayText(minutes.since))}</p>}
      {bars.length > 0 ? (
        <>
          <ValueLine index={hover != null && hover < bars.length ? hover : null} />
          <div data-tour="chart"><PriceChart onHover={setHover} onZoom={setZoomed} resetToken={resets} onReset={reset} drawing={drawing} /></div>
          <p className="bt-range" data-testid="bt-range">
            <b>{dateText(startOf(bars[0]), lang, { hours })} — {dateText(bars.at(-1).time, lang, { hours })}</b>
            <span>{plain(bars.length, lang, 0)} {copy.time.bars(bars.length)} {intervalLabel(state.interval, lang)}</span>
            {zoomed && <button type="button" className="bt-link is-accent" onClick={reset}>{copy.time.reset}</button>}
            <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className="bt-credit">{copy.charts}: TradingView Lightweight Charts™</a>
          </p>
        </>
      ) : <Obstacle obstacle={obstacle || outcome.obstacle} />}
    </section>
  );
}
