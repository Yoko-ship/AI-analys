// The eleven ready strategies of §5.
import { copy } from "./copy.js";
import { num, of } from "./indicators.js";

const rule = (left, op, right) => ({ left, op, right });
const strategy = (buy, sell, rest) => ({ buy, sell, buyMode: "all", sellMode: "all", hold: false, ...rest });

/** `icon` names the strategy's own picture; `short` is its name in a narrow place, `line` what it does. */
export const TEMPLATES = [
  { id: "sma", line: copy("Быстрая средняя пересекает медленную: вверх — покупка, вниз — продажа", "Tez o‘rtacha sekinini kesadi: yuqoriga — xarid, pastga — sotuv", "The quick average crosses the slow one: up buys, down sells"),
    name: copy("Пересечение SMA", "SMA kesishuvi", "SMA crossover"),
    strategy: strategy([rule(of("sma", { n: 20 }), "xa", of("sma", { n: 50 }))], [rule(of("sma", { n: 20 }), "xb", of("sma", { n: 50 }))]) },
  { id: "rsi", line: copy("Покупка, когда бумагу распродали, продажа, когда её перекупили", "Ko‘p sotilganda xarid, ko‘p sotib olinganda sotuv", "Buys when oversold, sells when overbought"),
    name: copy("RSI перепроданность", "RSI haddan ortiq sotilgan", "RSI oversold"), short: copy("RSI", "RSI", "RSI"),
    strategy: strategy([rule(of("rsi"), "xb", num(30))], [rule(of("rsi"), "xa", num(70))]) },
  { id: "macd", line: copy("Покупка, когда импульс разворачивается вверх, продажа — вниз", "Impuls yuqoriga burilganda xarid, pastga burilganda sotuv", "Buys when momentum turns up, sells when it turns down"),
    name: copy("MACD", "MACD", "MACD"),
    strategy: strategy([rule(of("macd"), "xa", of("macds"))], [rule(of("macd"), "xb", of("macds"))]) },
  { id: "bb", line: copy("Покупка у нижней границы колебаний, продажа у середины", "Tebranishning quyi chegarasida xarid, o‘rtasida sotuv", "Buys at the lower band, sells at the middle"),
    name: copy("Отскок от Боллинджера", "Bollinjerdan qaytish", "Bollinger bounce"), short: copy("Боллинджер", "Bollinjer", "Bollinger"),
    strategy: strategy([rule(of("close"), "xb", of("bbl"))], [rule(of("close"), "xa", of("bbm"))]) },
  { id: "don", line: copy("Покупка на новом максимуме, продажа на новом минимуме", "Yangi maksimumda xarid, yangi minimumda sotuv", "Buys at a new high, sells at a new low"),
    name: copy("Пробой канала", "Kanalni yorib o‘tish", "Channel breakout"),
    strategy: strategy([rule(of("close"), "xa", of("hh", { n: 40 }))], [rule(of("close"), "xb", of("ll", { n: 20 }))]) },
  { id: "trsi", line: copy("Покупка на откате, пока цена выше средней за 200 дней", "Narx 200 kunlik o‘rtachadan yuqori bo‘lsa, pasayishda xarid", "Buys a dip while the price is above its 200-day average"),
    name: copy("Тренд + RSI", "Trend + RSI", "Trend + RSI"),
    strategy: strategy([rule(of("close"), "gt", of("sma", { n: 200 })), rule(of("rsi"), "xb", num(40))], [rule(of("rsi"), "xa", num(70))]) },
  { id: "stk", line: copy("Покупка у дна последних дней, продажа у вершины", "So‘nggi kunlar tubida xarid, cho‘qqisida sotuv", "Buys near the low of recent days, sells near the high"),
    name: copy("Стохастик", "Stoxastik", "Stochastic"),
    strategy: strategy([rule(of("stk"), "xb", num(20))], [rule(of("stk"), "xa", num(80))]) },
  { id: "vbo", line: copy("Покупка на новом максимуме, если объём выше обычного", "Hajm odatdagidan ko‘p bo‘lsa, yangi maksimumda xarid", "Buys at a new high when the volume is above usual"),
    name: copy("Пробой на объёме", "Hajm bilan yorib o‘tish", "Breakout on volume"), short: copy("Пробой + объём", "Yorib o‘tish + hajm", "Breakout + volume"),
    strategy: strategy([rule(of("close"), "xa", of("hh", { n: 20 })), rule(of("vol"), "gt", of("vsma", { n: 20 }))], [rule(of("close"), "xb", of("sma", { n: 20 }))]) },
  { id: "golden", line: copy("Средняя за 50 дней пересекает среднюю за 200 дней", "50 kunlik o‘rtacha 200 kunlikni kesib o‘tadi", "The 50-day average crosses the 200-day one"),
    name: copy("Золотой крест", "Oltin kesishuv", "Golden cross"),
    strategy: strategy([rule(of("sma", { n: 50 }), "xa", of("sma", { n: 200 }))], [rule(of("sma", { n: 50 }), "xb", of("sma", { n: 200 }))]) },
  { id: "rep", line: copy("Покупка после отчёта, где прибыль заметно выросла", "Foyda sezilarli o‘sgan hisobotdan keyin xarid", "Buys after a report with a marked rise in profit"),
    name: copy("Сильный отчёт", "Kuchli hisobot", "Strong report"),
    strategy: strategy([rule(of("rdays"), "lt", num(5)), rule(of("rnp"), "gt", num(20))], [rule(of("rnp"), "lt", num(0)), rule(of("close"), "xb", of("sma", { n: 50 }))], { sellMode: "any" }) },
  { id: "bh", line: copy("Покупка в первый день периода, продажа в последний", "Davrning birinchi kunida xarid, oxirgisida sotuv", "Buys on the first day of the period, sells on the last"),
    name: copy("Купить и держать", "Sotib olib ushlab turish", "Buy and hold"),
    about: copy("Покупка в первый день периода, продажа в последний.", "Davrning birinchi kunida sotib olish, oxirgi kunida sotish.", "Buys on the first day of the period, sells on the last."),
    strategy: strategy([], [], { hold: true }) },
].map((template) => ({ short: template.name, icon: `k-${template.id}`, ...template }));

export const GROUPS = [
  { id: "trend", name: copy("По тренду", "Trend bo‘yicha", "With the trend"), items: ["sma", "macd", "don", "vbo", "trsi", "golden"] },
  { id: "bounce", name: copy("На отскоке", "Qaytishda", "On a bounce"), items: ["rsi", "bb", "stk"] },
  { id: "other", name: copy("Другие", "Boshqalar", "Others"), items: ["rep", "bh"] },
];

const BY_ID = new Map(TEMPLATES.map((template) => [template.id, template]));

/** A template with rules of its own to change, or null. */
export const templateById = (id) => (BY_ID.has(id) ? structuredClone(BY_ID.get(id)) : null);
