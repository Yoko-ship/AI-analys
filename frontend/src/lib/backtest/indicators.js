// What a rule can compare: the indicators of §5 and §5б, their parameters and names.
import { intervalMinutes } from "../chartIntervals.js";
import { isoOf } from "./bars.js";
import { copy, countText, numberText, say, unitOf } from "./copy.js";
import { band, before, ema, extreme, rsi, sma, stochastic } from "./series.js";

const DAY = 86400;
const closes = (bars) => bars.map((bar) => bar.close);
const volumes = (bars) => bars.map((bar) => bar.volume);

const PERIOD = copy("период", "davr", "period");
const WIDTH = copy("ширина", "kenglik", "width");
const FAST = copy("быстрая", "tez", "fast");
const SLOW = copy("медленная", "sekin", "slow");
const SIGNAL = copy("сигнальная", "signal", "signal");
const length = (value, min, max) => ({ key: "n", name: PERIOD, value, min, max, step: 1 });
const width = { key: "k", name: WIDTH, value: 2, min: 0.5, max: 4, step: 0.5 };
const macdLengths = [{ key: "f", name: FAST, value: 12, min: 2, max: 50, step: 1 }, { key: "s", name: SLOW, value: 26, min: 5, max: 100, step: 1 }];

const macd = (bars, { f, s }) => {
  const slow = ema(closes(bars), s);
  return ema(closes(bars), f).map((fast, i) => (fast == null || slow[i] == null ? null : fast - slow[i]));
};

/** A figure of the latest report known when each candle closed. Within the day a
 * report counts from the next day: only its date is known, not the hour. */
function fromReports(read) {
  return (bars, _, { history, interval } = {}) => {
    const reports = [...(history?.reports || [])].sort((a, b) => (a.date < b.date ? -1 : 1));
    const known = intervalMinutes(interval) ? (date, day) => date < day : (date, day) => date <= day;
    let latest = -1;
    return bars.map((bar) => {
      const day = isoOf(bar.time);
      while (latest + 1 < reports.length && known(reports[latest + 1].date, day)) latest += 1;
      return latest < 0 ? null : read(reports[latest], day) ?? null;
    });
  };
}

const daysSince = (date, day) => (Date.parse(day) - Date.parse(date)) / 1000 / DAY;

/**
 * `pane`: where the line is drawn, null for what is not. `need`: how many candles
 * it takes to have a value. `values(bars, params, context)`: the line itself.
 */
export const INDICATORS = {
  close: { name: copy("Цена закрытия", "Yopilish narxi", "Closing price"), short: copy("Цена", "Narx", "Price"), pane: "price", params: [], need: () => 1, values: closes },
  chg: { name: copy("Изменение за день, %", "Kunlik o‘zgarish, %", "Daily change, %"), short: copy("Изм. %", "O‘zg. %", "Chg %"), pane: null, params: [], need: () => 2,
    values: (bars) => bars.map((bar, i) => (i ? (bar.close / bars[i - 1].close - 1) * 100 : null)) },
  sma: { name: copy("SMA", "SMA", "SMA"), pane: "price", params: [length(20, 2, 300)], need: ({ n }) => n, values: (bars, { n }) => sma(closes(bars), n) },
  ema: { name: copy("EMA", "EMA", "EMA"), pane: "price", params: [length(20, 2, 300)], need: ({ n }) => n, values: (bars, { n }) => ema(closes(bars), n) },
  bbu: { name: copy("Боллинджер верх", "Bollinjer yuqori", "Bollinger upper"), short: copy("BB верх", "BB yuqori", "BB upper"), pane: "price", params: [length(20, 5, 100), width], need: ({ n }) => n,
    values: (bars, { n, k }) => band(closes(bars), n, k) },
  bbm: { name: copy("Боллинджер середина", "Bollinjer o‘rta", "Bollinger middle"), short: copy("BB сер.", "BB o‘rta", "BB mid"), pane: "price", params: [length(20, 5, 100)], need: ({ n }) => n,
    values: (bars, { n }) => sma(closes(bars), n) },
  bbl: { name: copy("Боллинджер низ", "Bollinjer quyi", "Bollinger lower"), short: copy("BB низ", "BB quyi", "BB lower"), pane: "price", params: [length(20, 5, 100), width], need: ({ n }) => n,
    values: (bars, { n, k }) => band(closes(bars), n, -k) },
  hh: { name: copy("Максимум за N дней", "N kunlik maksimum", "N-day high"), short: copy("Макс", "Maks", "High"), pane: "price", params: [length(40, 5, 250)], need: ({ n }) => n + 1,
    values: (bars, { n }) => before(extreme(bars.map((bar) => bar.high), n, 1)) },
  ll: { name: copy("Минимум за N дней", "N kunlik minimum", "N-day low"), short: copy("Мин", "Min", "Low"), pane: "price", params: [length(20, 5, 250)], need: ({ n }) => n + 1,
    values: (bars, { n }) => before(extreme(bars.map((bar) => bar.low), n, -1)) },
  rsi: { name: copy("RSI", "RSI", "RSI"), pane: "rsi", params: [length(14, 2, 50)], need: ({ n }) => n + 1, values: (bars, { n }) => rsi(closes(bars), n) },
  macd: { name: copy("MACD линия", "MACD chizig‘i", "MACD line"), short: copy("MACD", "MACD", "MACD"), pane: "macd", params: macdLengths, need: ({ f, s }) => Math.max(f, s), values: macd },
  macds: { name: copy("MACD сигнальная", "MACD signal chizig‘i", "MACD signal"), short: copy("Сигнал", "Signal", "Signal"), pane: "macd",
    params: [...macdLengths, { key: "g", name: SIGNAL, value: 9, min: 2, max: 30, step: 1 }], need: ({ f, s, g }) => Math.max(f, s) + g - 1, values: (bars, params) => ema(macd(bars, params), params.g) },
  stk: { name: copy("Стохастик %K", "Stoxastik %K", "Stochastic %K"), short: copy("%K", "%K", "%K"), pane: "stoch", params: [length(14, 3, 50)], need: ({ n }) => n, values: (bars, { n }) => stochastic(bars, n) },
  vol: { name: copy("Объём", "Hajm", "Volume"), pane: "vol", params: [], need: () => 1, values: volumes },
  vsma: { name: copy("Средний объём", "O‘rtacha hajm", "Average volume"), short: copy("Ср. объём", "O‘rt. hajm", "Avg volume"), pane: "vol", params: [length(20, 2, 100)], need: ({ n }) => n, values: (bars, { n }) => sma(volumes(bars), n) },
  rdays: { name: copy("Дней после отчёта", "Hisobotdan keyingi kunlar", "Days since report"), short: copy("Дней после отчёта", "Hisobotdan keyin, kun", "Days since report"), pane: null, params: [], need: () => 1,
    values: fromReports((report, day) => daysSince(report.date, day)) },
  rnp: { name: copy("Чистая прибыль г/г, %", "Sof foyda y/y, %", "Net profit YoY, %"), short: copy("Прибыль г/г", "Foyda y/y", "Profit YoY"), pane: null, params: [], need: () => 1, values: fromReports((report) => report.net_income_yoy) },
  rrev: { name: copy("Выручка г/г, %", "Tushum y/y, %", "Revenue YoY, %"), short: copy("Выручка г/г", "Tushum y/y", "Revenue YoY"), pane: null, params: [], need: () => 1, values: fromReports((report) => report.income_yoy) },
};
for (const indicator of Object.values(INDICATORS)) indicator.short ||= indicator.name;

