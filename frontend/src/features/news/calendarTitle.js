// How the calendar names a week, a month and a period.
import { uzbekDay } from "../../lib/dayMonth.js";
import { addDays, daysBetween, formatDay } from "./calendarEvents.js";

const tidy = text => text.replace(/\sг\.$/, "");
const upper = text => text.charAt(0).toUpperCase() + text.slice(1);

export const monthTitle = (month, { locale }) => upper(tidy(formatDay(month, locale, { month: "long", year: "numeric" })));

/** «14 – 20 дек.», «28 дек. – 3 янв.»; a year that is not this one is named. */
export function periodTitle(from, to, { locale, lang, today }) {
  const near = [from, to].some(day => day.slice(0, 4) === today.slice(0, 4)) && daysBetween(from, to) < 330, year = near ? {} : { year: "numeric" };
  const end = tidy(formatDay(to, locale, { day: "numeric", month: "short", ...year }));
  if (from === to) return end;
  const start = from.slice(0, 7) === to.slice(0, 7) && lang !== "uz" ? String(Number(from.slice(8))) : tidy(formatDay(from, locale, { day: "numeric", month: "short", ...(from.slice(0, 4) === to.slice(0, 4) ? {} : year) }));
  return `${start} – ${end}`;
}
export const weekTitle = (monday, ctx) => periodTitle(monday, addDays(monday, 6), ctx);

/** The month as it is read after a number: «30 декабря», not «30 декабрь». */
export const monthOf = (day, lang, locale) => lang === "uz" ? uzbekDay(day, { month: "long" })
  : formatDay(day, locale, { day: "numeric", month: "long" }).replace(/\d+\s*/, "").trim();
