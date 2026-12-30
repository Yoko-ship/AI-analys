// What both price charts say about bars within the day.
import { chartInterval, intervalMinutes } from "../lib/chartIntervals.js";
import { dottedDay } from "../lib/barText.js";

const pick = (lang) => (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);

const dayName = (day, lang) => new Date(`${day}T00:00:00Z`).toLocaleDateString(
  lang === "en" ? "en-US" : lang === "uz" ? "uz-UZ" : "ru-RU",
  { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(/ г\.$/, "");

const LIMITS = {
  m1: ["до 1 недели", "1 haftagacha", "up to 1 week"], H: ["до 3 месяцев", "3 oygacha", "up to 3 months"],
};
const MINUTE_LIMIT = ["до 1 месяца", "1 oygacha", "up to 1 month"];
const named = (key, lang) => {
  const name = chartInterval(key).label[lang === "uz" ? 1 : lang === "en" ? 2 : 0];
  return lang === "ru" ? `«${name}»` : `“${name}”`;
};

/** How far a zoom goes at an interval within the day, and which one goes further. */
export function zoomLimit(interval, lang) {
  const limit = (LIMITS[interval] || MINUTE_LIMIT)[lang === "uz" ? 1 : lang === "en" ? 2 : 0];
  const others = ["H", "D"].filter((key) => key !== interval).map((key) => named(key, lang));
  return pick(lang)(`На интервале ${named(interval, lang)} — ${limit}. Дальше — ${others.join(" или ")}`,
    `${named(interval, lang)} intervalida — ${limit}. Undan ortig‘i — ${others.join(" yoki ")}`,
    `${named(interval, lang)} goes ${limit}. For more pick ${others.join(" or ")}`);
}

const SPANS = { "1d": ["за день", "bir kun", "a day"], "1w": ["за неделю", "bir hafta", "a week"], "1m": ["за месяц", "bir oy", "a month"] };

/** Said when a picked period brought another interval with it; null when it did not. */
export function adjustedHint({ from, to, period }, lang) {
  if (from === to) return null;
  const t = pick(lang), minutes = intervalMinutes(to);
  if (!minutes) return t("Для этого периода включён дневной интервал", "Bu davr uchun kunlik interval yoqildi", "The daily interval is on for this period");
  const name = chartInterval(to).name;
  const [ru, uz, en] = SPANS[period] || SPANS["1m"];
  const fewer = !intervalMinutes(from), days = from === "D";
  return t(`Интервал сменился на ${name[0]}: ${ru} ${fewer ? `${days ? "дневных" : "таких"} свечей слишком мало` : "таких свечей слишком много"}`,
    `Interval ${name[1]} ga almashdi: ${uz} uchun ${fewer ? `${days ? "kunlik" : "bunday"} shamlar juda kam` : "bunday shamlar juda ko‘p"}`,
    `The interval is now ${name[2]}: ${en} has too ${fewer ? `few ${days ? "daily" : "such"}` : "many such"} candles`);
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
  "Для выбранных дат — только день, неделя и месяц", "Tanlangan sanalar uchun — faqat kun, hafta va oy", "Only day, week and month for the dates picked");

export const loadingBars = (lang) => pick(lang)("Загрузка баров…", "Barlar yuklanmoqda…", "Loading bars…");

export const barsFailed = (lang) => pick(lang)(
  "Не удалось загрузить бары.", "Barlarni yuklab bo‘lmadi.", "Failed to load the bars.");

/** The interval menu of a security that hardly trades. */
export const quietIntervalsNote = (lang) => pick(lang)("Сделок мало, поэтому интервалы короче 15 минут скрыты",
  "Bitimlar kam, shuning uchun 15 daqiqadan qisqa intervallar yashirilgan", "Trades are few, so intervals under 15 minutes are hidden");

/** Why there is nothing to draw at an interval within the day. `market` is how
 * much of the whole market's minutes the site holds: { from, complete }. */
export function noBars(interval, lang, market = null) {
  const t = pick(lang);
  if (intervalMinutes(interval) === 60) {
    return t("По этой бумаге нет часовых данных. Выберите «День», чтобы вернуться к дневным свечам.",
      "Bu qog‘oz bo‘yicha soatlik ma’lumotlar yo‘q. Kunlik shamlarga qaytish uchun “Kun” ni tanlang.",
      "No hourly data is available for this security. Pick “Day” to return to daily bars.");
  }
  if (market && !market.from) {
    return t("Минутные данные ещё загружаются. Пока выберите «1 час».",
      "Daqiqalik ma’lumotlar hali yuklanmoqda. Hozircha “1 soat” ni tanlang.",
      "Minute data is still being loaded. Pick “1 hour” meanwhile.");
  }
  if (market && !market.complete) {
    const day = dayName(market.from, lang);
    return t(`Минутные данные пока загружены с ${day}, за эти дни по этой бумаге их нет. Остальные сессии добавляются; пока выберите «1 час».`,
      `Daqiqalik ma’lumotlar hozircha ${day} dan yuklangan, shu kunlar uchun bu qog‘oz bo‘yicha ma’lumot yo‘q. Qolgan sessiyalar qo‘shilmoqda; hozircha “1 soat” ni tanlang.`,
      `Minute data is loaded from ${day} so far, and there is none for this security over those days. The other sessions are being added; pick “1 hour” meanwhile.`);
  }
  return t("По этой бумаге нет минутных данных. Выберите «1 час» или «День».",
    "Bu qog‘oz bo‘yicha daqiqalik ma’lumotlar yo‘q. “1 soat” yoki “Kun” ni tanlang.",
    "No minute data is available for this security. Pick “1 hour” or “Day”.");
}
