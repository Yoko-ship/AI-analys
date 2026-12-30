import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { barsFor } from "../frontend/src/lib/backtest/bars.js";
import { eligibility } from "../frontend/src/lib/backtest/eligibility.js";
import { daysToSell, daysToSellText, levelAt } from "../frontend/src/lib/backtest/liquidity.js";
import { SETTINGS, close, historyOf, weekdays } from "./backtest-history.js";

const steady = (count, turnover, trades = 50) => historyOf(Array.from({ length: count }, () => [100, 100, 100, 100, turnover / 100, turnover, trades]));

test("§4а: the level is the worst of the three measures", () => {
  assert.equal(levelAt(steady(80, 1e8, 20), null, SETTINGS).level, 3);
  assert.equal(levelAt(steady(80, 0.99e8, 20), null, SETTINGS).level, 2);
  assert.equal(levelAt(steady(80, 1e9, 19), null, SETTINGS).level, 2);
  assert.equal(levelAt(steady(80, 1e9, 4), null, SETTINGS).level, 1);
  assert.equal(levelAt(steady(80, 9e6, 50), null, SETTINGS).level, 1);
  assert.deepEqual(levelAt(steady(80, 9e6, 5), null, SETTINGS).levels, { share: 3, turnover: 1, trades: 2 });
});

test("§4а: turnover and trades are the median of traded days times the share of such days", () => {
  const rows = Array.from({ length: 60 }, (_, i) => (i % 4 === 3 ? null : [100, 100, 100, 100, 1, i === 0 ? 1e12 : 2e8, 40]));
  const { share, turnover, trades, traded, level } = levelAt(historyOf(rows), null, SETTINGS);
  assert.equal(traded, 45);
  close(share, 75);
  close(turnover, 1.5e8);                      // one huge deal does not move a median
  close(trades, 30);
  assert.equal(level, 2);
});

test("§8.31: the 60 days are the exchange's trading days, a Saturday among them", () => {
  const days = [...weekdays(65, "2024-01-01"), "2024-03-30"];
  const candles = historyOf(days.map((_, i) => (i === 65 ? [100, 100, 100, 100, 1e6, 1e8, 50] : null)), { days });
  const found = levelAt(candles, null, SETTINGS);
  assert.deepEqual([found.traded, found.days], [1, 60]);
  close(found.share, 100 / 60);
});

test("§8.26: the level on a date does not change when every later day is removed", () => {
  const rows = Array.from({ length: 200 }, (_, i) => [100, 100, 100, 100, 1, i < 120 ? 2e8 : 1e6, 30]);
  const history = historyOf(rows);
  for (const at of [70, 119, 121, 160]) {
    const date = history.market_days[at];
    const cut = { ...history, candles: history.candles.slice(0, at + 1), market_days: history.market_days.slice(0, at + 1) };
    assert.deepEqual(levelAt(history, date, SETTINGS), levelAt(cut, date, SETTINGS));
  }
  // The day itself is not known before it is over: its own turnover does not count.
  const loud = structuredClone(history);
  loud.candles[70][6] = 1;
  assert.deepEqual(levelAt(loud, history.market_days[70], SETTINGS), levelAt(history, history.market_days[70], SETTINGS));
});

test("§4а: days to sell are rounded up, and more than 250 is over a year", () => {
  assert.equal(daysToSell({ amount: 1e7, turnover: 6e6, participationPct: 10 }), 17);
  assert.equal(daysToSell({ amount: 1e7, turnover: 1e8, participationPct: 10 }), 1);
  assert.equal(daysToSell({ amount: 1e7, turnover: 0, participationPct: 10 }), Infinity);
  assert.equal(daysToSellText(17, "ru"), "17 дней");
  assert.equal(daysToSellText(250, "ru"), "250 дней");
  assert.equal(daysToSellText(251, "ru"), "год с лишним");
  assert.equal(daysToSellText(1, "en"), "1 day");
});

const tradedOf60 = (count) => historyOf(Array.from({ length: 200 }, (_, i) => (i < 140 || i >= 200 - count ? 100 : null)));
const reason = (history) => eligibility({ history, set: barsFor(history, null, "D", "1y"), settings: SETTINGS });

test("§8.33: 19 traded days of the last 60 give no result but an explanation, 20 give one", () => {
  assert.equal(reason(tradedOf60(20)), null);
  const { code, text } = reason(tradedOf60(19));
  assert.equal(code, "thin");
  assert.equal(text.ru, "Бумагу почти не торгуют, бэктест будет недостоверным");
  assert.ok(text.uz && text.en);
});

test("§4в.7: under 60 traded days in the whole history is too little history", () => {
  assert.equal(reason(historyOf(Array(59).fill(100))).text.ru, "Мало истории");
  assert.equal(reason(historyOf(Array(60).fill(100))), null);
});

test("§8.7: a period without a single trade says so", () => {
  const rows = Array.from({ length: 200 }, (_, i) => (i < 180 ? 100 : null));
  const history = historyOf(rows);
  const found = eligibility({ history, set: barsFor(history, null, "D", "1w"), settings: SETTINGS });
  assert.equal(found.code, "empty");
  assert.equal(found.text.ru, "За выбранный период по бумаге не было сделок");
});

test("§8.29: a security that left is judged by the days before it did", () => {
  const rows = Array.from({ length: 300 }, (_, i) => (i < 150 ? 100 : null));
  assert.equal(reason(historyOf(rows)).code, "thin");
  assert.equal(reason(historyOf(rows, { halted: true })), null);
});

test("§4а: the server measures a level the same way (tests/test_backtest_data.py), an unknown number of trades included", () => {
  const cases = JSON.parse(fs.readFileSync(new URL("./fixtures/backtest_levels.json", import.meta.url), "utf8"));
  for (const { name, candles, market_days, date, expected } of cases) {
    const found = levelAt({ candles, market_days }, date, SETTINGS);
    for (const [key, value] of Object.entries(expected)) {
      if (value === null) assert.equal(found[key], null, `${name}: ${key}`);
      else assert.ok(Math.abs(found[key] - value) <= 1e-5 * Math.max(1, value), `${name}: ${key} ${found[key]} against ${value}`);
    }
  }
});
