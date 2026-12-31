import React from "react";
import { amount, percent, plain, shares } from "../model/format.js";
import { rsi, sma } from "../../../lib/backtest/series.js";
import { useSim } from "./Context.jsx";

/** The day under the pointer, or today, in figures. */
export function SimValues({ index }) {
  const { sim: { bars }, calendar, copy, words, lang } = useSim();
  const closes = React.useMemo(() => bars.map(({ close }) => close), [bars]), averages = React.useMemo(() => sma(closes, 50), [closes]), strengths = React.useMemo(() => rsi(closes, 14), [closes]);
  const at = index ?? bars.length - 1, bar = bars[at], before = bars[at - 1];
  const change = before ? (bar.close / before.close - 1) * 100 : null, digits = bar.close < 1 ? 4 : 2;
  const figure = (name, value, minor) => <span className={minor ? "is-minor" : ""}>{name} <b>{plain(value, lang, digits)}</b></span>;
  return (
    <p className="bt-values" data-testid="sim-values">
      <span><b>{calendar.name(at)}</b></span>
      {figure(copy.bar.open, bar.open, true)}{figure(copy.bar.high, bar.high, true)}{figure(copy.bar.low, bar.low, true)}{figure(copy.bar.close, bar.close)}
      {change != null && <span className={change > 0 ? "is-up" : change < 0 ? "is-down" : ""}>{percent(change, lang, 2)}</span>}
      <span>{bar.volume ? <>{copy.bar.volume} <b>{shares(bar.volume, lang)}{Number.isFinite(bar.turnover) && ` / ${amount(bar.turnover, lang)} ${copy.sum}`}</b></> : copy.bar.noTrades}</span>
      {averages[at] != null && <span className="sim-sma">{words.chart.sma} <b>{plain(averages[at], lang, digits)}</b></span>}
      {strengths[at] != null && <span className="sim-strength">{words.chart.rsi} <b>{plain(strengths[at], lang, 0)}</b></span>}
    </p>
  );
}
