import React from "react";
import { startOf } from "../../../lib/backtest/bars.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { dateText, dayText, plain } from "../model/format.js";
import { Notes, Obstacle } from "../report/Notes.jsx";
import { PeriodRow } from "./PeriodRow.jsx";
import { PriceChart } from "./PriceChart.jsx";
import { ValueLine } from "./ValueLine.jsx";

/** The chart over the whole width of the screen, with what it is drawn for under it. */
export function ChartCard() {
  const { state, set, minutes, obstacle, drawing, copy, lang, resets, wholeTest, chartRef } = useBacktest();
  const [zoomed, setZoomed] = React.useState(false), controls = React.useRef(null);
  const bars = set?.bars || [], hours = Boolean(intervalMinutes(state.interval));
  return (
    <section className="bt-card bt-chart-card" aria-label={copy.chart.label(state.ticker)} ref={chartRef}>
      <Notes />
      {hours && minutes.since && <p className="bt-hint bt-minutes" data-testid="bt-minutes">{copy.time.minutes(dayText(minutes.since))}</p>}
      {bars.length > 0 ? (
        <>
          <div className="bt-values-row"><ValueLine />
            <p className="bt-range" data-testid="bt-range"><b>{dateText(startOf(bars[0]), lang, { hours })} — {dateText(bars.at(-1).time, lang, { hours })}</b> <span>{plain(bars.length, lang, 0)} {copy.time.bars(bars.length)} {copy.time.intervals[state.interval]}</span></p></div>
          <PriceChart onZoom={setZoomed} resetToken={resets} onReset={wholeTest} drawing={drawing} controls={controls} />
        </>
      ) : <Obstacle obstacle={obstacle} />}
      <PeriodRow onZoom={(factor) => controls.current?.zoom(factor)} zoomed={zoomed} />
    </section>
  );
}
