import test from "node:test";
import assert from "node:assert/strict";
import { barsFor } from "../frontend/src/lib/backtest/bars.js";
import { compareIndustries, compareSecurities, compareStrategies } from "../frontend/src/lib/backtest/compare.js";
import { runBacktest } from "../frontend/src/lib/backtest/engine.js";
import { monteCarlo } from "../frontend/src/lib/backtest/montecarlo.js";
import { GOALS, applyParameter, optimize, parameters, rangeFor } from "../frontend/src/lib/backtest/optimize.js";
import { statistics } from "../frontend/src/lib/backtest/stats.js";
import { TEMPLATES, templateById } from "../frontend/src/lib/backtest/templates.js";
import { runTask } from "../frontend/src/lib/backtest/tasks.js";
import { PLAIN, SETTINGS, close, historyOf, walk, weekdays } from "./backtest-history.js";

const ACCOUNT = { ...PLAIN, capital: 1e7, feePct: 0.25, slippagePct: 0.3, liquidity: true, dividends: true };
const RISK = { stop: 8, take: 20, maxHold: 0, partPct: 0, partGain: 0 };

// ---- §6г ------------------------------------------------------------------

const grown = (() => { let value = 1e6; return walk(1000, 13).map(([, , , price], i, rows) => (value *= i ? price / rows[i - 1][3] : 1)); })();

test("§8.8: the same link gives the same thousand histories, a new seed gives others", () => {
  const first = monteCarlo(grown);
  assert.deepEqual(first, monteCarlo(grown));
  assert.notDeepEqual(first.final, monteCarlo(grown, { seed: 2 }).final);
  assert.equal(first.runs, 1000);
  assert.equal(first.histogram.bins.reduce((sum, count) => sum + count, 0), 1000);
});

test("§8.8: over a long period the median is close to what really happened", () => {
  const { final, real, rankPct } = monteCarlo(grown);
  // Close on the scale of the histories themselves: well inside their middle half.
  assert.ok(rankPct > 25 && rankPct < 75, `rank ${rankPct}`);
  assert.ok(Math.abs(Math.log1p(final.median / 100) - Math.log1p(real / 100)) < 0.25, `${final.median} against ${real}`);
});

test("§6г: blocks of 20 days keep their order", () => {
  // Returns 0,1,2,…: inside a block each is one more than the last.
  const equity = [1];
  for (let i = 0; i < 200; i += 1) equity.push(equity.at(-1) * (1 + i / 1e5));
  const { path } = monteCarlo(equity, { runs: 1, keepPath: true });
  const steps = path.slice(1).map((value, i) => Math.floor((value / path[i] - 1) * 1e5 + 0.5));
  assert.equal(steps.length, 200);
  for (let block = 0; block < 10; block += 1) {
    const part = steps.slice(block * 20, block * 20 + 20);
    assert.deepEqual(part, part.map((_, i) => part[0] + i));
  }
  assert.ok(new Set(steps.filter((_, i) => i % 20 === 0)).size > 5);
});

test("§6г: the corridor holds the median, and a period under 20 days still works", () => {
  const { bands, drawdown, final, lossPct, verdict } = monteCarlo(grown);
  for (const at of [1, 500, 999]) assert.ok(bands.p5[at] <= bands.p25[at] && bands.p25[at] <= bands.p50[at] && bands.p50[at] <= bands.p75[at] && bands.p75[at] <= bands.p95[at]);
  assert.ok(drawdown.worst5 <= drawdown.median && drawdown.median < 0 && final.worst5 < final.median && lossPct >= 0);
  assert.equal(verdict, "typical");
  const short = monteCarlo([100, 101, 99, 103]);
  assert.ok(Number.isFinite(short.final.median));
  assert.equal(monteCarlo([100]), null);
});

// ---- §6а ------------------------------------------------------------------

const optimizing = (strategy, extra = {}) => {
  const history = historyOf(walk(500, 17));
  const set = barsFor(history, null, "D", "1y");
  return { set, history, settings: SETTINGS, account: ACCOUNT, strategy: { ...strategy, ...RISK, ...extra } };
};

test("§6а: the parameters of the rules and of the risk can be searched, each around its value", () => {
  const { strategy } = optimizing(templateById("trsi").strategy);
  const found = parameters(strategy);
  assert.deepEqual(found.map(({ id }) => id), ["buy.0.right.n", "buy.1.left.n", "buy.1.right.value", "sell.0.left.n", "sell.0.right.value", "stop", "take", "maxHold", "partGain", "partPct"]);
  assert.equal(found[0].text.ru, "Покупка: SMA — период");
  assert.equal(found[2].text.ru, "Покупка: RSI(14) пересекает вниз … (число)");
  for (const parameter of found) {
    const range = rangeFor(parameter);
    assert.ok(range.length <= 8 && range.length > 1 && range.includes(parameter.value), parameter.id);
    assert.deepEqual(range, [...new Set(range)].sort((a, b) => a - b));
  }
  assert.equal(applyParameter(strategy, "buy.1.right.value", 35).buy[1].right.value, 35);
  assert.equal(strategy.buy[1].right.value, 40);
});

