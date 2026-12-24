// What both price charts say about bars within the day.
import { chartInterval, intervalMinutes, periodAllowed } from "../lib/chartIntervals.js";
import { dottedDay } from "../lib/barText.js";

const pick = (lang) => (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);

const dayName = (day, lang) => new Date(`${day}T00:00:00Z`).toLocaleDateString(
  lang === "en" ? "en-US" : lang === "uz" ? "uz-UZ" : "ru-RU",
  { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(/ г\.$/, "");

const LIMITS = {
  m1: ["до 1 недели", "1 haftagacha", "up to 1 week"], H: ["до 3 месяцев", "3 oygacha", "up to 3 months"],
  W: ["от 3 месяцев", "3 oydan", "from 3 months"], M: ["от 6 месяцев", "6 oydan", "from 6 months"],
};
const MINUTE_LIMIT = ["до 1 месяца", "1 oygacha", "up to 1 month"];

/** Why a period is greyed out and which interval shows it; without a period, the
 * limit a zoom has reached. */
export function periodHint(interval, period, lang) {
  const li = lang === "uz" ? 1 : lang === "en" ? 2 : 0;
  const name = (key) => chartInterval(key).label[li];
  const limit = (LIMITS[interval] || MINUTE_LIMIT)[li];
  const others = ["H", "D"].filter((key) => key !== interval && (!period || periodAllowed(key, period))).map(name);
  return pick(lang)(`Для ${name(interval)} — ${limit}. Выберите ${others.join(" или ")}`,
    `${name(interval)} uchun — ${limit}. ${others.join(" yoki ")} ni tanlang`,
    `${name(interval)}: ${limit}. Pick ${others.join(" or ")}`);
}

export const wheelHint = (lang) => pick(lang)("Колесо меняет масштаб. Esc — прокрутка страницы",
  "G‘ildirak masshtabni o‘zgartiradi. Esc — sahifani aylantirish", "The wheel zooms. Esc: scroll the page");
export const toLastCandle = (lang) => pick(lang)("к последней свече", "oxirgi shamga", "to the last candle");
export const inProgressMark = (lang) => pick(lang)("идёт", "davom etmoqda", "in progress");
export const lastTrades = (day, lang) => pick(lang)(`Последние сделки — ${dottedDay(day)}`,
  `Oxirgi bitimlar — ${dottedDay(day)}`, `Last trades: ${dottedDay(day)}`);

/** What the bars at a minute interval are made of. `bars` are the ones drawn,
 * `market` how much of the whole market's minutes the site holds. */
export const minuteNote = (since, lang, bars, market) => [bars.some((bar) => !bar.hourly) && minutesNote(since, lang),
  bars.some((bar) => bar.hourly) && hourlyDaysNote(market, lang)].filter(Boolean).join(" ");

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
    ? t(`Свечи собраны из отдельных сделок биржи; минутные данные по этой бумаге — с ${day}. Если сделок не было, свеча плоская — по последней цене, а её цвет — по последнему изменению цены.`,
        `Shamlar birjadagi alohida bitimlardan yig‘ilgan; bu qog‘oz bo‘yicha daqiqalik ma’lumotlar ${day} dan boshlanadi. Bitim bo‘lmagan bo‘lsa, sham tekis — oxirgi narx bo‘yicha, rangi esa narxning oxirgi o‘zgarishi bo‘yicha.`,
        `Candles are built from single trades on the exchange; minute data for this security starts on ${day}. Where nobody traded the candle is flat, at the last price, in the colour of the last price change.`)
    : t("Свечи собраны из отдельных сделок биржи. Если сделок не было, свеча плоская — по последней цене, а её цвет — по последнему изменению цены.",
        "Shamlar birjadagi alohida bitimlardan yig‘ilgan. Bitim bo‘lmagan bo‘lsa, sham tekis — oxirgi narx bo‘yicha, rangi esa narxning oxirgi o‘zgarishi bo‘yicha.",
        "Candles are built from single trades on the exchange. Where nobody traded the candle is flat, at the last price, in the colour of the last price change.");
}

export const hourlyNote = (bars, lang) => {
  const day = dayName(String(bars[0].date).slice(0, 10), lang);
  return pick(lang)(`Часовые бары — из ленты сделок биржи; хранятся с ${day}, раньше почасовых данных нет.`,
    `Soatlik barlar — birja bitimlar lentasidan; ${day} dan saqlanadi, undan oldin soatlik ma’lumot yo‘q.`,
    `Hourly bars come from the exchange's trade feed, stored from ${day}; nothing hourly exists before that.`);
};

export const compareDailyNote = (lang) => pick(lang)(
  "Сравнение строится по дневным ценам, поэтому часовые и минутные интервалы сейчас недоступны.",
  "Taqqoslash kunlik narxlar bo‘yicha quriladi, shuning uchun soatlik va daqiqalik intervallar hozir mavjud emas.",
  "A comparison is drawn on daily prices, so hourly and minute intervals are unavailable meanwhile.");

export const customDailyNote = (lang) => pick(lang)(
  "Для выбранных дат — только D, W и M", "Tanlangan sanalar uchun — faqat D, W va M", "Only D, W and M for the dates picked");

export const loadingBars = (lang) => pick(lang)("Загрузка баров…", "Barlar yuklanmoqda…", "Loading bars…");

export const barsFailed = (lang) => pick(lang)(
  "Не удалось загрузить бары.", "Barlarni yuklab bo‘lmadi.", "Failed to load the bars.");

/** Why there is nothing to draw at an interval within the day. `market` is how
 * much of the whole market's minutes the site holds: { from, complete }. */
export function noBars(interval, lang, market = null) {
  const t = pick(lang);
  if (intervalMinutes(interval) === 60) {
    return t("По этой бумаге нет часовых данных. Выберите D, чтобы вернуться к дневным свечам.",
      "Bu qog‘oz bo‘yicha soatlik ma’lumotlar yo‘q. Kunlik shamlarga qaytish uchun D ni tanlang.",
      "No hourly data is available for this security. Pick D to return to daily bars.");
  }
  if (market && !market.from) {
    return t("Минутные данные ещё загружаются. Пока выберите 1ч.",
      "Daqiqalik ma’lumotlar hali yuklanmoqda. Hozircha 1s ni tanlang.",
      "Minute data is still being loaded. Pick 1h meanwhile.");
  }
  if (market && !market.complete) {
    const day = dayName(market.from, lang);
    return t(`Минутные данные пока загружены с ${day}, за эти дни по этой бумаге их нет. Остальные сессии добавляются; пока выберите 1ч.`,
      `Daqiqalik ma’lumotlar hozircha ${day} dan yuklangan, shu kunlar uchun bu qog‘oz bo‘yicha ma’lumot yo‘q. Qolgan sessiyalar qo‘shilmoqda; hozircha 1s ni tanlang.`,
      `Minute data is loaded from ${day} so far, and there is none for this security over those days. The other sessions are being added; pick 1h meanwhile.`);
  }
  return t("По этой бумаге нет минутных данных. Выберите 1ч или D.",
    "Bu qog‘oz bo‘yicha daqiqalik ma’lumotlar yo‘q. 1s yoki D ni tanlang.",
    "No minute data is available for this security. Pick 1h or D.");
}
