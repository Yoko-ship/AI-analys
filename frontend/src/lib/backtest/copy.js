// Words of the backtest in Russian, Uzbek and English, and numbers inside them.
import { plural } from "../plural.js";

export const copy = (ru, uz, en) => ({ ru, uz, en });

export const say = (text, lang) => text?.[lang] ?? text?.ru ?? "";

/** «2,5» in Russian and Uzbek, «2.5» in English; thousands are spaced. */
export function numberText(value, lang, digits = 2) {
  const [whole, fraction = ""] = String(Number(Number(value).toFixed(digits))).split(".");
  const spaced = whole.replace(/\B(?=(\d{3})+(?!\d))/g, lang === "en" ? "," : " ");
  return fraction ? `${spaced}${lang === "en" ? "." : ","}${fraction}` : spaced;
}

const UNITS = {
  day: [["день", "дня", "дней"], "kun", ["day", "days"]],
  week: [["неделя", "недели", "недель"], "hafta", ["week", "weeks"]],
  month: [["месяц", "месяца", "месяцев"], "oy", ["month", "months"]],
  candle: [["свеча", "свечи", "свечей"], "sham", ["candle", "candles"]],
};

/** «17 дней», «17 kun», «17 days». */
export function countText(count, unit = "day") {
  const [ru, uz, en] = UNITS[unit];
  return copy(`${numberText(count, "ru", 0)} ${plural(count, ...ru)}`, `${numberText(count, "uz", 0)} ${uz}`,
    `${numberText(count, "en", 0)} ${en[count === 1 ? 0 : 1]}`);
}

export const unitOf = (interval) => ({ D: "day", W: "week", M: "month" }[interval] || "candle");
