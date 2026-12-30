import React from "react";
import { useBacktest } from "../Context.jsx";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { amount, dateText, percent, plain, shares } from "../model/format.js";
import { intervalLabel } from "./labels.js";

/** The candle under the pointer, or the last one, in figures. */
export function ValueLine({ index }) {
  const { state, set, copy, lang } = useBacktest();
  const at = index ?? set.bars.length - 1, bar = set.bars[at];
  if (!bar) return null;
  const before = set.full[set.offset + at - 1];
  const change = before ? (bar.close / before.close - 1) * 100 : null;
  const digits = bar.close < 1 ? 4 : 2;
  const figure = (name, value, minor) => <span className={minor ? "is-minor" : ""}>{name} <b>{plain(value, lang, digits)}</b></span>;
  return (
    <p className="bt-values" data-testid="bt-values">
      <span className="is-minor"><b>{state.ticker}</b> · {intervalLabel(state.interval, lang)}</span>
      <span>{dateText(bar.time, lang, { hours: Boolean(intervalMinutes(state.interval)) })}</span>
      {figure(copy.bar.open, bar.open, true)}{figure(copy.bar.high, bar.high, true)}{figure(copy.bar.low, bar.low, true)}{figure(copy.bar.close, bar.close)}
      {change != null && <span className={change > 0 ? "is-up" : change < 0 ? "is-down" : ""}>{percent(change, lang, 2)}</span>}
      <span>{bar.volume ? <>{copy.bar.volume} <b>{shares(bar.volume, lang)} / {amount(bar.turnover, lang)} {copy.sum}</b></> : copy.bar.noTrades}</span>
    </p>
  );
}
