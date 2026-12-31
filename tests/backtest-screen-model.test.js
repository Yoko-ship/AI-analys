import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldProblem, numberText, parseNumber } from "../frontend/src/features/backtest/ui/numberText.js";
import { amount, dateText, duration, percent, shares } from "../frontend/src/features/backtest/model/format.js";
import { change, openState, strategyName } from "../frontend/src/features/backtest/model/state.js";
import { sameStrategy, suggestedName } from "../frontend/src/features/backtest/model/strategy.js";
import { findSecurities, matchParts } from "../frontend/src/features/backtest/model/search.js";
import { mergeEvents, overLogo } from "../frontend/src/features/backtest/model/events.js";
import { withShortNames } from "../frontend/src/features/backtest/model/names.js";
import { sortRows } from "../frontend/src/features/backtest/model/sorting.js";

const plain = (text) => text.replace(/\s/g, " ");

test("a number half typed is not a number yet, and a comma is a decimal mark", () => {
  assert.equal(parseNumber("0,5"), 0.5);
  assert.equal(parseNumber("0,"), 0);
  assert.equal(parseNumber("10 000 000"), 1e7);
  assert.equal(parseNumber(""), null);
  for (const text of ["-", "5a", "1.2.3", ","]) assert.ok(Number.isNaN(parseNumber(text)), text);
});

test("a field at rest reads as the reader's own number", () => {
  assert.equal(numberText(0.25, "ru"), "0,25");
  assert.equal(numberText(0.25, "en"), "0.25");
  assert.equal(plain(numberText(10000000, "ru", { grouped: true })), "10 000 000");
  assert.equal(numberText(0, "ru", { optional: true }), "", "an unused setting is an empty field");
  assert.equal(numberText(0, "ru"), "0");
});

test("sums, shares, changes and dates in each language", () => {
  assert.equal(plain(amount(10_000_000, "ru")), "10 млн");
  assert.equal(plain(amount(44_640_000, "ru")), "44,6 млн");
  assert.equal(plain(amount(44_640_000, "en")), "44.6 M");
  assert.equal(plain(amount(999_960, "ru")), "1 млн", "never «1000 тыс»");
  assert.equal(plain(shares(4300, "ru")), "4,3 тыс шт");
  assert.equal(percent(24.04, "ru"), "+24%");
  assert.equal(percent(-0.01, "ru"), "0%");
  assert.equal(plain(dateText(Date.UTC(2026, 11, 18) / 1000, "ru")), "18 дек. 26 г.");
  assert.match(plain(dateText(Date.UTC(2026, 11, 18, 10, 5) / 1000, "ru", { hours: true })), /18 дек\. 26 г\., 10:05/);
  assert.equal(plain(dateText(Date.UTC(2026, 11, 18) / 1000, "uz")), "18 dek 26");
});

test("a trade lasts minutes, hours or days", () => {
  assert.equal(plain(duration(5 * 60, "ru")), "5 мин");
  assert.equal(plain(duration(90 * 60, "ru")), "1,5 ч");
  assert.equal(plain(duration(17 * 86400, "ru")), "17 дн.");
});

test("an interval keeps a period it allows and takes its own otherwise", () => {
  const day = change(openState({}), { type: "period", period: "3y" });
  assert.equal(day.interval, "D");
  assert.equal(change(day, { type: "interval", interval: "W" }).period, "3y");
  assert.equal(change(day, { type: "interval", interval: "m1" }).period, "1d");
  assert.equal(change(day, { type: "period", period: "nonsense" }).period, "3y");
});

test("a template brings its rules and leaves the risk; changing a rule makes them the reader's own", () => {
  let state = change(openState({}), { type: "risk", key: "stop", value: 8 });
  state = change(state, { type: "template", id: "rsi" });
  assert.equal(state.strategy.stop, 8);
  assert.equal(strategyName(state, [], "ru"), "RSI перепроданность");
  const [rule] = state.strategy.buy;
  const edited = change(state, { type: "rule", side: "buy", index: 0, rule: { ...rule, right: { id: "num", value: 25 } } });
  assert.equal(edited.template, null);
  assert.equal(strategyName(edited, [], "ru"), "Свои правила");
  assert.equal(suggestedName(edited, [], "ru"), "RSI перепроданность — моя");
  // Put back as it was, it is the template again: a name says what the rules are.
  assert.equal(strategyName(change(edited, { type: "rule", side: "buy", index: 0, rule }), [], "ru"), "RSI перепроданность");
});

