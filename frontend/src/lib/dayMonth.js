// Chrome has no Uzbek month or weekday names and prints «M11 16», so Uzbek is written out here.
export const UZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
export const UZ_MONTHS_SHORT = ["yan", "fev", "mart", "apr", "may", "iyun", "iyul", "avg", "sen", "okt", "noy", "dek"];
export const UZ_WEEKDAYS = ["yakshanba", "dushanba", "seshanba", "chorshanba", "payshanba", "juma", "shanba"];

/** An Uzbek date with the parts an Intl options object asks for: «chorshanba, 2026-yil 16-dekabr». */
export function uzbekDay(day, { weekday, day: number, month, year } = {}) {
  const [y, m, d] = day.slice(0, 10).split("-").map(Number);
  const name = (month === "short" ? UZ_MONTHS_SHORT : UZ_MONTHS)[m - 1];
  const date = [year && `${y}-yil`, month ? number ? `${d}-${name}` : name : number && d].filter(Boolean).join(" ");
  const named = weekday && UZ_WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return [named, date].filter(Boolean).join(", ");
}

/** A «YYYY-MM-DD» day as a reader says it: 16 ноября, 16 November, 16-noyabr. */
export function dayMonth(day, language, { year = false } = {}) {
  if (language === "uz") return uzbekDay(day, { day: true, month: "long", year });
  return new Date(`${day}T12:00:00`).toLocaleDateString(language === "en" ? "en-GB" : "ru-RU",
    { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}) });
}

const TICKS = { year: { year: "numeric" }, month: { month: "short" }, day: { day: "numeric", month: "short" }, time: { hour: "2-digit", minute: "2-digit" } };
const chartLocale = (lang) => (lang === "en" ? "en-US" : "ru-RU");

/** A date under a chart; the exchange's clock is written as UTC there. `kind`: year, month, day or time. */
export function chartTick(date, lang, kind) {
  if (lang === "uz" && (kind === "month" || kind === "day")) return uzbekDay(date.toISOString(), { month: "short", day: kind === "day" });
  return date.toLocaleString(chartLocale(lang), { timeZone: "UTC", ...TICKS[kind] });
}

/** The date at a chart's crosshair. */
export function chartDay(date, lang, { hours = false } = {}) {
  if (lang === "uz") return `${uzbekDay(date.toISOString(), { day: true, month: "short", year: true })}${hours ? `, ${chartTick(date, lang, "time")}` : ""}`;
  return date.toLocaleString(chartLocale(lang), { timeZone: "UTC", year: "numeric", ...TICKS.day, ...(hours ? TICKS.time : {}) });
}
