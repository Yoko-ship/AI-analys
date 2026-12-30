import React from "react";
import { useBacktest } from "../Context.jsx";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { numberText } from "../ui/numberText.js";
import { NumberRow } from "./fields.jsx";

/** «Hold up to» counts candles within the day and calendar days otherwise (§5а). */
export const holdUnit = (interval, copy) => (intervalMinutes(interval) ? copy.units.bar : copy.units.day);

export function riskSummary({ strategy, interval }, copy, lang) {
  const { summary } = copy.risk, say = (value) => numberText(value, lang);
  const parts = [
    strategy.stop > 0 && summary.stop(say(strategy.stop)), strategy.take > 0 && summary.take(say(strategy.take)),
    strategy.maxHold > 0 && summary.hold(say(strategy.maxHold), holdUnit(interval, copy)),
    strategy.partPct > 0 && strategy.partGain > 0 && summary.part(say(strategy.partPct)),
  ].filter(Boolean);
  return parts.join(" · ") || summary.none;
}

export function Risk() {
  const { state, act, copy, lang } = useBacktest();
  const { strategy, interval } = state;
  const row = (key, label, rest) => <NumberRow label={label} value={strategy[key]} onChange={(value) => act({ type: "risk", key, value })}
    optional min={0} lang={lang} placeholder={copy.none} testId={`bt-${key}`} {...rest} />;
  return (
    <>
      {row("stop", copy.risk.stop, { suffix: "%", max: 99 })}
      {row("take", copy.risk.take, { suffix: "%", max: 1000 })}
      {row("maxHold", copy.risk.hold, { suffix: holdUnit(interval, copy), max: 5000, whole: true })}
      {row("partPct", copy.risk.part, { suffix: "%", max: 99 })}
      {row("partGain", copy.risk.gain, { suffix: "%", max: 1000, sub: true })}
    </>
  );
}