export const INDICATOR_ORDER = Object.keys(INDICATORS);

export const OPERATORS = {
  xa: copy("пересекает вверх", "yuqoriga kesib o‘tadi:", "crosses above"),
  xb: copy("пересекает вниз", "pastga kesib o‘tadi:", "crosses below"),
  gt: copy("выше", "yuqori:", "above"),
  lt: copy("ниже", "past:", "below"),
};

/** At most this many conditions to buy, and as many to sell. */
export const MAX_RULES = 4;

/** One side of a rule: an indicator with its parameters, or a number. */
export const of = (id, params = {}) => ({ id, params: { ...Object.fromEntries(INDICATORS[id].params.map(({ key, value }) => [key, value])), ...params } });
export const num = (value) => ({ id: "num", value });

const kept = new WeakMap();                    // candles -> the lines already calculated on them
const KEPT_LINES = 96;

/** The line of an operand over the period's candles, calculated on the whole history; null for a number. */
export function series(set, operand, context = {}) {
  return fullSeries(set, operand, context)?.slice(set.offset) ?? null;
}

export function fullSeries(set, operand, context = {}) {
  if (operand.id === "num") return null;
  if (!kept.has(set.full)) kept.set(set.full, new Map());
  const lines = kept.get(set.full);
  const key = `${operand.id}:${INDICATORS[operand.id].params.map((param) => operand.params[param.key]).join(",")}:${context.history ? "h" : ""}`;
  if (!lines.has(key)) {
    if (lines.size >= KEPT_LINES) lines.delete(lines.keys().next().value);
    lines.set(key, INDICATORS[operand.id].values(set.full, operand.params, { history: context.history, interval: set.interval }));
  }
  return lines.get(key);
}

export function operandText(operand, lang) {
  if (operand.id === "num") return numberText(operand.value, lang);
  const { params, short } = INDICATORS[operand.id];
  const values = params.map(({ key }) => numberText(operand.params[key], lang)).join(", ");
  return say(short, lang) + (values && `(${values})`);
}

export const ruleText = ({ left, op, right }, lang) => `${operandText(left, lang)} ${say(OPERATORS[op], lang)} ${operandText(right, lang)}`;

const AND = copy(" и ", " va ", " and ");
const OR = copy(" или ", " yoki ", " or ");
export const rulesText = (rules, mode, lang) => rules.map((rule) => ruleText(rule, lang)).join(say(mode === "any" ? OR : AND, lang));

const NEEDS = { day: ["дней", "kunlik", "days"], week: ["недель", "haftalik", "weeks"], month: ["месяцев", "oylik", "months"], candle: ["свечей", "shamlik", "candles"] };

/** The rules whose indicator never has a value because the history is too short: [{ index, need, have, text }]. */
export function missingHistory(set, rules) {
  const have = set.full.length;
  const [ru, uz, en] = NEEDS[unitOf(set.interval)];
  return rules.flatMap(({ left, right }, index) => {
    const need = Math.max(...[left, right].map((side) => (side.id === "num" ? 0 : INDICATORS[side.id].need(side.params))));
    if (need <= have) return [];
    return [{ index, need, have, text: copy(`Нужно ${need} ${ru} истории, есть ${have}`, `${need} ${uz} tarix kerak, ${countText(have, unitOf(set.interval)).uz} bor`, `Needs ${need} ${en} of history, there are ${have}`) }];
  });
}
