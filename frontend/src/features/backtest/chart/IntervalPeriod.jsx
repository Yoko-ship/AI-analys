import React from "react";
import { ALLOWED } from "../../../lib/backtest/bars.js";
import { CHART_INTERVALS } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { Pills } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";
import { Popup } from "../ui/Layers.jsx";
import { intervalLabel, intervalName, timeLabel } from "./labels.js";

const PERIODS = ALLOWED.D;

/** One button for both: the candle and how far back. */
export function IntervalPeriod() {
  const { state, act, copy, lang, toast } = useBacktest();
  const allowed = ALLOWED[state.interval];
  const why = copy.time.allowed(intervalLabel(state.interval, lang), allowed.map((key) => copy.time.periods[key]).join(", "));
  const intervals = React.useMemo(() => CHART_INTERVALS.map(({ key }) => ({ key, label: intervalLabel(key, lang), name: intervalName(key, lang), apart: key === "D" })), [lang]);
  const periods = React.useMemo(() => PERIODS.map((key) => ({ key, label: copy.time.periods[key], disabled: !allowed.includes(key), hint: allowed.includes(key) ? undefined : why })), [copy, allowed, why]);
  return (
    <Popup name="time" title={copy.time.title} closeLabel={copy.close} className="bt-time"
      button={<button className="bt-tool" data-testid="bt-time" aria-label={`${copy.time.title}: ${timeLabel(state, copy, lang)}`}><Icon name="chart-candlestick" size={17} /><span>{timeLabel(state, copy, lang)}</span><Icon name="chevron-down" size={14} /></button>}>
      <div data-tour="time">
        <h3>{copy.time.bar}</h3>
        <Pills value={state.interval} options={intervals} label={copy.time.bar} testId="bt-intervals" onChange={(interval) => act({ type: "interval", interval })} />
        <h3>{copy.time.period}</h3>
        <Pills value={state.period} options={periods} label={copy.time.period} testId="bt-periods" onChange={(period) => act({ type: "period", period })} onRefused={(option) => toast(option.hint)} />
      </div>
    </Popup>
  );
}
