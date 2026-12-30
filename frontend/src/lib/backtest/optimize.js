// The grid of «Оптимизация» (§6а): one backtest for each pair of values around the current ones.
import { intervalMinutes } from "../chartIntervals.js";
import { copy, numberText, say } from "./copy.js";
import { simulate } from "./engine.js";
import { INDICATORS, OPERATORS, operandText } from "./indicators.js";
import { statistics } from "./stats.js";

export const GOALS = {
  netPct: copy("Чистая прибыль, %", "Sof foyda, %", "Net profit, %"),
  profitFactor: copy("Фактор прибыли", "Foyda omili", "Profit factor"),
  calmar: copy("Прибыль к просадке", "Foydaning pasayishga nisbati", "Profit to drawdown"),
  sharpe: copy("Коэффициент Шарпа", "Sharp koeffitsiyenti", "Sharpe ratio"),
};

const SIDES = { buy: copy("Покупка", "Sotib olish", "Buy"), sell: copy("Продажа", "Sotish", "Sell") };
const RISKS = {
  stop: { text: copy("Стоп-лосс, %", "Stop-loss, %", "Stop loss, %"), range: [0, 2, 4, 6, 8, 10, 12, 15] },
  take: { text: copy("Тейк-профит, %", "Teyk-profit, %", "Take profit, %"), range: [0, 5, 10, 15, 20, 30, 40, 60] },
  maxHold: { text: copy("Держать до, дней", "Ushlab turish, kun", "Hold up to, days"), range: [0, 5, 10, 20, 30, 45, 60, 90] },
  partGain: { text: copy("Частичная фиксация: при росте, %", "Qisman sotish: o‘sish, %", "Partial take: at a gain of, %"), range: [0, 5, 8, 10, 15, 20, 30, 40] },
  partPct: { text: copy("Частичная фиксация: продать, %", "Qisman sotish: ulush, %", "Partial take: sell, %"), range: [0, 20, 30, 40, 50, 60, 70, 80] },
};
const HOLD_CANDLES = copy("Держать до, свечей", "Ushlab turish, sham", "Hold up to, candles");
const LANGS = ["ru", "uz", "en"];
const inEach = (write) => copy(...LANGS.map(write));

function ruleParameters(strategy) {
  return ["buy", "sell"].flatMap((side) => (strategy[side] || []).flatMap((rule, index) => ["left", "right"].flatMap((where) => {
    const operand = rule[where];
    const id = `${side}.${index}.${where}`;
    if (operand.id === "num") {
      return [{ id: `${id}.value`, value: operand.value, number: true,
        text: inEach((lang) => `${say(SIDES[side], lang)}: ${operandText(rule.left, lang)} ${say(OPERATORS[rule.op], lang)} … (${say(copy("число", "son", "number"), lang)})`) }];
    }
    return INDICATORS[operand.id].params.map(({ key, name, min, max, step }) => ({ id: `${id}.${key}`, value: operand.params[key], min, max, step,
      text: inEach((lang) => `${say(SIDES[side], lang)}: ${say(INDICATORS[operand.id].short, lang)} — ${say(name, lang)}`) }));
  })));
}

const CONDITION = copy("условие", "shart", "condition");
const PLACES = { left: copy("слева", "chapda", "left"), right: copy("справа", "o‘ngda", "right") };

/** What tells one parameter from another of the same text: its value, then its condition, then its side of it. */
function details({ id, value }, lang) {
  const [, index, where] = id.split(".");
  return [numberText(value, lang), `${say(CONDITION, lang)} ${Number(index) + 1}`, say(PLACES[where], lang)];
}

