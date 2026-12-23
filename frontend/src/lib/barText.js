// What a price chart says about one candle: its time, its figures and the axis
// under it. Times are Tashkent's, as the bars are dated.
import { chartInterval, intervalMinutes, tashkentDay } from "./chartIntervals.js";
import { priceDecimals } from "../charts/lwCore.js";
import { UZ_MONTHS, UZ_WEEKDAYS } from "./dayMonth.js";
import { plural } from "./plural.js";

const pick = (lang) => (ru, uz, en) => (lang === "uz" ? uz : lang === "en" ? en : ru);
const localeOf = (lang) => (lang === "en" ? "en-US" : "ru-RU");
const utc = (day) => new Date(`${day}T00:00:00Z`);
const dayOf = (bar) => String(bar.date).slice(0, 10);
const timeOf = (bar) => String(bar.date).slice(11, 16);
const pad = (n) => String(n).padStart(2, "0");
const clock = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const minuteOf = (bar) => Number(timeOf(bar).slice(0, 2)) * 60 + Number(timeOf(bar).slice(3));
const later = (day, days) => new Date(utc(day).getTime() + days * 864e5).toISOString().slice(0, 10);
const intl = (day, lang, options) => utc(day).toLocaleDateString(localeOf(lang), { timeZone: "UTC", ...options }).replace(/\.$/, "");

/** «23.12.2026» */
export const dottedDay = (day) => String(day).slice(0, 10).split("-").reverse().join(".");

const monthName = (day, lang) => (lang === "uz" ? UZ_MONTHS[Number(day.slice(5, 7)) - 1] : intl(day, lang, { month: "long" }));
const monthShort = (day, lang) => (lang === "uz" ? monthName(day, lang).slice(0, 3) : intl(day, lang, { month: "short" }));
const dayAndMonth = (day, lang) => (lang === "uz" ? `${Number(day.slice(8))}-${monthShort(day, lang)}` : intl(day, lang, { day: "numeric", month: "short" }));

const UZ_SHORT_DAY = { yakshanba: "yak", dushanba: "dush", seshanba: "sesh", chorshanba: "chor", payshanba: "pay", juma: "jum", shanba: "shan" };
const weekday = (day, lang) => (lang === "uz" ? UZ_SHORT_DAY[UZ_WEEKDAYS[utc(day).getUTCDay()]] : intl(day, lang, { weekday: "short" }));

const mondayOf = (day) => later(day, -((utc(day).getUTCDay() + 6) % 7));

// An hour standing in for a day without minutes lasts an hour at any interval.
const lasts = (bar, interval) => (bar.hourly ? 60 : intervalMinutes(interval));

/** When a candle was: from its start in Tashkent, for as long as it lasts. */
export function barLabel(bar, interval, lang) {
  const day = dayOf(bar);
  if (String(bar.date).includes("T")) {
    const range = lasts(bar, interval) === 60 ? `–${clock(minuteOf(bar) + 60)}` : "";
    return `${dottedDay(day)} ${timeOf(bar)}${range}`;
  }
  if (interval === "M") return `${monthName(day, lang)} ${day.slice(0, 4)}`;
  if (interval === "W") {
    const from = mondayOf(day);
    const friday = later(from, 4);
    const to = day > friday ? day : friday;            // the exchange can open on a Saturday
    const start = from.slice(0, 7) === to.slice(0, 7) ? from.slice(8)
      : from.slice(0, 4) === to.slice(0, 4) ? dottedDay(from).slice(0, 5) : dottedDay(from);
    return `${start}–${dottedDay(to)}`;
  }
  return `${dottedDay(day)}, ${weekday(day, lang)}`;
}

/** Whether trades can still be added to a candle: a minute one until its end, a
 * day until 16:30, a week and a month until 16:30 of their last working day. */
export function inProgress(bar, interval, now) {
  const today = tashkentDay(now);
  const local = new Date(now.getTime() + 5 * 3_600_000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const day = dayOf(bar);
  if (String(bar.date).includes("T")) return day === today && minute < minuteOf(bar) + lasts(bar, interval);
  let end = day;
  if (interval === "W") end = later(mondayOf(day), 4);
  if (interval === "M") {
    end = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10);
    while ([0, 6].includes(utc(end).getUTCDay())) end = later(end, -1);
  }
  return interval === "D" ? day === today && minute < 990 : today < end || (today === end && minute < 990);
}

/** «3,6 млн»: one decimal is enough to compare candles. */
export function shortNumber(value, lang) {
  const t = pick(lang);
  const units = [[1e12, t(" трлн", " trln", "T")], [1e9, t(" млрд", " mlrd", "B")], [1e6, t(" млн", " mln", "M")], [1e3, t(" тыс", " ming", "K")]];
  const [scale, unit] = units.find(([size]) => value >= size) || [1, ""];
  return `${(value / scale).toLocaleString(localeOf(lang), { maximumFractionDigits: 1 })}${unit}`;
}

export const tradesText = (count, lang) => pick(lang)(
  `${count.toLocaleString("ru-RU")} ${plural(count, "сделка", "сделки", "сделок")}`,
  `${count.toLocaleString("ru-RU")} bitim`, `${count.toLocaleString("en-US")} ${count === 1 ? "trade" : "trades"}`);

