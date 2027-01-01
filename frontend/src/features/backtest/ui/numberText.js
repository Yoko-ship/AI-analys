/** «10 000», «0,5» and «0.5» as numbers; null for an empty field, NaN for what is not a number (yet). */
export function parseNumber(text) {
  const clean = String(text ?? "").replace(/\s/g, "").replace(",", ".");
  if (!clean) return null;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(clean) ? Number(clean) : NaN;
}

const HALF_TYPED = /^-?[.,]?$/;
const SAID = {
  ru: { number: "Введите число", range: (whole, min, max) => `${whole ? "Целое число" : "Число"} от ${min} до ${max}`, between: (min, max) => `от ${min} до ${max}`, empty: " или пусто", goesOn: (value) => ` В расчёте остаётся ${value}.`, unset: " В расчёте: не задано." },
  uz: { number: "Son kiriting", range: (whole, min, max) => `${min} dan ${max} gacha ${whole ? "butun son" : "son"}`, between: (min, max) => `${min} dan ${max} gacha`, empty: " yoki bo‘sh", goesOn: (value) => ` Hisobda ${value} qoladi.`, unset: " Hisobda: berilmagan." },
  en: { number: "Enter a number", range: (whole, min, max) => `${whole ? "A whole number" : "A number"} from ${min} to ${max}`, between: (min, max) => `from ${min} to ${max}`, empty: " or empty", goesOn: (value) => ` The calculation keeps ${value}.`, unset: " In the calculation: not set." },
};
// No limit anyone would meet: the field takes any number.
const ANY = 1e12;

/**
 * What is wrong with what is typed: "number" (it is none), "low", "high", "whole" (a part where only whole
 * ones go), or null. `left`: as in fieldProblem.
 */
export function faultOf(text, { min, max, whole = false, optional = false }, left) {
  const number = parseNumber(text), lowest = optional ? Math.min(0, min ?? 0) : min;
  // An empty field takes its number back when it is left.
  if (number === null) return null;
  const fault = Number.isNaN(number) ? "number" : number < (lowest ?? -Infinity) ? "low" : number > (max ?? Infinity) ? "high" : whole && !Number.isInteger(number) ? "whole" : null;
  const clean = String(text ?? "").replace(/\s/g, "");
  const typing = (HALF_TYPED.test(clean) && !(clean.startsWith("-") && lowest >= 0)) || (number > 0 && number < lowest);
  return !left && typing ? null : fault;
}

/**
 * Why what is typed cannot be used, with what can, or null. `left`: the field has been left,
 * so a number half typed («1» of «1 000») is not one any more. `kept`: the last good value is
 * still what counts, and that is said. `name`: said short, as «Комиссия: от 0 до 10».
 */
export function fieldProblem(text, { min, max, whole = false, optional = false, value, lang, kept = true, name = null }, left) {
  if (!faultOf(text, { min, max, whole, optional }, left)) return null;
  const say = SAID[lang] || SAID.ru, shown = (one) => numberText(one, lang, { grouped: true });
  if (name) return `${name}: ${say.between(shown(optional ? min || 0 : min), shown(max))}`;
  const range = min <= -ANY && max >= ANY ? say.number : say.range(whole, shown(optional ? min || 0 : min), shown(max));
  return `${range}${optional ? say.empty : ""}.${kept ? (optional && !value) || value == null ? say.unset : say.goesOn(shown(value)) : ""}`;
}

/** How a number stands in a field nobody is typing in. */
export function numberText(value, lang, { optional = false, grouped = false } = {}) {
  if (value == null || (optional && !value)) return "";
  const [whole, part] = String(value).split(".");
  const shown = grouped ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0") : whole;
  return part ? `${shown}${lang === "en" ? "." : ","}${part}` : shown;
}
