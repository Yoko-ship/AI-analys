import React from "react";
import { CHART_INTERVALS } from "../../../lib/chartIntervals.js";
import { SharePopover } from "../../../shared/SharePopover.jsx";
import { useBacktest } from "../Context.jsx";
import { sharedAddress } from "../data/address.js";
import { percent, result } from "../model/format.js";
import { Settings } from "../panel/Settings.jsx";
import { Strategy } from "../panel/Strategy.jsx";
import { Pills } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { Popup } from "../ui/Layers.jsx";
import { tone } from "../report/tone.js";
import { Indicators } from "./Indicators.jsx";
import { intervalName } from "./labels.js";

function Intervals() {
  const { state, act, copy, lang } = useBacktest();
  const options = React.useMemo(() => CHART_INTERVALS.map(({ key }) => ({ key, label: copy.time.intervals[key], name: intervalName(key, lang), apart: key === "D" })), [copy, lang]);
  const now = copy.time.intervals[state.interval];
  return (
    <Popup name="time" title={copy.time.bar} closeLabel={copy.close} className="bt-time"
      button={<button className="bt-tool" data-testid="bt-time" aria-label={`${copy.time.bar}: ${intervalName(state.interval, lang)}`}><Icon name="chart-candlestick" size={17} /><span>{now}</span><Icon name="chevron-down" size={14} /></button>}>
      <Pills value={state.interval} options={options} label={copy.time.bar} testId="bt-intervals" onChange={(interval) => act({ type: "interval", interval })} />
    </Popup>
  );
}

/** The site's own share menu; a link that could not be copied is shown in it, to copy by hand. */
function Share() {
  const { state, title, copy, lang } = useBacktest();
  const text = state.ticker ? copy.shareText(state.ticker, title) : copy.title;
  return <SharePopover className="bt-tool is-iconic" labelClassName="bt-tool-label" testId="bt-share" lang={lang} title={`${text} | UZStock`} text={text} getUrl={() => sharedAddress(window.location.href)} />;
}

/** «+18,2% против −1,8%, если просто держать». */
function Against() {
  const { state, outcome: { stats, holdStats, trust }, copy, lang } = useBacktest();
  if (!stats) return <p className="bt-against" data-testid="bt-against">—</p>;
  return (
    <p className={`bt-against ${trust.muted ? "is-muted" : ""}`} data-testid="bt-against"><b className={tone(stats.net)}>{result(stats.netPct, lang)}</b>
      {!state.strategy.hold && <span>{copy.screen.against[0]}{percent(holdStats.netPct, lang)}{copy.screen.against[1]}</span>}</p>
  );
}

/** The second row: the strategy and its settings, what the chart shows, and what came of it. */
export function TopBar() {
  const { set, title, drawing, setDrawing, copy } = useBacktest();
  return (
    <div className="bt-topbar bt-card" data-testid="bt-topbar">
      <Popup name="strategy" title={copy.section.strategy} closeLabel={copy.close} className="bt-wide-popup"
        button={<button className="bt-tool is-strategy" data-testid="bt-strategy" data-tour="strategy" title={title}><Icon name="route" size={17} /><span>{title}</span><Icon name="chevron-down" size={14} /></button>}><Strategy /></Popup>
      <Settings />
      <div className="bt-tools"><Intervals /><Indicators />
        <button type="button" className="bt-tool is-iconic" aria-label={copy.draw.aria} title={copy.draw.aria} aria-pressed={drawing} data-testid="bt-draw" disabled={!set?.bars.length} onClick={() => setDrawing(!drawing)}><Icon name="pencil" size={17} /><span>{copy.draw.open}</span></button>
        <Share /></div>
      <Against />
    </div>
  );
}
