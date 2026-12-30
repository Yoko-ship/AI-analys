// Which indicators the chart shows: the ones switched on and the ones the rules use.
import { INDICATORS } from "../../../lib/backtest/indicators.js";
import { SHOWN } from "../model/state.js";

const OF_REPORTS = ["rdays", "rnp", "rrev"];
const PANES = ["vol", "rsi", "macd", "stoch"];

const operandsOf = (strategy) => (strategy.hold ? [] : [...strategy.buy, ...strategy.sell].flatMap(({ left, right }) => [left, right]).filter((operand) => operand.id !== "num"));
const keyOf = (operand) => `${operand.id}:${INDICATORS[operand.id].params.map(({ key }) => operand.params[key]).join(",")}`;
const once = (operands) => [...new Map(operands.map((operand) => [keyOf(operand), operand])).values()];

/** What the rules use, by pane: { price: [operand…], vol: […], rsi: […], macd: […], stoch: […] }. */
export function usedBy(strategy) {
  const used = { price: [], vol: [], rsi: [], macd: [], stoch: [] };
  for (const operand of once(operandsOf(strategy))) {
    const { pane } = INDICATORS[operand.id];
    if (pane && operand.id !== "close") used[pane].push(operand);
  }
  return used;
}

/** The menu's items that are on because the rules use them. */
export function lockedBy(strategy) {
  const used = usedBy(strategy);
  return new Set([
    ...PANES.filter((pane) => used[pane].length),
    ...(used.price.some(({ id }) => id.startsWith("bb")) ? ["bb"] : []),
    ...(used.price.some(({ id, params }) => id === "sma" && params.n === 200) ? ["sma200"] : []),
    ...(operandsOf(strategy).some(({ id }) => OF_REPORTS.includes(id)) ? ["reports"] : []),
  ]);
}

export const shownNow = (state) => { const locked = lockedBy(state.strategy); return SHOWN.filter((key) => locked.has(key) || state.shown.includes(key)); };
export const panesOf = (shown) => PANES.filter((key) => shown.includes(key));

const USUAL_LEVELS = { rsi: [30, 70], stk: [20, 80] };
/** The levels of an oscillator's pane: the numbers it is compared with in the rules, or the usual ones. */
export function levelsOf(strategy, id) {
  const rules = strategy.hold ? [] : [...strategy.buy, ...strategy.sell];
  const own = rules.flatMap(({ left, right }) => (left.id === id && right.id === "num" ? [right.value] : left.id === "num" && right.id === id ? [left.value] : []));
  return own.length ? [...new Set(own)].sort((a, b) => a - b) : USUAL_LEVELS[id];
}