test("the longest holding says what the interval counts: candles within a day, days otherwise", () => {
  const textAt = (interval) => parameters(templateById("sma").strategy, interval).find(({ id }) => id === "maxHold").text;
  for (const interval of ["D", "W", "M"]) assert.deepEqual(textAt(interval), { ru: "Держать до, дней", uz: "Ushlab turish, kun", en: "Hold up to, days" });
  for (const interval of ["m1", "m5", "m15", "m30", "H"]) assert.deepEqual(textAt(interval), { ru: "Держать до, свечей", uz: "Ushlab turish, sham", en: "Hold up to, candles" });
  assert.deepEqual(parameters(templateById("sma").strategy), parameters(templateById("sma").strategy, "D"));
});

test("no two parameters have the same text, in any language", () => {
  const sma = (n) => ({ id: "sma", params: { n } }), cross = (a, b) => ({ left: sma(a), op: "xa", right: sma(b) });
  const level = (value) => ({ left: { id: "rsi", params: { n: 14 } }, op: "xb", right: { id: "num", value } });
  const texts = (strategy, lang = "ru") => parameters({ buy: [], sell: [], ...strategy }).map(({ text }) => text[lang]);
  assert.deepEqual(texts({ buy: [cross(20, 50)] }).slice(0, 2), ["Покупка: SMA — период (20)", "Покупка: SMA — период (50)"]);
  assert.deepEqual(texts({ buy: [cross(20, 50), cross(20, 100)] }).slice(0, 4), ["Покупка: SMA — период (20, условие 1)", "Покупка: SMA — период (50)", "Покупка: SMA — период (20, условие 2)", "Покупка: SMA — период (100)"]);
  const hard = [...TEMPLATES.map(({ strategy }) => strategy), { buy: [cross(20, 20), cross(20, 20), level(30), level(30)], sell: [cross(20, 20), level(70), level(80)] }];
  for (const strategy of hard) for (const lang of ["ru", "uz", "en"]) assert.equal(new Set(texts(strategy, lang)).size, texts(strategy, lang).length, `${lang} ${texts(strategy, lang)}`);
});

test("§6а: every cell of the grid is the backtest with its two values", () => {
  const input = optimizing(templateById("sma").strategy);
  const grid = optimize({ ...input, x: "buy.0.left.n", y: "stop", goal: "netPct" });
  assert.equal(grid.cells.length, grid.xs.length * grid.ys.length);
  for (const cell of [grid.cells[0], grid.cells.at(-1), grid.best]) {
    const strategy = applyParameter(applyParameter(input.strategy, "buy.0.left.n", cell.x), "stop", cell.y);
    const stats = statistics(runBacktest({ ...input, strategy }), { capital: ACCOUNT.capital, interval: "D" });
    assert.deepEqual([cell.netPct, cell.maxDrawdownPct, cell.trades], [stats.netPct, stats.maxDrawdownPct, stats.trades]);
  }
  assert.equal(grid.best.value, Math.max(...grid.cells.map((cell) => cell.value)));
  assert.ok(grid.cells.some((cell) => cell.current));
  assert.deepEqual(Object.keys(GOALS), ["netPct", "profitFactor", "calmar", "sharpe"]);
});

// ---- §6ж ------------------------------------------------------------------

const security = (ticker, seed, rest = {}) => {
  const { gaps, ...facts } = rest;
  return { history: historyOf(walk(400, seed).map((row, i) => (gaps?.(i) ? null : [...row, 1e6])), { ticker, name: ticker, sector: "banks", ...facts }), intraday: null };
};
const comparing = { interval: "D", period: "1y", account: ACCOUNT, settings: SETTINGS, strategy: { ...templateById("sma").strategy, ...RISK } };

test("§8.17: the row «Купить и держать» is the column «Купить и держать»", () => {
  const { rows } = compareStrategies({ ...comparing, ...security("A", 3), own: [] });
  assert.equal(rows.length, 11);
  const hold = rows.find((row) => row.id === "bh");
  assert.ok(hold.stats.trades === 1);
  for (const row of rows) assert.equal(row.buyHoldPct, hold.stats.netPct);
  close(hold.difference, 0);
});

test("§5в, §6ж: saved strategies come first with their own risk, unsaved rules before them", () => {
  const own = [{ id: "7", name: "Моя", strategy: { ...templateById("sma").strategy, stop: 3 } }];
  const { rows } = compareStrategies({ ...comparing, ...security("A", 3), own, current: { ...templateById("rsi").strategy, ...RISK } });
  assert.deepEqual(rows.slice(0, 3).map((row) => row.id), ["current", "my:7", "sma"]);
  const alone = runBacktest({ ...comparing, set: barsFor(security("A", 3).history, null, "D", "1y"), history: security("A", 3).history, strategy: own[0].strategy });
  assert.equal(rows[1].stats.final, alone.equity.at(-1));
});