test("no more than four conditions a side, and none left is no template", () => {
  let state = change(openState({}), { type: "template", id: "rsi" });
  for (let i = 0; i < 6; i += 1) state = change(state, { type: "addRule", side: "buy" });
  assert.equal(state.strategy.buy.length, 4);
  const cleared = change(state, { type: "clearRules" });
  assert.deepEqual([cleared.strategy.buy, cleared.strategy.sell, cleared.template], [[], [], null]);
  assert.deepEqual(change(cleared, { type: "restore", state }).strategy, state.strategy);
});

test("a saved strategy is known by what it does, whatever order its fields came in", () => {
  const state = change(change(openState({}), { type: "template", id: "macd" }), { type: "risk", key: "take", value: 20 });
  const saved = { id: 1, name: "Моя", strategy: Object.fromEntries(Object.entries(state.strategy).reverse()) };
  assert.ok(sameStrategy(saved.strategy, state.strategy));
  assert.ok(!sameStrategy({ ...saved.strategy, take: 21 }, state.strategy));
  const loaded = change(openState({}), { type: "load", saved });
  assert.equal(strategyName(loaded, [saved], "ru"), "Моя");
  assert.equal(suggestedName(change(loaded, { type: "risk", key: "take", value: 15 }), [saved], "ru"), "Моя");
  assert.equal(suggestedName(change(loaded, { type: "clearRules" }), [], "ru"), "Моя стратегия 1");
});

const ITEMS = [
  { ticker: "SQBN", name: "Sanoatqurilishbank", sector_label: "Банки" }, { ticker: "HMKB", name: "Hamkorbank", sector_label: "Банки" },
  { ticker: "URTS", name: "O‘zRTXB", sector_label: "Биржа" }, { ticker: "AURT", name: "Aurum", sector_label: "Металлургия" }, { ticker: "BNKX", name: "Leasing", sector_label: "Лизинг" },
];
const found = (query, recent = []) => findSecurities(ITEMS, query, recent).items.map((item) => item.ticker);

test("the search goes by the ticker's beginning, the ticker, the name and the industry", () => {
  assert.deepEqual(found("urt"), ["URTS", "AURT"]);
  assert.deepEqual(found("банк"), ["SQBN", "HMKB"]);
  assert.deepEqual(found("bank"), ["SQBN", "HMKB"]);
  assert.deepEqual(found("ozrtxb"), ["URTS"], "an apostrophe is not needed to find a name");
  assert.deepEqual(found("nothing"), []);
  const open = findSecurities(ITEMS, "", ["AURT", "GONE", "URTS"]);
  assert.deepEqual(open.items.slice(0, 2).map((item) => item.ticker), ["AURT", "URTS"]);
  assert.equal(open.recent, 2);
  assert.equal(open.items.length, ITEMS.length, "a recent one is not listed twice");
});

const NAMED = withShortNames([
  { ticker: "HMKB", name: "\"HAMKORBANK\" aksiyadorlik-tijorat banki", sector_label: "Банки" }, { ticker: "UZTL", name: "\"O‘zbektelekom\" aksiyadorlik kompaniyasi", sector_label: "Связь" },
  { ticker: "KVTS", name: "\"Kvarts\" aksiyadorlik jamiyati", sector_label: "Стройматериалы" }, { ticker: "IPTB", name: "\"Ipoteka-bank\" aksiyadorlik tijorat ipoteka banki", sector_label: "Банки" },
]);

test("a security is found by its Russian name, by its short one and by the full one", () => {
  const named = (query) => findSecurities(NAMED, query).items.map((item) => item.ticker);
  for (const [query, ticker] of [["хамкор", "HMKB"], ["Хамкорбанк", "HMKB"], ["узбектелеком", "UZTL"], ["кварц", "KVTS"], ["ипотека", "IPTB"], ["Kvarts", "KVTS"], ["aksiyadorlik kompaniyasi", "UZTL"]]) assert.equal(named(query)[0], ticker, query);
  assert.deepEqual(named("связь"), ["UZTL"], "the industry is still looked in");
  assert.deepEqual(named("абракадабра"), []);
  assert.deepEqual(matchParts("Hamkorbank", "хамкор"), ["Hamkorbank", "", ""], "nothing is marked where the letters are others");
});

