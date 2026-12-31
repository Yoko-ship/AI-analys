// Everything the reader has set. The address holds all of it (data/address.js).
import { ALLOWED, DEFAULT_PERIOD } from "../../../lib/backtest/bars.js";
import { DEFAULT_ACCOUNT, DEFAULT_INDICATORS } from "../../../lib/backtest/address.js";
import { MAX_RULES, num, of } from "../../../lib/backtest/indicators.js";
import { templateById } from "../../../lib/backtest/templates.js";
import { EMPTY, COPY, RISK, sameStrategy, template, templateName, templateOf } from "./strategy.js";

/** What the chart can show, in the menu's order. */
export const SHOWN = ["vol", "rsi", "macd", "stoch", "bb", "sma200", "reports", "dividends"];
const FIRST_TEMPLATE = "sma";

/** A state from what an address gave; everything left out is as on a first visit. */
export function openState(given) {
  const interval = ALLOWED[given.interval] ? given.interval : "D";
  const strategy = { ...EMPTY, ...(given.strategy || templateById(FIRST_TEMPLATE).strategy) };
  return {
    mode: given.mode === "sim" ? "sim" : "backtest", ticker: given.ticker || null, interval,
    // The share the simulation is asked for, { ticker, link: by the address, not brought from the
    // backtest }; the one it plays (null: a secret), undefined before it has said; and the share
    // of the backtest when it said so: one chosen after that is brought along.
    asked: given.mode === "sim" && given.ticker ? { ticker: given.ticker, link: true } : null, played: undefined, settled: null,
    period: ALLOWED[interval].includes(given.period) ? given.period : DEFAULT_PERIOD[interval],
    // The reader's own dates, { from, to }, in place of the period.
    range: given.range || null,
    strategy, template: templateOf(strategy), from: templateOf(strategy),
    // What a link could not say, until the reader changes the strategy.
    misread: given.misread ? strategy : null,
    loaded: null, account: { ...DEFAULT_ACCOUNT, ...given.account }, shown: given.shown || DEFAULT_INDICATORS, cameFrom: given.cameFrom || null,
  };
}

const withRules = (state, rules) => {
  const strategy = { ...state.strategy, hold: false, ...rules };
  return { ...state, strategy, template: templateOf(strategy) };
};
const RULE = { buy: { left: of("rsi"), op: "lt", right: num(50) }, sell: { left: of("rsi"), op: "gt", right: num(60) } };

const CHANGES = {
  mode: (state, { mode }) => ({ ...state, mode, ...(mode === "sim" && state.mode !== "sim" && state.ticker && state.ticker !== state.settled ? { asked: { ticker: state.ticker, link: false } } : null) }),
  ticker: (state, { ticker }) => ({ ...state, ticker }),
  // The first share of the list, which nobody has asked for.
  firstTicker: (state, { ticker }) => ({ ...state, ticker, settled: ticker }),
  // The simulation plays `ticker`, or a share it keeps secret; whatever it was asked for is dealt with.
  played: (state, { ticker }) => { const known = ticker || state.ticker; return { ...state, ticker: known, played: ticker, settled: known, asked: null }; },
  interval: (state, { interval }) => (ALLOWED[interval] ? { ...state, interval, period: ALLOWED[interval].includes(state.period) ? state.period : DEFAULT_PERIOD[interval] } : state),
  period: (state, { period }) => (ALLOWED[state.interval].includes(period) ? { ...state, period, range: null } : state),
  range: (state, { range }) => ({ ...state, range }),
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

/** The account as the engine needs it: what the reader left alone is as the site has it set. */
export const accountOf = ({ account }, settings) => ({
  ...account, dividendTaxPct: account.dividendTaxPct === undefined ? settings.dividend_tax_pct ?? null : account.dividendTaxPct,
  participationPct: account.participationPct ?? settings.liquidity.participation_pct,
});

/** What the strategy is called: the reader's own name, the ready one's, or «Свои правила». */
export function strategyName(state, saved, lang, size = "name") {
  const loaded = saved.find((one) => one.id === state.loaded);
  if (loaded && sameStrategy(loaded.strategy, state.strategy)) return loaded.name;
  return state.template ? templateName(state.template, lang, size) : COPY[lang].strategy.own;
}
