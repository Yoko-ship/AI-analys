import test from "node:test";
import assert from "node:assert/strict";
import { barsFor } from "../frontend/src/lib/backtest/bars.js";
import { INDICATORS, INDICATOR_ORDER, OPERATORS, missingHistory, num, of, ruleText, rulesText, series } from "../frontend/src/lib/backtest/indicators.js";
import { signals } from "../frontend/src/lib/backtest/signals.js";
import { GROUPS, TEMPLATES, templateById } from "../frontend/src/lib/backtest/templates.js";
import { close, historyOf, walk } from "./backtest-history.js";

const setOf = (rows, options, interval = "D", period = "max") => barsFor(historyOf(rows, options), null, interval, period);
const rule = (left, op, right) => ({ left, op, right });

test("§5: the indicators, four operators and eleven templates of the specification", () => {
  assert.deepEqual(INDICATOR_ORDER, ["close", "chg", "sma", "ema", "bbu", "bbm", "bbl", "hh", "ll", "rsi", "macd", "macds", "stk", "vol", "vsma", "rdays", "rnp", "rrev"]);
  assert.deepEqual(Object.keys(INDICATORS).sort(), [...INDICATOR_ORDER].sort());
  assert.deepEqual(Object.keys(OPERATORS), ["xa", "xb", "gt", "lt"]);
  assert.equal(TEMPLATES.length, 11);
  assert.deepEqual(GROUPS.flatMap((group) => group.items).sort(), TEMPLATES.map(({ id }) => id).sort());
  for (const lang of ["ru", "uz", "en"]) {
    for (const indicator of Object.values(INDICATORS)) assert.ok(indicator.name[lang] && indicator.short[lang]);
    for (const template of TEMPLATES) assert.ok(template.name[lang] && template.short[lang]);
    for (const group of GROUPS) assert.ok(group.name[lang]);
  }
});

test("moving averages, bands and channels are what their definitions say", () => {
  const set = setOf([1, 2, 3, 4, 5, 6]);
  assert.deepEqual(series(set, of("sma", { n: 3 })), [null, null, 2, 3, 4, 5]);
  assert.deepEqual(series(set, of("ema", { n: 3 })), [null, null, 2, 3, 4, 5]);
  close(series(set, of("bbu", { n: 3, k: 2 }))[2], 2 + 2 * Math.sqrt(2 / 3));
  close(series(set, of("bbl", { n: 3, k: 2 }))[2], 2 - 2 * Math.sqrt(2 / 3));
  // The channel is the days BEFORE this one, or a new high could never cross it.
  assert.deepEqual(series(set, of("hh", { n: 3 })), [null, null, null, 3, 4, 5]);
  assert.deepEqual(series(set, of("ll", { n: 3 })), [null, null, null, 1, 2, 3]);
  assert.deepEqual(series(set, of("chg")).slice(0, 3), [null, 100, 50]);
});

test("RSI is Wilder's, the stochastic is the raw %K", () => {
  // The worked example of Wilder's RSI(14) from StockCharts' ChartSchool.
  const closes = [44.3389, 44.0902, 44.1497, 43.6124, 44.3278, 44.8264, 45.0955, 45.4245, 45.8433, 46.0826, 45.8931, 46.0328, 45.614, 46.282, 46.282, 46.0028, 46.0328, 46.4116, 46.2222, 45.6439];
  const rsi = series(setOf(closes), of("rsi"));
  assert.equal(rsi[13], null);
  [70.53, 66.32, 66.55, 69.41, 66.36, 57.97].forEach((expected, i) => close(rsi[14 + i], expected, 0.06));
  const stoch = series(setOf([[5, 10, 0, 5], [5, 8, 4, 8], [8, 9, 7, 9]]), of("stk", { n: 3 }));
  assert.deepEqual(stoch, [null, null, 90]);
});

test("§8.19: on a year SMA(200) has a value on the first day, from the days before it", () => {
  const history = historyOf(walk(700));
  const year = barsFor(history, null, "D", "1y");
  const values = series(year, of("sma", { n: 200 }));
  assert.equal(values.length, year.bars.length);
  assert.ok(values.every((value) => value != null));
  close(values[0], year.full.slice(year.offset - 199, year.offset + 1).reduce((sum, bar) => sum + bar.close, 0) / 200);
});