/** Adds to equal texts as many details as it takes for each to be the only one. */
function distinct(list) {
  const textsIn = (lang) => {
    let texts = list.map(({ text }) => text[lang]);
    for (let count = 1; count <= 3; count += 1) {
      const now = texts;
      texts = now.map((text, i) => (now.indexOf(text) === now.lastIndexOf(text) ? text : `${list[i].text[lang]} (${details(list[i], lang).slice(0, count).join(", ")})`));
    }
    return texts;
  };
  const texts = Object.fromEntries(LANGS.map((lang) => [lang, textsIn(lang)]));
  return list.map((one, i) => ({ ...one, text: inEach((lang) => texts[lang][i]) }));
}

/** What can be searched in a strategy on an interval: [{ id, text, value, … }], no two texts alike. */
export const parameters = (strategy, interval = "D") => distinct([...ruleParameters(strategy), ...Object.entries(RISKS).map(([id, { text }]) => (
  { id, text: id === "maxHold" && intervalMinutes(interval) ? HOLD_CANDLES : text, value: strategy[id] || 0, risk: true }))]);

const GRID = 8;
const LEVELS = [10, 20, 25, 30, 35, 40, 50, 60, 65, 70, 75, 80, 90];

/** The value nearest to the current one gives way to it, so the current settings are a cell of the grid. */
function around(values, current) {
  if (values.includes(current)) return values;
  const nearest = values.reduce((best, value) => (Math.abs(value - current) < Math.abs(best - current) ? value : best));
  return values.map((value) => (value === nearest ? current : value)).sort((a, b) => a - b);
}

function numbersNear(value) {
  if (value >= 10 && value <= 90) {
    const from = Math.max(0, Math.min(LEVELS.length - GRID, LEVELS.findIndex((level) => level >= value) - GRID / 2));
    return LEVELS.slice(from, from + GRID);
  }
  return value ? [0.5, 0.75, 1, 1.25, 1.5, 2].map((share) => Number((value * share).toFixed(2))) : [-20, -10, -5, 0, 5, 10, 20, 30];
}

function lengthsNear({ value, min, max, step }) {
  const from = Math.max(min, value * 0.4);
  const to = Math.min(max, value * 2.2);
  return Array.from({ length: GRID }, (_, i) => Number((Math.floor((from + ((to - from) * i) / (GRID - 1)) / step + 0.5) * step).toFixed(2)));
}

/** Up to eight values of a parameter, the current one among them. */
export function rangeFor(parameter) {
  const values = parameter.risk ? RISKS[parameter.id].range : parameter.number ? numbersNear(parameter.value) : lengthsNear(parameter);
  return [...new Set(around([...new Set(values)].sort((a, b) => a - b), parameter.value))];
}

/** A copy of the strategy with one parameter changed. */
export function applyParameter(strategy, id, value) {
  const changed = structuredClone(strategy);
  const path = id.split(".");
  if (path.length === 1) return { ...changed, [id]: value };
  const [side, index, where, key] = path;
  const operand = changed[side][index][where];
  if (key === "value") operand.value = value;
  else operand.params[key] = value;
  return changed;
}

/**
 * { x, y, xs, ys, goal, cells: [{ x, y, value, netPct, maxDrawdownPct, trades, current }],
 * best } — `x` and `y` are parameter ids, `best` the cell with the highest goal.
 */
export function optimize({ x, y, goal = "netPct", ...input }) {
  const known = new Map(parameters(input.strategy).map((parameter) => [parameter.id, parameter]));
  if (x === y || !known.has(x) || !known.has(y)) return null;
  const xs = rangeFor(known.get(x));
  const ys = rangeFor(known.get(y));
  const cells = ys.flatMap((b) => xs.map((a) => {
    const strategy = applyParameter(applyParameter(input.strategy, x, a), y, b);
    const stats = statistics(simulate({ ...input, strategy }), { capital: input.account.capital, interval: input.set.interval });
    return { x: a, y: b, value: stats[goal], netPct: stats.netPct, maxDrawdownPct: stats.maxDrawdownPct, trades: stats.trades,
      current: a === known.get(x).value && b === known.get(y).value };
  }));
  return { x, y, xs, ys, goal, cells, best: cells.reduce((best, cell) => (cell.value > best.value ? cell : best)) };
}
