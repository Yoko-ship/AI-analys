import test from "node:test";
import assert from "node:assert/strict";
import { barsFor } from "../frontend/src/lib/backtest/bars.js";
import { runBacktest } from "../frontend/src/lib/backtest/engine.js";
import { reportReaction, statistics, trust } from "../frontend/src/lib/backtest/stats.js";
import { templateById } from "../frontend/src/lib/backtest/templates.js";
import { PLAIN, SETTINGS, close, historyOf, walk } from "./backtest-history.js";

const trade = (pnl, pnlPct, rest = {}) => ({ pnl, pnlPct, seconds: 86400, entryIndex: 0, exitIndex: 0, part: false, ...rest });
const result = (equity, trades = []) => ({ equity, trades, drawdown: [], costs: { fees: 12, slippage: 3, dividendTax: 1 }, dividends: { received: 5, accrued: 0 } });

test("§6: profit, risk and trades of a run", () => {
  const equity = [100, 110, 99, 120];
  const stats = statistics(result(equity, [trade(30, 30, { entryIndex: 0, exitIndex: 1 }), trade(-5, -5, { entryIndex: 2, exitIndex: 2 }), trade(-5, -4, { entryIndex: 2, exitIndex: 2 })]), { capital: 100, interval: "D" });
  assert.deepEqual([stats.net, stats.netPct, stats.final, stats.trades], [20, 20, 120, 3]);
  close(stats.maxDrawdownPct, -10);
  close(stats.maxDrawdown, -11);
  close(stats.recovery, 20 / 11);
  close(stats.profitFactor, 3);
  assert.deepEqual([stats.grossProfit, stats.grossLoss, stats.losingStreak, stats.wins], [30, 10, 2, 1]);
  close(stats.winRate, 100 / 3);
  close(stats.exposurePct, 75);                 // the third candle is counted once for two rows
  assert.deepEqual([stats.best, stats.worst, stats.averageWin, stats.averageLoss, stats.payoff], [30, -5, 30, -5, 6]);
  close(stats.cagr, (1.2 ** (250 / 4) - 1) * 100);
});

test("§5а: yearly figures follow the interval", () => {
  const equity = [100, 101, 100.5, 102, 103];
  const sharpe = (interval) => statistics(result(equity), { capital: 100, interval }).sharpe;
  close(sharpe("D") / sharpe("W"), Math.sqrt(250 / 52));
  close(sharpe("m30") / sharpe("D"), Math.sqrt(12));
});

