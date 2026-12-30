// A strategy as the reader sees it: what it is called and whether two are the same.
import { TEMPLATES } from "../../../lib/backtest/templates.js";
import { INDICATORS } from "../../../lib/backtest/indicators.js";
import { ru } from "../copy/ru.js";
import { uz } from "../copy/uz.js";
import { en } from "../copy/en.js";

export const COPY = { ru, uz, en };
export const RISK = ["stop", "take", "maxHold", "partPct", "partGain"];
export const NO_RISK = Object.fromEntries(RISK.map((key) => [key, 0]));
export const EMPTY = { buy: [], sell: [], buyMode: "all", sellMode: "all", hold: false, ...NO_RISK };

const side = (operand) => (operand.id === "num" ? [operand.value] : [operand.id, ...INDICATORS[operand.id].params.map(({ key }) => operand.params[key])]);
const rules = (list) => list.map(({ left, op, right }) => [side(left), op, side(right)]);
// «All» or «any» means nothing until there are two conditions.
const mode = (list, value) => (list.length > 1 ? value : "all");
const rulesKey = (one) => JSON.stringify([rules(one.buy), rules(one.sell), mode(one.buy, one.buyMode), mode(one.sell, one.sellMode), Boolean(one.hold)]);
const riskKey = (one) => JSON.stringify(RISK.map((key) => Number(one[key]) || 0));

export const sameRules = (a, b) => rulesKey(a) === rulesKey(b);
export const sameStrategy = (a, b) => sameRules(a, b) && riskKey(a) === riskKey(b);

/** The ready strategy these rules are, whatever the way they were put together. */
export const templateOf = (strategy) => TEMPLATES.find((template) => sameRules(template.strategy, strategy))?.id || null;
export const template = (id) => TEMPLATES.find((one) => one.id === id) || null;
export const templateName = (id, lang, size = "name") => template(id)?.[size][lang] || "";

export const tradesNothing = (strategy) => !strategy.hold && !strategy.buy.length;

/** The name put into the field of «Сохранить». */
export function suggestedName(state, saved, lang) {
  const loaded = saved.find((one) => one.id === state.loaded);
  if (loaded) return loaded.name;
  const copy = COPY[lang].save;
  if (state.from && !tradesNothing(state.strategy)) return copy.fromTemplate(templateName(state.from, lang));
  const taken = new Set(saved.map((one) => one.name));
  let number = saved.length + 1;
  while (taken.has(copy.numbered(number))) number += 1;
  return copy.numbered(number);
}
