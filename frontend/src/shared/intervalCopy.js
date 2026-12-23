// What both price charts say about bars within the day.
import { intradayDays, tashkentDay } from "../lib/chartIntervals.js";

const pick = (lang) => (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);

const dayName = (day, lang) => new Date(`${day}T00:00:00Z`).toLocaleDateString(
  lang === "en" ? "en-US" : lang === "uz" ? "uz-UZ" : "ru-RU",
  { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

// A daily candle is dated without a time.
const withinDay = (bar) => String(bar.date).includes("T");

const otherDaysNote = (lang) => pick(lang)("Остальные дни показаны дневными свечами.",
  "Qolgan kunlar kunlik shamlar bilan ko‘rsatilgan.", "The other days are shown as daily candles.");

const onlyDaysNote = (lang) => pick(lang)("График построен дневными свечами.",
  "Grafik kunlik shamlar bilan chizilgan.", "The chart is drawn with daily candles.");

/** What the bars at a minute interval are made of. `bars` are the ones drawn,
 * `market` how much of the whole market's minutes the site holds. */
export function minuteNote(since, lang, bars, market, minutes, range) {
  if (bars.length && !bars.some(withinDay)) return `${noBars(minutes, range, lang, market)} ${onlyDaysNote(lang)}`;
  return [(!bars.length || bars.some((bar) => withinDay(bar) && !bar.hourly)) && minutesNote(since, lang),
    bars.some((bar) => bar.hourly) && hourlyDaysNote(market, lang),
    bars.some((bar) => !withinDay(bar)) && otherDaysNote(lang)].filter(Boolean).join(" ");
}

function hourlyDaysNote(market, lang) {
  const t = pick(lang);
  const loading = market && !market.complete;
  return t(`Дни без минутных данных показаны часовыми свечами${loading ? "; минуты за прошлые сессии ещё загружаются" : ""}.`,
    `Daqiqalik ma’lumotlar bo‘lmagan kunlar soatlik shamlar bilan ko‘rsatilgan${loading ? "; o‘tgan sessiyalarning daqiqalari hali yuklanmoqda" : ""}.`,
    `Days without minute data are shown as hourly candles${loading ? "; minutes for past sessions are still being loaded" : ""}.`);
}

function minutesNote(since, lang) {
  const t = pick(lang);
  const day = since && dayName(since, lang);
  return day
    ? t(`Свечи собраны из отдельных сделок биржи; минутные данные по этой бумаге — с ${day}, минуты без сделок не рисуются.`,
        `Shamlar birjadagi alohida bitimlardan yig‘ilgan; bu qog‘oz bo‘yicha daqiqalik ma’lumotlar ${day} dan boshlanadi, bitimsiz daqiqalar chizilmaydi.`,
        `Candles are built from single trades on the exchange; minute data for this security starts on ${day}, and minutes without trades are not drawn.`)
    : t("Свечи собраны из отдельных сделок биржи; минуты без сделок не рисуются.",
        "Shamlar birjadagi alohida bitimlardan yig‘ilgan; bitimsiz daqiqalar chizilmaydi.",
        "Candles are built from single trades on the exchange; minutes without trades are not drawn.");
}

/** The same for hourly bars, where a day without them is a daily candle. */
export const hourlyNote = (bars, lang, range) => {
  const first = bars.find(withinDay);
  if (!first) return `${noBars(60, range, lang)} ${onlyDaysNote(lang)}`;
  const day = dayName(String(first.date).slice(0, 10), lang);
  const stored = pick(lang)(`Часовые бары — из ленты сделок биржи; хранятся с ${day}, раньше почасовых данных нет.`,
    `Soatlik barlar — birja bitimlar lentasidan; ${day} dan saqlanadi.`,
    `Hourly bars come from the exchange's trade feed, stored from ${day}; nothing hourly exists before that.`);
  return bars.every(withinDay) ? stored : `${stored} ${otherDaysNote(lang)}`;
};

export const compareDailyNote = (lang) => pick(lang)(
  "Сравнение строится по дневным ценам, поэтому часовые и минутные интервалы сейчас недоступны.",
  "Taqqoslash kunlik narxlar bo‘yicha quriladi, shuning uchun soatlik va daqiqalik intervallar hozir mavjud emas.",
  "A comparison is drawn on daily prices, so hourly and minute intervals are unavailable meanwhile.");

export const intervalUnavailable = (lang) => pick(lang)(
  "Недоступно для выбранного периода", "Tanlangan davr uchun mavjud emas", "Not available for the selected period");

export const loadingBars = (lang) => pick(lang)("Загрузка баров…", "Barlar yuklanmoqda…", "Loading bars…");

export const barsFailed = (lang) => pick(lang)(
  "Не удалось загрузить бары.", "Barlarni yuklab bo‘lmadi.", "Failed to load the bars.");

/** Why there is nothing to draw at an interval within the day. `market` is how
 * much of the whole market's minutes the site holds: { from, complete }. */
export function noBars(minutes, range, lang, market = null) {
  const t = pick(lang);
  const recent = range === "1d" || range === "1w";
  if (minutes < 60) {
    if (market && !market.from) {
      return t("Минутные данные ещё загружаются. Пока выберите 1ч.",
        "Daqiqalik ma’lumotlar hali yuklanmoqda. Hozircha 1s ni tanlang.",
        "Minute data is still being loaded. Pick 1h meanwhile.");
    }
    const asked = tashkentDay(new Date(Date.now() - (intradayDays(range) - 1) * 864e5));
    if (market && !market.complete && !(recent && market.from <= asked)) {
      const day = dayName(market.from, lang);
      return t(`Минутные данные пока загружены с ${day}, за эти дни по этой бумаге их нет. Остальные сессии добавляются; пока выберите 1ч.`,
        `Daqiqalik ma’lumotlar hozircha ${day} dan yuklangan, shu kunlar uchun bu qog‘oz bo‘yicha ma’lumot yo‘q. Qolgan sessiyalar qo‘shilmoqda; hozircha 1s ni tanlang.`,
        `Minute data is loaded from ${day} so far, and there is none for this security over those days. The other sessions are being added; pick 1h meanwhile.`);
    }
    return recent
      ? t("За последние сессии минутных данных по этой бумаге нет. Выберите 1ч или другой период.",
          "So‘nggi sessiyalar uchun bu qog‘oz bo‘yicha daqiqalik ma’lumotlar yo‘q. 1s yoki boshqa davrni tanlang.",
          "No minute data is available for this security over the recent sessions. Pick 1h or another period.")
      : t("По этой бумаге нет минутных данных за последние 60 дней. Выберите 1ч или D.",
          "Bu qog‘oz bo‘yicha so‘nggi 60 kun uchun daqiqalik ma’lumotlar yo‘q. 1s yoki D ni tanlang.",
          "No minute data is available for this security over the last 60 days. Pick 1h or D.");
  }
  return recent
    ? t("За последние сессии нет данных для часового графика",
        "So‘nggi sessiyalar uchun soatlik grafik ma’lumotlari yo‘q",
        "No hourly price data is available for the recent sessions")
    : t("По этой бумаге нет часовых данных за последние 60 дней. Выберите D, чтобы вернуться к дневным свечам.",
        "Bu qog‘oz bo‘yicha so‘nggi 60 kun uchun soatlik ma’lumotlar yo‘q. Kunlik shamlarga qaytish uchun D ni tanlang.",
        "No hourly data is available for this security over the last 60 days. Pick D to return to daily bars.");
}