/** «3,6 млн шт / 23,1 млн сум»; a figure nobody published is left out. */
export function volumeText(bar, lang) {
  const t = pick(lang);
  return [bar.volume > 0 && `${shortNumber(bar.volume, lang)}${t(" шт", " dona", bar.volume === 1 ? " share" : " shares")}`,
    bar.turnover > 0 && `${shortNumber(bar.turnover, lang)} ${t("сум", "so‘m", "UZS")}`].filter(Boolean).join(" / ");
}

const priceText = (value, lang) => value.toLocaleString(localeOf(lang), {
  minimumFractionDigits: value < 1000 ? 2 : 0, maximumFractionDigits: priceDecimals(value) });

export const noTrades = (lang) => pick(lang)("Сделок не было", "Bitim bo‘lmagan", "No trades");

/** The move of a candle: its close against the close of the one before it. */
export const barChange = (bar, previous) => (previous > 0 ? (bar.close / previous - 1) * 100 : null);

const signedPercent = (value, lang) => {
  const shown = Math.abs(value).toLocaleString(localeOf(lang), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${/[1-9]/.test(shown) ? (value > 0 ? "+" : "−") : ""}${shown}%`;
};

/** The line above the chart, in parts: UZNF · M5 · 23.12.2026 15:55 · О 6,43 … · 41 сделка. */
export function candleParts({ ticker, interval, bar, previous, lang }) {
  const t = pick(lang);
  const li = lang === "uz" ? 1 : lang === "en" ? 2 : 0;
  const change = barChange(bar, previous);
  const volume = volumeText(bar, lang);
  const whole = bar.open > 0 && bar.high > 0 && bar.low > 0;
  const price = (key, name, value) => ({ key, text: `${name} ${priceText(value, lang)}` });
  return [
    { key: "ticker", text: ticker },
    { key: "interval", text: chartInterval(interval).label[li] },
    { key: "time", text: barLabel(bar, interval, lang) },
    whole && !bar.quiet && price("open", t("О", "Och", "O"), bar.open),
    whole && !bar.quiet && price("high", t("Макс", "Maks", "H"), bar.high),
    whole && !bar.quiet && price("low", t("Мин", "Min", "L"), bar.low),
    price("close", t("Закр", "Yop", "C"), bar.close),
    change != null && !bar.quiet && { key: "change", text: signedPercent(change, lang), tone: change > 0 ? "up" : change < 0 ? "down" : "flat" },
    volume && { key: "volume", text: `${t("Объём", "Hajm", "Vol")} ${volume}` },
    bar.trades > 0 && { key: "trades", text: tradesText(bar.trades, lang) },
    bar.quiet && { key: "quiet", text: noTrades(lang) },
  ].filter(Boolean);
}

// Minutes between the labels of one day; M30 and 1ч name the days only.
const AXIS_STEP = { m1: 30, m3: 30, m5: 60, m10: 60, m15: 120 };

/**
 * The text under every bar that may carry one, by its date: the library decides
 * which of them have room. An empty text keeps a bar unnamed. `hours`: so few days
 * are in view that M30 and 1ч have room for the time as well.
 */
export function axisLabels(bars, interval, lang, { hours = false } = {}) {
  const step = AXIS_STEP[interval] || (hours ? 60 : null);
  const within = Boolean(intervalMinutes(interval));
  const labels = new Map();
  let previous = null;
  for (const bar of bars) {
    const day = dayOf(bar);
    const before = previous && dayOf(previous);
    const newMonth = !before || before.slice(0, 7) !== day.slice(0, 7);
    const newYear = before && before.slice(0, 4) !== day.slice(0, 4);
    let text = "";
    if (within) {
      if (before !== day) text = dayAndMonth(day, lang);
      else if (step && Math.floor(minuteOf(bar) / step) !== Math.floor(minuteOf(previous) / step)) text = timeOf(bar);
    } else if (newYear) text = day.slice(0, 4);
    else if (interval === "D") text = before && newMonth ? monthShort(day, lang) : String(Number(day.slice(8)));
    else if (newMonth) text = monthShort(day, lang);
    labels.set(bar.date, text);
    previous = bar;
  }
  return labels;
}

/** What the left edge of the whole history is the start of. */
export function historyStart(bars, interval, lang) {
  const t = pick(lang);
  const first = dottedDay(bars[0].start || bars[0].date);     // a week is dated by its last day
  if (!intervalMinutes(interval)) return t(`Начало торгов ${first}`, `Savdolar boshlangan kun: ${first}`, `Trading began on ${first}`);
  const own = interval === "H" ? null : bars.find((bar) => !bar.hourly);
  if (!own) return t(`Часовая история с ${first}`, `Soatlik tarix ${first} dan`, `Hourly history from ${first}`);
  const minutes = dottedDay(dayOf(own));
  return minutes === first ? t(`Минутная история с ${minutes}`, `Daqiqalik tarix ${minutes} dan`, `Minute history from ${minutes}`)
    : t(`Минутная история с ${minutes}, раньше — часовые свечи с ${first}`,
      `Daqiqalik tarix ${minutes} dan, undan oldin — ${first} dan soatlik shamlar`,
      `Minute history from ${minutes}; hourly candles before it, from ${first}`);
}
