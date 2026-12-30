// The grid of «Оптимизация»: the colour of a cell and the names of its axes.
import { numberText } from "../ui/numberText.js";

const AT_MOST = { profitFactor: 10 };        // no losing trade makes the factor endless
const NEUTRAL = { profitFactor: 1 };
const DEEPEST = 62, FAINTEST = 12;            // percent of the colour in a cell

/** The colour of a cell: greener the further over the neutral value, redder the further under, none without trades. */
export function cellTint(value, values, goal, trades) {
  if (trades === 0) return "var(--surface-2)";
  const kept = (one) => Math.min(one, AT_MOST[goal] ?? Infinity), neutral = NEUTRAL[goal] || 0;
  const good = kept(value) >= neutral, edge = good ? Math.max(...values.map(kept)) : Math.min(...values.map(kept));
  const part = edge === neutral ? 0 : (kept(value) - neutral) / (edge - neutral);
  return `color-mix(in srgb, var(--${good ? "success" : "danger"}) ${(FAINTEST + (DEEPEST - FAINTEST) * part).toFixed(0)}%, var(--panel))`;
}

/** The highest cell among those that traded; null where none did. */
export const bestCell = (cells) => cells.filter((cell) => cell.trades > 0).reduce((best, cell) => (!best || cell.value > best.value ? cell : best), null);

/** «Покупка: SMA — период» may be said of both averages of a rule: such are told apart by their values. */
export function named(list, textOf, lang) {
  const texts = list.map(textOf);
  return list.map(({ id, value }, i) => ({ id, text: texts.filter((text) => text === texts[i]).length > 1 ? `${texts[i]} (${numberText(value, lang)})` : texts[i] }));
}
