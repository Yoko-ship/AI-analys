// Everything the reader has set. The address holds all of it (data/address.js).
import { ALLOWED, DEFAULT_PERIOD } from "../../../lib/backtest/bars.js";
import { MAX_RULES, num, of } from "../../../lib/backtest/indicators.js";
import { templateById } from "../../../lib/backtest/templates.js";
import { EMPTY, COPY, NO_RISK, RISK, sameStrategy, template, templateName, templateOf } from "./strategy.js";

export const ACCOUNT = { capital: 10_000_000, sizePct: 100, feePct: 0.25, minFee: 0, slippagePct: 0.3, dividends: true, dividendTaxPct: null, liquidity: true, participationPct: 10 };
/** What the chart can show, in the menu's order. */
export const SHOWN = ["volume", "rsi", "macd", "stoch", "bollinger", "sma200", "reports", "dividends"];
const SHOWN_FIRST = ["volume", "reports", "dividends"];
const FIRST_TEMPLATE = "trsi";

/** A state from what an address gave; everything left out is as on a first visit. */
export function openState(given) {
  const interval = ALLOWED[given.interval] ? given.interval : "D";
  const strategy = { ...EMPTY, ...(given.strategy || templateById(FIRST_TEMPLATE).strategy) };
  return {
    mode: given.mode === "sim" ? "sim" : "bt", ticker: given.ticker || null, interval,
    period: ALLOWED[interval].includes(given.period) ? given.period : DEFAULT_PERIOD[interval],
    strategy, template: templateOf(strategy), from: templateOf(strategy),
    loaded: null, account: { ...ACCOUNT, ...given.account }, shown: given.shown || SHOWN_FIRST,
  };
}

const withRules = (state, rules) => {
  const strategy = { ...state.strategy, hold: false, ...rules };
  return { ...state, strategy, template: templateOf(strategy) };
};
const RULE = { buy: { left: of("rsi"), op: "lt", right: num(50) }, sell: { left: of("rsi"), op: "gt", right: num(60) } };

const CHANGES = {
  mode: (state, { mode }) => ({ ...state, mode }),
  ticker: (state, { ticker }) => ({ ...state, ticker }),
  interval: (state, { interval }) => (ALLOWED[interval] ? { ...state, interval, period: ALLOWED[interval].includes(state.period) ? state.period : DEFAULT_PERIOD[interval] } : state),
  period: (state, { period }) => (ALLOWED[state.interval].includes(period) ? { ...state, period } : state),
  // The reader's risk stays: strategies are compared with the same one.
  template: (state, { id }) => (template(id) ? { ...state, strategy: { ...state.strategy, ...templateById(id).strategy }, template: id, from: id, loaded: null } : state),
  load: (state, { saved }) => {
    const strategy = { ...EMPTY, ...structuredClone(saved.strategy) };
    return { ...state, strategy, template: templateOf(strategy), from: null, loaded: saved.id };
  },
  loaded: (state, { id }) => ({ ...state, loaded: id }),
  rule: (state, { side, index, rule }) => withRules(state, { [side]: state.strategy[side].map((one, at) => (at === index ? rule : one)) }),
  addRule: (state, { side }) => (state.strategy[side].length >= MAX_RULES ? state : withRules(state, { [side]: [...state.strategy[side], structuredClone(RULE[side])] })),
  removeRule: (state, { side, index }) => withRules(state, { [side]: state.strategy[side].filter((_, at) => at !== index) }),
  join: (state, { side }) => withRules(state, { [`${side}Mode`]: state.strategy[`${side}Mode`] === "any" ? "all" : "any" }),
  clearRules: (state) => ({ ...withRules(state, { buy: [], sell: [], buyMode: "all", sellMode: "all" }), from: null, loaded: null }),
  risk: (state, { key, value }) => (RISK.includes(key) ? { ...state, strategy: { ...state.strategy, [key]: value } } : state),
  // Several values at once: a cell of the optimisation.
  strategy: (state, { strategy }) => ({ ...state, strategy, template: templateOf(strategy) }),
  account: (state, { key, value }) => ({ ...state, account: { ...state.account, [key]: value } }),
  shown: (state, { key }) => ({ ...state, shown: SHOWN.filter((one) => (one === key ? !state.shown.includes(one) : state.shown.includes(one))) }),
  restore: (state, { state: before }) => ({ ...state, strategy: before.strategy, template: before.template, from: before.from, loaded: before.loaded }),
  open: (_, { state }) => state,
};

export function change(state, action) {
  return CHANGES[action.type](state, action);
}

/** What the strategy is called: the reader's own name, the ready one's, or «Свои правила». */
export function strategyName(state, saved, lang, size = "name") {
  const loaded = saved.find((one) => one.id === state.loaded);
  if (loaded && sameStrategy(loaded.strategy, state.strategy)) return loaded.name;
  return state.template ? templateName(state.template, lang, size) : COPY[lang].strategy.own;
}

export { NO_RISK };