test("the official name is written short and kept whole beside it", () => {
  assert.deepEqual(NAMED.map(({ name }) => name), ["Hamkorbank", "O‘zbektelekom", "Kvarts", "Ipoteka-bank"]);
  assert.match(NAMED[1].fullName, /aksiyadorlik kompaniyasi/);
});

test("a field says what may be typed in it, and what the calculation goes on with", () => {
  const stop = { min: 0, max: 99, optional: true, value: 8, lang: "ru" }, capital = { min: 1000, max: 1e13, whole: true, value: 1e7, lang: "ru" };
  const say = (text, field, left = true) => { const found = fieldProblem(text, field, left); return found && plain(found); };
  assert.equal(say("-5", stop), "Число от 0 до 99 или пусто. В расчёте остаётся 8.");
  assert.equal(say("500", stop), "Число от 0 до 99 или пусто. В расчёте остаётся 8.");
  assert.equal(say("abc", { ...stop, value: 0 }), "Число от 0 до 99 или пусто. В расчёте: не задано.");
  assert.equal(say("0", capital, false), "Целое число от 1 000 до 10 000 000 000 000. В расчёте остаётся 10 000 000.");
  assert.match(say("5,5", capital), /^Целое число/);
  assert.equal(say("", capital), null, "an emptied field shows its number again");
  assert.equal(say("abc", { ...stop, kept: false }), "Число от 0 до 99 или пусто.");
  for (const text of ["", "8", "0,5", "0,", "99"]) assert.equal(say(text, stop), null, text);
  // Half typed is not wrong while it is being typed; left so, it is.
  for (const text of ["1", "10", "250"]) assert.equal(say(text, capital, false), null, text);
  assert.ok(say("250", capital));
  assert.equal(say("-", { min: -1e12, max: 1e12, value: 5, lang: "ru" }, false), null);
  assert.equal(say("x", { min: -1e12, max: 1e12, value: 5, lang: "ru" }), "Введите число. В расчёте остаётся 5.");
  for (const lang of ["uz", "en"]) assert.doesNotMatch(fieldProblem("abc", { ...stop, lang }, true), /[А-Яа-я]/);
});

test("a badge over the library's name stands higher, and only where that name is", () => {
  assert.deepEqual([overLogo(8), overLogo(50), overLogo(58), overLogo(300)], [true, true, false, false]);
});

test("what matched is marked", () => {
  assert.deepEqual(matchParts("Hamkorbank", "korb"), ["Ham", "korb", "ank"]);
  assert.deepEqual(matchParts("O‘zRTXB", "ozr"), ["", "O‘zR", "TXB"]);
  assert.deepEqual(matchParts("Hamkorbank", "xyz"), ["Hamkorbank", "", ""]);
});

test("badges closer than 22 px are one with a number, and part again when there is room", () => {
  const at = (...places) => mergeEvents(places.map((x, id) => ({ x, event: { id } }))).map((badge) => badge.events.length);
  assert.deepEqual(at(0, 10, 40), [2, 1]);
  assert.deepEqual(at(0, 22, 44), [1, 1, 1]);
  assert.deepEqual(at(0, 15, 30, 45), [2, 2], "a chain of close ones is not one badge across the chart");
});

test("a table sorts by any column, with what has no figure last both ways", () => {
  const rows = [{ net: 1 }, { net: null }, { net: 5 }];
  assert.deepEqual(sortRows(rows, "net", -1).map((row) => row.net), [5, 1, null]);
  assert.deepEqual(sortRows(rows, "net", 1).map((row) => row.net), [1, 5, null]);
});

test("every text of the screen exists in all three languages, in the same shape", async () => {
  const { COPY } = await import("../frontend/src/features/backtest/model/strategy.js");
  const shape = (value) => (Array.isArray(value) ? value.map(shape) : typeof value === "object" ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, shape(value[key])])) : typeof value);
  assert.deepEqual(shape(COPY.uz), shape(COPY.ru));
  assert.deepEqual(shape(COPY.en), shape(COPY.ru));
});