test("§8.17: an industry of one security is that security", () => {
  const items = [security("A", 3)];
  const [alone] = compareSecurities({ ...comparing, items }).rows;
  const [industry] = compareIndustries({ ...comparing, items }).rows;
  assert.deepEqual(industry.stats, alone.stats);
  assert.equal(industry.buyHoldPct, alone.buyHoldPct);
  assert.deepEqual(industry.curve, alone.curve);
  const { rows: [mixed] } = compareIndustries({ ...comparing, items: [...items, { ...security("C", 7), history: { ...security("C", 7).history, candles: [] } }] });
  assert.deepEqual([mixed.count, mixed.members.length], [1, 2], "a share without a history takes no part of the capital and is not counted");
  assert.deepEqual(mixed.stats, alone.stats);
});

test("§6ж: the industry's capital is shared equally, its line is the sum on the same dates", () => {
  const items = [security("A", 3), security("B", 5, { gaps: (i) => i % 5 === 2 })];
  const { rows: [industry] } = compareIndustries({ ...comparing, items });
  const half = { ...comparing, account: { ...ACCOUNT, capital: ACCOUNT.capital / 2 } };
  const parts = compareSecurities({ ...half, items }).rows;
  close(industry.stats.final, parts[0].stats.final + parts[1].stats.final, 1e-3);
  assert.equal(industry.stats.trades, parts[0].stats.trades + parts[1].stats.trades);
  assert.equal(industry.members.length, 2);
  assert.equal(industry.best.ticker, parts[0].stats.netPct > parts[1].stats.netPct ? "A" : "B");
  assert.equal(industry.curve.length, new Set(industry.curve.map(({ time }) => time)).size);
});

test("§8.29: a security that left counts in its industry for the time it traded", () => {
  const gone = security("GONE", 5, { gaps: (i) => i > 300, halted: true });
  const { rows: [industry] } = compareIndustries({ ...comparing, items: [security("A", 3), gone] });
  assert.deepEqual(industry.members.map((member) => [member.ticker, Boolean(member.stats)]), [["A", true], ["GONE", true]]);
  const long = security("LONG", 5, { gaps: (i) => i > 100, halted: true });
  const { rows } = compareSecurities({ ...comparing, items: [long, security("A", 3)] });
  assert.deepEqual(rows.map((row) => [row.id, row.ineligible?.code ?? null]), [["A", null], ["LONG", "empty"]]);
});

test("§4в.7: securities that cannot be tested stand last, without figures but with the reason", () => {
  const items = [security("THIN", 4, { gaps: (i) => i > 340 && i % 10 }), security("NEW", 4, { gaps: (i) => i < 350 }), security("A", 3)];
  const { rows } = compareSecurities({ ...comparing, items });
  assert.equal(rows[0].id, "A");
  assert.deepEqual(rows.slice(1).map((row) => [row.id, row.stats, row.ineligible.text.ru]).sort(), [["NEW", null, "Мало истории"], ["THIN", null, "Бумагу почти не торгуют, бэктест будет недостоверным"]]);
});

test("§6ж: turnover, RSI and distance to SMA(200) stand beside each security", () => {
  const [row] = compareSecurities({ ...comparing, items: [security("A", 3)] }).rows;
  assert.ok(row.measures.turnover > 0 && row.measures.rsi > 0 && row.measures.rsi < 100 && Number.isFinite(row.measures.trendPct));
  assert.deepEqual([row.measures.level, row.measures.sharePct], [3, 100]);
});

test("the worker's tasks are these functions by name", () => {
  assert.deepEqual(runTask("monteCarlo", { equity: grown }), monteCarlo(grown));
  assert.equal(runTask("compareSecurities", { ...comparing, items: [security("A", 3)] }).rows.length, 1);
  assert.throws(() => runTask("nothing", {}), /nothing/);
});

test("§3: five years of days are tested in under 100 ms", () => {
  const history = historyOf(walk(1250, 23), { days: weekdays(1250) });
  const set = barsFor(history, null, "D", "max");
  runBacktest({ ...comparing, set, history });
  // The quickest of five in processor time: the other tests share the machine.
  const took = Array.from({ length: 5 }, () => {
    const from = process.cpuUsage();
    runBacktest({ ...comparing, set: barsFor(history, null, "D", "max"), history: { ...history } });
    const { user, system } = process.cpuUsage(from);
    return (user + system) / 1000;
  });
  assert.ok(Math.min(...took) < 100, `${took} ms`);
});
