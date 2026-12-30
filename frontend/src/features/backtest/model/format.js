// How the backtest writes its figures and dates in the reader's language.
import { formatChangePercent, formatRatio } from "../../../lib/numberFormat.js";
import { plural } from "../../../lib/plural.js";

const SCALES = [
  [1e12, { ru: "трлн", uz: "trln", en: "T" }], [1e9, { ru: "млрд", uz: "mlrd", en: "B" }],
  [1e6, { ru: "млн", uz: "mln", en: "M" }], [1e3, { ru: "тыс", uz: "ming", en: "K" }],
];
const SHARES = { ru: "шт", uz: "dona", en: "sh" };
export const CURRENCY = { ru: "сум", uz: "so‘m", en: "UZS" };

export const plain = (value, lang, digits = 2) => (Number.isFinite(value) ? formatRatio(value, digits, lang) : "—");

/** A price under one sum has four decimals: on the page and in its files alike. */
export const priceDigits = (value) => (Math.abs(value) < 1 ? 4 : 2);
export const priceText = (value, lang) => plain(value, lang, priceDigits(value));

/** «10 млн», «44,6 млн», «950»: a sum, or a count of shares, short enough for a label. */
export function amount(value, lang, digits = 1) {
  if (!Number.isFinite(value)) return "—";
  // Rounded first: 999 960 is «1 млн», not «1000 тыс».
  const scale = SCALES.find(([size]) => Number((Math.abs(value) / size).toFixed(digits)) >= 1);
  return scale ? `${plain(value / scale[0], lang, digits)}\u00a0${scale[1][lang]}` : plain(value, lang, 0);
}

export const money = (value, lang) => `${plain(value, lang, 0)}\u00a0${CURRENCY[lang]}`;
export const signedMoney = (value, lang) => `${value > 0 ? "+" : ""}${plain(value, lang, 0)}`;
export const shares = (value, lang) => `${amount(value, lang)}\u00a0${SHARES[lang]}`;
export const percent = (value, lang, digits = 1) => formatChangePercent(value, lang, digits);
/** A result in a headline: one that rounds to nothing is written finer, so that «loses 0%» is never said. */
export const result = (value, lang) => percent(value, lang, value && Math.abs(value) < 0.05 ? 2 : 1);
/** The same without its sign, after a word that already says which way: «потеряла 8%». */
export const size = (value, lang) => result(Math.abs(value), lang).replace(/^\+/, "");
export const share = (value, lang, digits = 0) => (Number.isFinite(value) ? `${plain(value, lang, digits)}%` : "—");

const UZ_SHORT = ["yan.", "fev.", "mart", "apr.", "may", "iyun", "iyul", "avg.", "sen.", "okt.", "noy.", "dek."];
const two = (value) => String(value).padStart(2, "0");

/** «18 дек. 26 г.», with the time on candles within the day. `time` is the exchange's hour read as UTC. */
export function dateText(time, lang, { hours = false, year = "2-digit" } = {}) {
  if (!Number.isFinite(time)) return "—";
  const date = new Date(time * 1000);
  const clock = hours ? `, ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}` : "";
  if (lang === "uz") return `${date.getUTCDate()} ${UZ_SHORT[date.getUTCMonth()]} ${year === "2-digit" ? two(date.getUTCFullYear() % 100) : date.getUTCFullYear()}${clock}`;
  return date.toLocaleDateString(lang === "en" ? "en-GB" : "ru-RU", { timeZone: "UTC", day: "numeric", month: "short", year }) + clock;
}

/**
 * Dates under a chart and at its crosshair, for LwCanvas. Uzbek only: browsers carry no
 * Uzbek month names, and the chart would write Russian ones. As in the other languages, a
 * new year is named by its number, a new month by its name and other candles by their day.
 */
export function chartAxis(times, lang, { hours = false } = {}) {
  if (lang !== "uz") return null;
  const names = new Map(), month = (date) => UZ_SHORT[date.getUTCMonth()];
  let before = null;
  for (const time of times) {
    const date = new Date(time * 1000), day = `${date.getUTCDate()} ${month(date)}`;
    const same = (from) => before && before.toISOString().slice(0, from) === date.toISOString().slice(0, from);
    names.set(time, !before ? day : !same(4) ? String(date.getUTCFullYear()) : !same(7) ? month(date) : !hours || !same(10) ? day : `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`);
    before = date;
  }
  return { tick: (time) => names.get(time) ?? null, title: (time) => dateText(time, lang, { hours, year: "numeric" }) };
}

/** «24.12.2026», for a day of the calendar. */
export const dayText = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") : "—");
export const timeOf = (iso) => Date.parse(iso.length > 10 ? `${iso}Z` : `${iso}T00:00:00Z`) / 1000;

const UNITS = { ru: ["мин", "ч", "дн."], uz: ["daq", "soat", "kun"], en: ["min", "h", "d"] };
export function duration(seconds, lang) {
  if (!Number.isFinite(seconds)) return "—";
  const [value, unit] = seconds < 3600 ? [seconds / 60, 0] : seconds < 86400 ? [seconds / 3600, 1] : [seconds / 86400, 2];
  return `${plain(value, lang, unit === 1 ? 1 : 0)}\u00a0${UNITS[lang][unit]}`;
}

/** Forms are [one, few, many] in Russian, [one, many] in English and a single word in Uzbek. */
export const counted = (count, forms, lang) => (lang === "ru" ? plural(count, ...forms) : lang === "en" ? forms[count === 1 ? 0 : 1] : forms);
