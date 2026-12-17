import { safeNumber } from "./numbers.js";

export { safeNumber };

function locale(language) {
  return language === "en" ? "en-US" : language === "uz" ? "uz-Latn-UZ" : "ru-RU";
}

// The table formats thousands of values with a handful of display settings.
// Reuse Intl's locale machinery while keeping each precision/notation separate.
const formatters = new Map();
function numberFormatter(language, options) {
  const name = locale(language);
  const key = JSON.stringify([name, options]);
  if (!formatters.has(key)) {
    const formatter = new Intl.NumberFormat(name, options);
    if (formatters.size >= 64) formatters.delete(formatters.keys().next().value);
    formatters.set(key, formatter);
  }
  return formatters.get(key);
}

export function formatCompactNumber(value, language, digits = 1) {
  const number = safeNumber(value);
  if (number === null) return "—";
  return numberFormatter(language, {
    notation: Math.abs(number) >= 1000 ? "compact" : "standard",
    maximumFractionDigits: digits,
  }).format(number);
}

export function formatSignedPercent(value, digits = 1) {
  const number = safeNumber(value);
  if (number === null) return "—";
  const fixed = Number(number.toFixed(digits));
  return `${fixed > 0 ? "+" : ""}${fixed}%`;
}

export function formatRatio(value, digits = 2, language = "ru") {
  const number = safeNumber(value);
  if (number === null) return "—";
  return numberFormatter(language, { maximumFractionDigits: digits }).format(number);
}

/** The input is already in billions. Keep two significant digits below one billion. */
export function formatBillionAmount(value, language) {
  const number = safeNumber(value);
  if (number === null) return "—";
  const precision = Math.abs(number) < 1 ? { maximumSignificantDigits: 2 } : { maximumFractionDigits: 2 };
  return numberFormatter(language, precision).format(number);
}

export function formatMarketNumber(value, language, digits = 2) {
  const number = safeNumber(value);
  if (number === null) return "—";
  return numberFormatter(language, {
    minimumFractionDigits: Math.abs(number) < 10 ? 2 : 0,
    maximumFractionDigits: digits,
  }).format(number);
}

export function signedFixed(value, digits = 2) {
  const number = safeNumber(value);
  if (number === null) return "—";
  const rounded = Number(number.toFixed(digits)) + 0; // Normalize negative zero.
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(digits)}`;
}

// Rounded to what will be printed BEFORE the sign is chosen: −0,0001 % is
// printed as 0, and a sign on it read «−0%» (URTS's −0,02 сум, PLST over a week).
function settled(number, digits) {
  return Number(number.toFixed(digits)) + 0; // + 0 turns −0 into 0
}

/** A percent change in the reader's locale — «+1,69%», «-3,22%», «0%». Every
 * screen writes a change this way; architecture.test.js keeps it so. */
export function formatChangePercent(value, language, digits = 2) {
  const number = safeNumber(value);
  if (number === null) return "—";
  const r = settled(number, digits);
  return `${r > 0 ? "+" : ""}${formatRatio(r, digits, language)}%`;
}

/** The same move in money — «+2 229,02», «-1 699». */
export function formatChangeAmount(value, language) {
  const number = safeNumber(value);
  if (number === null) return "—";
  const r = settled(number, 2);
  return `${r > 0 ? "+" : ""}${formatMarketNumber(r, language)}`;
}

/** A session move on one line — «-1 699 · -5,16%» — so the company header cannot
 * print the same move in another notation than the board. */
export function formatMarketChange(value, percent, language) {
  if (safeNumber(value) === null || safeNumber(percent) === null) return "—";
  return `${formatChangeAmount(value, language)} · ${formatChangePercent(percent, language)}`;
}
