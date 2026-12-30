// On which candles of the period a set of conditions holds at the close.
import { fullSeries } from "./indicators.js";

const holds = {
  gt: (a, b) => a > b,
  lt: (a, b) => a < b,
  xa: (a, b, wasA, wasB) => wasA != null && wasB != null && wasA <= wasB && a > b,
  xb: (a, b, wasA, wasB) => wasA != null && wasB != null && wasA >= wasB && a < b,
};

function sideReader(set, operand, context) {
  const line = fullSeries(set, operand, context);
  return line ? (i) => line[i] ?? null : () => operand.value;
}

/** 1 for a candle whose close meets the rules: all of them, or with mode "any" at least one. */
export function signals(set, rules, mode, context) {
  const out = new Uint8Array(set.bars.length);
  if (!rules.length) return out;
  const conditions = rules.map(({ left, op, right }) => {
    const a = sideReader(set, left, context);
    const b = sideReader(set, right, context);
    return (i) => a(i) != null && b(i) != null && holds[op](a(i), b(i), i ? a(i - 1) : null, i ? b(i - 1) : null);
  });
  for (let i = 0; i < out.length; i += 1) {
    const met = (condition) => condition(set.offset + i);
    out[i] = mode === "any" ? conditions.some(met) : conditions.every(met);
  }
  return out;
}