test("a run without trades or losses divides by nothing", () => {
  const idle = statistics(result([100, 100, 100]), { capital: 100, interval: "D" });
  assert.deepEqual([idle.net, idle.trades, idle.profitFactor, idle.sharpe, idle.sortino, idle.recovery, idle.winRate], [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(statistics(result([100, 110], [trade(10, 10)]), { capital: 100, interval: "D" }).profitFactor, Infinity);
  assert.equal(statistics(result([]), { capital: 100, interval: "D" }).net, 0);
});

// ---- §4а: how far to trust a result ----------------------------------------

const history = historyOf(Array(100).fill(100));
const set = barsFor(history, null, "D", "max");
const judged = (liquidity = {}, { trades = 12, halted = false, of: data = history, over = set } = {}) => trust(
  { trades: Array(trades).fill(trade(1, 1)), openPosition: halted ? { halted } : null,
    liquidity: { enabled: true, level: 3, wanted: 1, filledPct: 100, longestSellDays: 0, unsold: 0, ...liquidity } }, { set: over, history: data });
const verdict = (...args) => { const { level, reasons } = judged(...args); return [level, reasons.map(({ code }) => code)]; };

test("trust: every line of the table, at its boundary", () => {
  assert.deepEqual(verdict(), [3, []]);
  assert.deepEqual(verdict({ level: 1 }), [1, ["low_liquidity"]]);
  assert.deepEqual(verdict({ level: 2 }), [2, ["medium_liquidity"]]);
  assert.deepEqual(verdict({ tooDear: true, filledPct: 0 }), [3, []], "a purchase too dear for the money says nothing of the market");
  assert.deepEqual(verdict({ filledPct: 69.9 }), [1, ["bought"]]);
  assert.deepEqual(verdict({ filledPct: 70 }), [2, ["bought"]]);
  assert.deepEqual(verdict({ filledPct: 95 }), [3, []]);
  assert.deepEqual(verdict({ longestSellDays: 15 }), [1, ["slow_sale"]]);
  assert.deepEqual(verdict({ longestSellDays: 14 }), [2, ["slow_sale"]]);
  assert.deepEqual(verdict({ longestSellDays: 4 }), [3, []]);
  assert.deepEqual(verdict({ unsold: 5 }), [1, ["unsold"]]);
  assert.deepEqual(verdict({ enabled: false, level: 2 }), [1, ["liquidity_off", "medium_liquidity"]]);
  assert.deepEqual(verdict({ enabled: false, level: 3 }), [3, []]);
  assert.deepEqual(verdict({}, { trades: 9 }), [2, ["few_trades"]]);
  assert.deepEqual(verdict({}, { halted: true }), [1, ["halted"]]);
});

test("trust: under 60 traded days in the period it is low, and the figures are grey", () => {
  const month = barsFor(history, null, "D", "1m");
  const found = judged({}, { over: month });
  assert.equal(found.level, 1);
  assert.equal(found.muted, true);
  assert.equal(found.reasons[0].text.ru, `в периоде всего ${found.days} ${found.days === 21 ? "день" : found.days % 10 > 1 && found.days % 10 < 5 ? "дня" : "дней"} с торгами`);
  assert.equal(judged().muted, false);
});

test("trust: the reasons read as in the specification, in three languages", () => {
  const text = (liquidity, options) => judged(liquidity, options).reasons.map((reason) => reason.text.ru);
  assert.deepEqual(text({ level: 1, filledPct: 42.4, longestSellDays: 23, unsold: 1 }), ["бумагу редко торгуют", "купить удавалось только на 42% нужной суммы", "одна из продаж растянулась на 23 дня", "к концу периода продать всё не успели"]);
  assert.deepEqual(text({}, { halted: true }), ["торги прекращены, продать могло не получиться"]);
  assert.deepEqual(text({}, { trades: 3 }), ["мало сделок: 3"]);
  for (const reason of judged({ level: 2, filledPct: 80, longestSellDays: 6 }, { trades: 1 }).reasons) assert.ok(reason.text.uz && reason.text.en);
});

test("trust: a share hard to trade then and easier now says both", () => {
  const said = (then, now) => trust({ trades: Array(12).fill(trade(1, 1)), openPosition: null, liquidity: { enabled: true, level: then, wanted: 1, filledPct: 100, longestSellDays: 0, unsold: 0 } }, { set, history, levelNow: now });
  assert.equal(said(1, 3).reasons[0].text.ru, "на даты сделок бумагу торговали редко, сейчас ликвидность высокая");
  assert.equal(said(1, 2).reasons[0].text.ru, "на даты сделок бумагу торговали редко, сейчас ликвидность средняя");
  assert.equal(said(2, 3).reasons[0].text.ru, "на даты сделок ликвидность была средняя, сейчас высокая");
  for (const now of [1, null, undefined]) assert.equal(said(1, now).reasons[0].text.ru, "бумагу редко торгуют");
  assert.deepEqual([said(1, 3).level, said(1, 3).reasons[0].code], [1, "low_liquidity"], "how far to trust it is as before");
  assert.ok(said(1, 3).reasons[0].text.uz.includes("yuqori") && said(1, 3).reasons[0].text.en.includes("high"));
});

test("trust: a real run hands over everything the table needs", () => {
  const thin = historyOf(walk(300).map((row) => [...row, 50, 50000, 2]));
  const whole = barsFor(thin, null, "D", "max");
  const run = runBacktest({ set: whole, strategy: templateById("sma").strategy, account: { ...PLAIN, liquidity: true, capital: 1e6 }, history: thin, settings: SETTINGS });
  const { level, reasons } = trust(run, { set: whole, history: thin });
  assert.equal(level, 1);
  assert.ok(reasons.some(({ code }) => code === "low_liquidity"));
});

test("§5б: the reaction to reports is the price five traded days after against the day before", () => {
  const closes = [100, 100, 100, 110, 110, 110, 110, 120, 100, 100, 100, 100, 100, 90, 90];
  const data = historyOf(closes, { reports: [{ date: "2024-01-03" }, { date: "2024-01-11" }, { date: "2024-01-19" }] });
  const { count, average, positive } = reportReaction(data);
  assert.equal(count, 2);                       // the last one has no five days after it
  close(average, (20 - 25) / 2);
  assert.equal(positive, 1);
  assert.deepEqual(reportReaction(historyOf([])), { count: 0, average: null, positive: 0 });
});
