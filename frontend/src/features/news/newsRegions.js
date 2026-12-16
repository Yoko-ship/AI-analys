import { dayMonth } from "../../lib/dayMonth.js";
import { plural } from "../../lib/plural.js";
// The region and the period a reader picked on the general news tab.
// The same codes as news_regions.py on the server.
export const REGION_CODES = ["an", "bu", "fe", "ji", "kk", "na", "nm", "qa", "sa", "si", "su", "tc", "tr", "xo"];
export const REGION_NAMES = {
  ru: {
    an: "Андижанская область", bu: "Бухарская область", fe: "Ферганская область", ji: "Джизакская область",
    kk: "Каракалпакстан", na: "Навоийская область", nm: "Наманганская область", qa: "Кашкадарьинская область",
    sa: "Самаркандская область", si: "Сырдарьинская область", su: "Сурхандарьинская область", tc: "Город Ташкент",
    tr: "Ташкентская область", xo: "Хорезмская область",
  },
  uz: {
    an: "Andijon viloyati", bu: "Buxoro viloyati", fe: "Farg‘ona viloyati", ji: "Jizzax viloyati",
    kk: "Qoraqalpog‘iston", na: "Navoiy viloyati", nm: "Namangan viloyati", qa: "Qashqadaryo viloyati",
    sa: "Samarqand viloyati", si: "Sirdaryo viloyati", su: "Surxondaryo viloyati", tc: "Toshkent shahri",
    tr: "Toshkent viloyati", xo: "Xorazm viloyati",
  },
  en: {
    an: "Andijan Region", bu: "Bukhara Region", fe: "Fergana Region", ji: "Jizzakh Region",
    kk: "Karakalpakstan", na: "Navoi Region", nm: "Namangan Region", qa: "Kashkadarya Region",
    sa: "Samarkand Region", si: "Syrdarya Region", su: "Surkhandarya Region", tc: "Tashkent City",
    tr: "Tashkent Region", xo: "Khorezm Region",
  },
};
/** As the map has room for them: the place itself, without «область». */
export const REGION_SHORT = {
  ru: { an: "Андижан", bu: "Бухара", fe: "Фергана", ji: "Джизак", kk: "Каракалпакстан", na: "Навои", nm: "Наманган", qa: "Кашкадарья", sa: "Самарканд", si: "Сырдарья", su: "Сурхандарья", tc: "г. Ташкент", tr: "Ташкентская обл.", xo: "Хорезм" },
  uz: { an: "Andijon", bu: "Buxoro", fe: "Farg‘ona", ji: "Jizzax", kk: "Qoraqalpog‘iston", na: "Navoiy", nm: "Namangan", qa: "Qashqadaryo", sa: "Samarqand", si: "Sirdaryo", su: "Surxondaryo", tc: "Toshkent sh.", tr: "Toshkent vil.", xo: "Xorazm" },
  en: { an: "Andijan", bu: "Bukhara", fe: "Fergana", ji: "Jizzakh", kk: "Karakalpakstan", na: "Navoi", nm: "Namangan", qa: "Kashkadarya", sa: "Samarkand", si: "Syrdarya", su: "Surkhandarya", tc: "Tashkent", tr: "Tashkent Reg.", xo: "Khorezm" },
};
export const NEWS_PERIODS = [7, 30, 90];
export const DEFAULT_PERIOD = 30;
/** What an empty region offers next; the longest period has nothing after it. */
export const nextPeriod = days => NEWS_PERIODS.find(value => value > days) ?? null;

/** «16 ноября — 15 декабря», from the days the server counted. */
export function periodDates(period, language) {
  if (!period) return "";
  const year = period.start.slice(0, 4) !== period.end.slice(0, 4);
  return [period.start, period.end].map(day => dayMonth(day, language, { year })).join(" — ");
}

/** The news page's query string: one writer for every choice the page keeps there. */
export function newsQuery({ tab, instrument, region, days, date, corporate = [], event, stream }) {
  const params = new URLSearchParams();
  if (tab !== "general") params.set("tab", tab);
  // Each filter belongs to one tab: the instrument to issuer news, the rest to general news.
  if (tab === "corporate" && instrument !== "all") params.set("instrument", instrument);
  if (tab === "corporate") for (const [name, value] of corporate) params.set(name, value);
  if (tab === "corporate" && event) params.set("event", event);
  if (tab === "calendar" && date) params.set("date", date);
  if (tab === "general" && region) params.set("region", region);
  if (tab === "general" && days !== DEFAULT_PERIOD) params.set("days", String(days));
  if (tab === "general") for (const name of ["topic", "tone"]) if (stream?.[name]) params.set(name, stream[name]);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** «4 материала», or «60 из 412 материалов» when the page lists only part of the period's stories. */
export function storyCount(listed, total, language) {
  const part = total > listed;
  if (language === "en") return `${part ? `${listed} of ${total}` : listed} ${(part ? total : listed) === 1 ? "story" : "stories"}`;
  if (language === "uz") return `${part ? `${total} tadan ${listed}` : listed} material`;
  // After «из» the noun is in the genitive: «из 301 материала», «из 304 материалов».
  return part ? `${listed} из ${total} ${plural(total, "материала", "материалов", "материалов")}`
    : `${listed} ${plural(listed, "материал", "материала", "материалов")}`;
}
