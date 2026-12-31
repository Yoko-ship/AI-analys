// All of a backtest's settings in its address (§2, §6в): a link gives the same result.
// What equals the page's own defaults is left out. A link may come from anyone, so
// every value is checked against what the page itself could have set.
import { DEFAULT_PERIOD, isIsoDay, periodFor } from "./bars.js";
import { INDICATORS, MAX_RULES, OPERATORS } from "./indicators.js";
import { templateById } from "./templates.js";

const FIRST_TEMPLATE = "sma";
const NO_RISK = { stop: 0, take: 0, maxHold: 0, partPct: 0, partGain: 0 };
const NO_RULES = { buy: [], sell: [], buyMode: "all", sellMode: "all", hold: false };

export const DEFAULT_ACCOUNT = { capital: 1e7, sizePct: 100, feePct: 0.25, minFee: null, slippagePct: 0.3, dividends: true, dividendTaxPct: undefined, liquidity: true, participationPct: 10 };
export const DEFAULT_INDICATORS = ["vol", "reports", "dividends"];
const SHOWN = ["vol", "rsi", "macd", "stoch", "bb", "sma200", "reports", "dividends"];

const templateStrategy = (id) => ({ ...NO_RULES, ...NO_RISK, ...templateById(id)?.strategy });

/** What the page opens with. */
export const ADDRESS_DEFAULTS = () => ({
  ticker: null, mode: "backtest", from: null, interval: "D", period: DEFAULT_PERIOD.D, range: null, template: FIRST_TEMPLATE,
  strategy: templateStrategy(FIRST_TEMPLATE), account: { ...DEFAULT_ACCOUNT }, indicators: [...DEFAULT_INDICATORS],
  misread: false,
});

// Address keys: the setting, its least and its greatest value. `empty`: may be left blank.
const RISK_KEYS = { sl: ["stop", 0, 100], tp: ["take", 0, 10000], hold: ["maxHold", 0, 10000], pp: ["partPct", 0, 99], pg: ["partGain", 0, 10000] };
const ACCOUNT_KEYS = {
  cap: ["capital", 1, 1e13], sz: ["sizePct", 1, 100], fee: ["feePct", 0, 100], mf: ["minFee", 0, 1e12, "empty"],
  slip: ["slippagePct", 0, 50], tax: ["dividendTaxPct", 0, 100, "empty"], part: ["participationPct", 0.1, 100],
};
const SWITCHES = { div: "dividends", liq: "liquidity" };

function within(text, least, most) {
  const value = text === null || text.trim() === "" ? NaN : Number(text);
  return Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : null;
}

/** Two numbers of a template's rules by a letter each: `f` the quick or only one, `g` the slow one or the level. */
const SHORT = {
  sma: { f: [["buy", 0, "left", "n"], ["sell", 0, "left", "n"]], g: [["buy", 0, "right", "n"], ["sell", 0, "right", "n"]] },
  golden: { f: [["buy", 0, "left", "n"], ["sell", 0, "left", "n"]], g: [["buy", 0, "right", "n"], ["sell", 0, "right", "n"]] },
  rsi: { f: [["buy", 0, "left", "n"], ["sell", 0, "left", "n"]] },
  stk: { f: [["buy", 0, "left", "n"], ["sell", 0, "left", "n"]] },
  don: { f: [["buy", 0, "right", "n"]], g: [["sell", 0, "right", "n"]] },
};

const operandAt = (strategy, [side, index, where]) => strategy[side][index]?.[where];

function setShort(strategy, places, text) {
  for (const place of places) {
    const operand = operandAt(strategy, place);
    const { min, max } = INDICATORS[operand.id].params.find(({ key }) => key === place[3]);
    const value = within(text, min, max);
    if (value !== null) operand.params[place[3]] = Math.floor(value);
  }
}

// ---- rules: rsi_14-xb-num_30; a minus inside a number is written m

const numberOut = (value) => String(value).replace("-", "m");
const numberIn = (text) => (/^m?\d+(\.\d+)?$/.test(text || "") ? Number(text.replace("m", "-")) : null);

const operandOut = (operand) => (operand.id === "num" ? `num_${numberOut(operand.value)}`
  : [operand.id, ...INDICATORS[operand.id].params.map(({ key }) => numberOut(operand.params[key]))].join("_"));
const ruleOut = ({ left, op, right }) => `${operandOut(left)}-${op}-${operandOut(right)}`;

function operandIn(text) {
  const [id, ...values] = (text || "").split("_");
  if (id === "num") {
    const value = numberIn(values[0]);
    return value === null ? null : { id, value };
  }
  if (!Object.hasOwn(INDICATORS, id)) return null;
  const params = {};
  for (const [i, { key, value, min, max }] of INDICATORS[id].params.entries()) params[key] = Math.min(max, Math.max(min, numberIn(values[i]) ?? value));
  return { id, params };
}

function rulesIn(texts, most = MAX_RULES) {
  return texts.flatMap((text) => {
    const [left, op, right] = text.split("-");
    const rule = { left: operandIn(left), op, right: operandIn(right) };
    return rule.left && rule.left.id !== "num" && rule.right && Object.hasOwn(OPERATORS, op) ? [rule] : [];
  }).slice(0, most);
}

// ---- reading