const REPORTS = [
  { date: "2024-01-03", period: "2023Q3", net_income_yoy: 50, income_yoy: 10 },
  { date: "2024-01-09", period: "2023", net_income_yoy: -5, income_yoy: null },
];

test("§8.16: a report's figures are known from the day it is published, not earlier", () => {
  const history = historyOf(Array(10).fill(100), { reports: REPORTS });
  const set = barsFor(history, null, "D", "max");
  assert.deepEqual(series(set, of("rnp"), { history }), [null, null, 50, 50, 50, 50, -5, -5, -5, -5]);
  assert.deepEqual(series(set, of("rdays"), { history }), [null, null, 0, 1, 2, 5, 0, 1, 2, 3]);
  assert.deepEqual(series(set, of("rrev"), { history }).slice(5), [10, null, null, null, null]);
});

test("within the day a report counts from the next day: the hour it came out is not known", () => {
  const history = historyOf([100, 100, 100, 100], { reports: REPORTS });
  const intraday = { points: ["2024-01-03T10:00", "2024-01-04T10:00"].map((date) => ({ date, open: 1, high: 1, low: 1, close: 1, volume: 1, value: 1 })) };
  const set = barsFor(history, intraday, "H", "1w");
  const values = series(set, of("rnp"), { history });
  assert.equal(values[0], null);
  assert.equal(values.at(-1), 50);
});

test("a crossing needs yesterday on the other side; above and below do not", () => {
  const set = setOf([1, 3, 3, 1, 2, 3]);
  const level = (op) => [...signals(set, [rule(of("close"), op, num(2))], "all")];
  assert.deepEqual(level("gt"), [0, 1, 1, 0, 0, 1]);
  assert.deepEqual(level("lt"), [1, 0, 0, 1, 0, 0]);
  assert.deepEqual(level("xa"), [0, 1, 0, 0, 0, 1]);
  assert.deepEqual(level("xb"), [0, 0, 0, 1, 0, 0]);
  const both = [rule(of("close"), "gt", num(2)), rule(of("close"), "xa", num(2))];
  assert.deepEqual([...signals(set, both, "all")], [0, 1, 0, 0, 0, 1]);
  assert.deepEqual([...signals(set, both, "any")], [0, 1, 1, 0, 0, 1]);
  assert.deepEqual([...signals(set, [], "all")], [0, 0, 0, 0, 0, 0]);
});

test("a crossing on the period's first day is judged by the day before the period", () => {
  const set = barsFor(historyOf([...Array(30).fill(1), 3, 3, 3]), null, "D", "max");
  const cut = { ...set, offset: 30, bars: set.full.slice(30) };
  assert.deepEqual([...signals(cut, [rule(of("close"), "xa", num(2))], "all")], [1, 0, 0]);
});

test("rules read as a sentence in three languages", () => {
  const golden = templateById("trsi").strategy;
  assert.equal(ruleText(templateById("rsi").strategy.buy[0], "ru"), "RSI(14) пересекает вниз 30");
  assert.equal(rulesText(golden.buy, golden.buyMode, "ru"), "Цена выше SMA(200) и RSI(14) пересекает вниз 40");
  assert.equal(rulesText(templateById("rep").strategy.sell, "any", "ru"), "Прибыль г/г ниже 0 или Цена пересекает вниз SMA(50)");
  assert.equal(ruleText(rule(of("bbu", { k: 2.5 }), "gt", num(1.5)), "ru"), "BB верх(20, 2,5) выше 1,5");
  assert.equal(ruleText(rule(of("rsi"), "xb", num(30)), "en"), "RSI(14) crosses below 30");
  assert.match(ruleText(rule(of("rsi"), "xb", num(30)), "uz"), /RSI\(14\).*30/);
});

test("§4в.7: a rule says how many days its indicator needs and how many there are", () => {
  const set = setOf(walk(120));
  const [missing] = missingHistory(set, [rule(of("close"), "gt", of("sma", { n: 200 }))]);
  assert.equal(missing.text.ru, "Нужно 200 дней истории, есть 120");
  assert.deepEqual([missing.index, missing.need, missing.have], [0, 200, 120]);
  assert.equal(missing.text.en, "Needs 200 days of history, there are 120");
  assert.deepEqual(missingHistory(set, templateById("sma").strategy.buy), []);
  assert.equal(missingHistory(setOf(walk(120), {}, "W"), [rule(of("sma", { n: 50 }), "gt", num(1))])[0].text.ru, "Нужно 50 недель истории, есть 24");
});
