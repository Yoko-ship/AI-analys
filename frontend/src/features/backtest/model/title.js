// What stands on the button of the strategies: its name with the numbers it is set to.
import { TEMPLATES } from "../../../lib/backtest/templates.js";
import { strategyName } from "./state.js";
import { template } from "./strategy.js";

const NUMBERS = {
  sma: ({ buy: [rule] }) => [rule.left.params.n, rule.right.params.n], golden: ({ buy: [rule] }) => [rule.left.params.n, rule.right.params.n],
  don: ({ buy: [rule], sell: [out] }) => [rule.right.params.n, out.right.params.n], macd: ({ buy: [{ right: { params } }] }) => [params.f, params.s, params.g],
  rsi: ({ buy: [rule] }) => [rule.left.params.n], stk: ({ buy: [rule] }) => [rule.left.params.n],
};
const shape = ({ buy, sell, hold }) => JSON.stringify([buy, sell].map((rules) => rules.map(({ left, op, right }) => [left.id, op, right.id]).concat(Boolean(hold))));
const lengths = (operand) => Object.values(operand.params || {});
/** Both sides of a trade are set alike, as in the ready strategy: only then it is still the same one with other numbers. */
const even = ({ buy: [a], sell: [b] }) => JSON.stringify([lengths(a.left), lengths(a.right)]) === JSON.stringify([lengths(b.left), lengths(b.right)]);

/** «Пересечение SMA 10 / 30»; the reader's own name, or «Свои правила», as it is. */
export function strategyTitle(state, saved, lang) {
  const { strategy, template: ready } = state, name = strategyName(state, saved, lang);
  if (ready) return NUMBERS[ready] ? `${name} ${NUMBERS[ready](strategy).join(" / ")}` : name;
  if (saved.some((one) => one.id === state.loaded && one.name === name)) return name;
  const like = TEMPLATES.find(({ id, strategy: plain }) => NUMBERS[id] && shape(plain) === shape(strategy));
  return like && (like.id === "don" || even(strategy)) ? `${template(like.id).name[lang]} ${NUMBERS[like.id](strategy).join(" / ")}` : name;
}