function strategyIn(query) {
  const named = query.has("s") ? templateById(query.get("s")) : null;
  const given = [...query.getAll("b"), ...query.getAll("x")].filter(Boolean), rules = { buy: rulesIn(query.getAll("b")), sell: rulesIn(query.getAll("x")) };
  const read = rulesIn(given, Infinity).length, own = (query.has("b") || query.has("x")) && (read > 0 || !given.length);
  const template = named ? named.id : own ? null : FIRST_TEMPLATE;
  const misread = read < given.length || (query.has("s") && !named);
  const strategy = templateStrategy(template);
  // The numbers beside an unknown name were for that strategy.
  const shorts = query.has("s") && !named ? {} : SHORT[template] || {};
  for (const [key, places] of Object.entries(shorts)) if (query.has(key)) setShort(strategy, places, query.get(key));
  if (own) Object.assign(strategy, NO_RULES, rules);
  for (const [key, mode] of [["bm", "buyMode"], ["xm", "sellMode"]]) if (query.has(key)) strategy[mode] = query.get(key) === "any" ? "any" : "all";
  for (const [key, [name, least, most]] of Object.entries(RISK_KEYS)) strategy[name] = within(query.get(key), least, most) ?? 0;
  return { template, strategy, misread };
}

function accountIn(query) {
  const account = { ...DEFAULT_ACCOUNT };
  for (const [key, [name, least, most, empty]] of Object.entries(ACCOUNT_KEYS)) {
    if (!query.has(key)) continue;
    if (empty && query.get(key) === "") account[name] = null;
    else account[name] = within(query.get(key), least, most) ?? account[name];
  }
  for (const [key, name] of Object.entries(SWITCHES)) if (query.has(key)) account[name] = query.get(key) !== "0";
  return account;
}

/** The dates of a test in place of its period: both, one before the other, or none. */
function rangeIn(query) {
  const from = query.get("from"), to = query.get("to");
  return isIsoDay(from) && isIsoDay(to) && from < to ? { from, to } : null;
}
const CAME = "chart";

/**
 * The page's settings from location.search: { ticker, mode: "backtest" | "sim", from (the chart
 * the reader came from: `from=chart`, or `src=chart` beside dates), interval, period, range (own
 * dates, `from` and `to`; they win over `per`, and wrong ones leave the usual period), template (null for rules of one's own), strategy, account, indicators }.
 * `account.dividendTaxPct` is undefined where the link does not name it: the site's
 * setting applies then; null is a tax left empty on purpose. `misread`: the address names
 * a strategy or rules that are not known; with nothing of them read, the first template is there.
 */
export function readAddress(search) {
  const query = new URLSearchParams(search);
  const ticker = (query.get("t") || "").toUpperCase();
  const interval = Object.hasOwn(DEFAULT_PERIOD, query.get("iv") || "") ? query.get("iv") : "D";
  const range = rangeIn(query), dated = query.has("to") || (query.has("from") && query.get("from") !== CAME);
  return {
    ticker: /^[A-Z0-9_.-]{1,20}$/.test(ticker) ? ticker : null,
    mode: query.get("mode") === "sim" ? "sim" : "backtest", from: [query.get("from"), query.get("src")].includes(CAME) ? CAME : null,
    interval, period: periodFor(interval, dated ? null : query.get("per")), range, ...strategyIn(query), account: accountIn(query),
    indicators: query.has("ind") ? SHOWN.filter((id) => query.get("ind").split(",").includes(id)) : [...DEFAULT_INDICATORS],
  };
}

// ---- writing

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rulesOf = ({ buy, sell, buyMode, sellMode }) => ({ buy, sell, buyMode, sellMode });

/** The template's id and short numbers when they say all there is to the rules, else the rules in full. */
function strategyOut(query, { template, strategy }) {
  const plain = template && templateStrategy(template);
  if (template) query.append("s", template);
  if (plain && !same(rulesOf(plain), rulesOf(strategy))) {
    const shorts = [];
    for (const [key, places] of Object.entries(SHORT[template] || {})) {
      const value = operandAt(strategy, places[0])?.params?.[places[0][3]];
      if (value === undefined || value === operandAt(plain, places[0]).params[places[0][3]]) continue;
      setShort(plain, places, String(value));
      shorts.push([key, value]);
    }
    if (same(rulesOf(plain), rulesOf(strategy))) { for (const [key, value] of shorts) query.append(key, value); return; }
  }
  if (plain && same(rulesOf(plain), rulesOf(strategy))) return;
  if (!strategy.buy.length && !strategy.sell.length) { query.append("b", ""); return; }
  for (const rule of strategy.buy) query.append("b", ruleOut(rule));
  for (const rule of strategy.sell) query.append("x", ruleOut(rule));
  if (strategy.buyMode === "any") query.append("bm", "any");
  if (strategy.sellMode === "any") query.append("xm", "any");
}

/** The address of a state of readAddress, beginning with «?». */
export function writeAddress(state) {
  const query = new URLSearchParams();
  if (state.mode === "sim") query.append("mode", "sim");
  if (state.ticker) query.append("t", state.ticker);
  strategyOut(query, state);
  if (state.interval !== "D") query.append("iv", state.interval);
  if (state.range) { query.append("from", state.range.from); query.append("to", state.range.to); }
  else if (state.period !== DEFAULT_PERIOD[state.interval]) query.append("per", state.period);
  for (const [key, [name]] of Object.entries(RISK_KEYS)) if (state.strategy[name]) query.append(key, state.strategy[name]);
  for (const [key, [name]] of Object.entries(ACCOUNT_KEYS)) {
    const value = state.account[name];
    if (value !== undefined && value !== DEFAULT_ACCOUNT[name]) query.append(key, value ?? "");
  }
  for (const [key, name] of Object.entries(SWITCHES)) if (!state.account[name]) query.append(key, "0");
  if (!same(state.indicators, DEFAULT_INDICATORS)) query.append("ind", state.indicators.join(","));
  if (state.from) query.append(state.range ? "src" : "from", state.from);
  const text = query.toString().replaceAll("%2C", ",");
  return text && `?${text}`;
}
