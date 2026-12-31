import React from "react";
import { useBacktest } from "../Context.jsx";
import { useCursor } from "./cursor.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { amount, dateText, percent, priceText, shares } from "../model/format.js";

/** The candle under the pointer, or the last one, in figures. */
export function ValueLine() {
  const { state, set, copy, lang, cursor } = useBacktest(), { time } = useCursor(cursor);
  const pointed = time == null ? -1 : set.all.findIndex((one) => one.time === time);
  const at = pointed < 0 ? set.offset + set.bars.length - 1 : pointed, bar = set.all[at];
  if (!bar) return null;
  const before = set.all[at - 1];
  const change = before ? (bar.close / before.close - 1) * 100 : null;
  const figure = (name, value, minor) => <span className={minor ? "is-minor" : ""}>{name} <b>{priceText(value, lang)}</b></span>;
  return (
    <p className="bt-values" data-testid="bt-values">
      <span className="is-minor"><b>{state.ticker}</b> · {copy.time.intervals[state.interval]}</span>
      <span>{dateText(bar.time, lang, { hours: Boolean(intervalMinutes(state.interval)) })}</span>
      {figure(copy.bar.open, bar.open, true)}{figure(copy.bar.high, bar.high, true)}{figure(copy.bar.low, bar.low, true)}{figure(copy.bar.close, bar.close)}
      {change != null && <span className={change > 0 ? "is-up" : change < 0 ? "is-down" : ""}>{percent(change, lang, 2)}</span>}
      <span>{bar.volume ? <>{copy.bar.volume} <b>{shares(bar.volume, lang)} / {amount(bar.turnover, lang)} {copy.sum}</b></> : copy.bar.noTrades}</span>
    </p>
  );
}
