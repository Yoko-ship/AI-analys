import test from "node:test";
import assert from "node:assert/strict";
import { barsFor, isoOf } from "../frontend/src/lib/backtest/bars.js";
import { runBacktest } from "../frontend/src/lib/backtest/engine.js";
import { num, of } from "../frontend/src/lib/backtest/indicators.js";
import { TEMPLATES, templateById } from "../frontend/src/lib/backtest/templates.js";
import { PLAIN, SETTINGS, close, historyOf, walk, weekdays } from "./backtest-history.js";

const above = (value) => ({ left: of("close"), op: "gt", right: num(value) });
const below = (value) => ({ left: of("close"), op: "lt", right: num(value) });
const rules = (buy, sell = [], rest = {}) => ({ buy, sell, buyMode: "all", sellMode: "all", hold: false, ...rest });
const HOLD = templateById("bh").strategy;

function run(rows, strategy, { account = {}, interval = "D", period = "max", settings = SETTINGS, history = {} } = {}) {
  const data = Array.isArray(rows) ? historyOf(rows, history) : rows;
  const set = barsFor(data, null, interval, period);
  return { ...runBacktest({ set, strategy, account: { ...PLAIN, ...account }, history: data, settings }), set, data };
}
const LIQUID = { liquidity: true };

test("§4.1: a signal at the close trades at the next day's open", () => {
  const { trades } = run([[100], [100, 110, 100, 110], [120, 125, 118, 121], [90, 95, 80, 85], [70, 75, 60, 65]], rules([above(105)], [below(90)]));
  assert.equal(trades.length, 1);
  const [trade] = trades;
  assert.deepEqual([trade.entryIndex, trade.entryPrice, trade.exitIndex, trade.exitPrice, trade.reason], [2, 120, 4, 70, "signal"]);
  assert.equal(trade.quantity, Math.floor(1e6 / 120));
});

test("§8.3: no trade is dated on or before its signal, for every template", () => {
  const history = historyOf(walk(900, 11), { reports: [{ date: "2025-03-05", net_income_yoy: 40, income_yoy: 5 }, { date: "2025-08-01", net_income_yoy: -4, income_yoy: 5 }] });
  let seen = 0;
  for (const { id, strategy } of TEMPLATES) {
    for (const trade of run(history, strategy, { account: LIQUID, period: "3y" }).trades) {
      if (id !== "bh") { assert.ok(trade.signalTime < trade.entryTime, id); seen += 1; }
      if (trade.reason === "signal") assert.ok(trade.exitSignalTime < trade.exitTime, id);
    }
  }
  assert.ok(seen > 40, `only ${seen} trades`);
});

test("no look-ahead: cutting the later days off changes no earlier trade", () => {
  const rows = walk(500, 3);
  const whole = run(rows, templateById("macd").strategy, { account: LIQUID });
  const cut = run(rows.slice(0, 400), templateById("macd").strategy, { account: LIQUID });
  const settled = cut.trades.filter((trade) => trade.reason !== "end");
  assert.ok(settled.length > 5);
  assert.deepEqual(whole.trades.slice(0, settled.length), settled);
});

test("§4.3–4: whole shares, a share of the capital, a fee on each side and slippage against the buyer", () => {
  const { trades, costs, equity } = run([[100], [110], [100], [200], [200]], rules([above(105)], [above(150)]), { account: { sizePct: 50, feePct: 1, slippagePct: 2 } });
  const [trade] = trades;
  close(trade.entryPrice, 102);
  close(trade.exitPrice, 196);
  assert.equal(trade.quantity, Math.floor(5e5 / (102 * 1.01)));
  const fees = trade.quantity * (102 + 196) * 0.01;
  close(costs.fees, fees);
  close(costs.slippage, trade.quantity * (2 + 4));
  close(equity.at(-1), 1e6 + trade.quantity * (196 - 102) - fees);
  close(trade.pnl, equity.at(-1) - 1e6);
  close(trade.pnlPct, (trade.pnl / (trade.quantity * 102 * 1.01)) * 100);
});

test("§4.5: a stop fills at its level, or at the open when the day began below it", () => {
  const stop = { stop: 10 };
  const inside = run([[100], [110], [100, 101, 85, 95], [95]], rules([above(105)], [], stop)).trades[0];
  assert.deepEqual([inside.exitPrice, inside.exitIndex, inside.reason], [90, 2, "stop"]);
  const gap = run([[100], [110], [100, 101, 99, 100], [70, 80, 60, 75], [75]], rules([above(105)], [], stop)).trades[0];
  assert.deepEqual([gap.exitPrice, gap.exitIndex], [70, 3]);
});

test("§4.5: a take fills at its level or at a better open, and a stop goes first on a day that saw both", () => {
  const take = { take: 10 };
  close(run([[100], [110], [100, 115, 99, 100], [100]], rules([above(105)], [], take)).trades[0].exitPrice, 110);
  assert.equal(run([[100], [110], [100, 100, 99, 100], [130, 131, 129, 130], [100]], rules([above(105)], [], take)).trades[0].exitPrice, 130);
  assert.equal(run([[100], [110], [100, 115, 85, 100], [100]], rules([above(105)], [], { take: 10, stop: 10 })).trades[0].reason, "stop");
});

test("§5: «hold up to N days» sells at the close of the Nth candle after the purchase", () => {
  const [trade] = run([[100], [110], [100], [101], [102], [103], [104]], rules([above(109)], [], { maxHold: 3 })).trades;
  assert.deepEqual([trade.entryIndex, trade.exitIndex, trade.exitPrice, trade.reason], [2, 5, 103, "time"]);
});

test("§5: part of the position is sold once at +X%, in a row of its own", () => {
  const { trades } = run([[100], [110], [100], [100, 125, 100, 120], [125, 140, 125, 140], [140]], rules([above(105)], [], { partPct: 40, partGain: 20 }));
  assert.equal(trades.length, 2);
  assert.deepEqual([trades[0].part, trades[0].quantity, trades[0].exitPrice, trades[0].reason], [true, 4000, 120, "part"]);
  assert.deepEqual([trades[1].part, trades[1].quantity, trades[1].reason], [false, 6000, "end"]);
});

test("§4.6: what is held on the last day is sold at its close, «Конец периода»", () => {
  const { trades, openPosition } = run([[100], [110], [100], [130, 140, 120, 135]], rules([above(105)]));
  assert.deepEqual([trades[0].exitPrice, trades[0].reason, trades[0].exitIndex], [135, "end", 3]);
  assert.deepEqual([openPosition.quantity, openPosition.price], [10000, 135]);
});

test("§4.7: buy and hold runs from the first day's open to the last close with the same costs", () => {
  const { buyHold } = run([[100, 120, 100, 110], [110], [200]], rules([above(1e9)]), { account: { feePct: 1 } });
  const quantity = Math.floor(1e6 / 101);
  close(buyHold.equity.at(-1), 1e6 - quantity * 101 + quantity * 200 * 0.99);
  assert.deepEqual([buyHold.trades[0].entryIndex, buyHold.trades[0].exitIndex], [0, 2]);
  assert.deepEqual(run([[100], [110], [200]], HOLD).equity, run([[100], [110], [200]], HOLD).buyHold.equity);
});

test("§8.19: no trade opens before the period, though the indicators know what came before", () => {
  const history = historyOf(walk(900, 5));
  const { trades, set } = run(history, templateById("trsi").strategy, { period: "1y" });
  for (const trade of trades) assert.ok(trade.entryTime >= set.bars[0].time);
  const first = run(historyOf([...Array(300).fill([100]), ...Array(5).fill([100])]), rules([above(50)]), { period: "1w" });
  assert.equal(first.trades[0].entryIndex, 1);   // the period's first close is its first signal
});

test("a day without trades is no bar: the order waits for the next one that has some", () => {
  const { trades } = run([[100], [110], null, null, [120], [120]], rules([above(105)]));
  assert.equal(isoOf(trades[0].entryTime), weekdays(6)[4]);
});

// ---- §4а ------------------------------------------------------------------

test("§8.25: with liquidity off nothing of §4а is applied; on, no day takes over 10% of its volume", () => {
  const rows = walk(700, 21, { price: 1000 }).map((row, i) => [...row, 200 + ((i * 37) % 900)]);
  const open = run(rows, templateById("sma").strategy, { account: { liquidity: false, feePct: 0.25, slippagePct: 0.3, capital: 1e7 } });
  const unlimited = run(rows.map((row) => row.slice(0, 4)), templateById("sma").strategy, { account: { liquidity: false, feePct: 0.25, slippagePct: 0.3, capital: 1e7 } });
  assert.deepEqual(open.equity, unlimited.equity);
  assert.equal(open.liquidity.enabled, false);
  for (const strategy of [templateById("sma").strategy, { ...templateById("macd").strategy, stop: 5, partPct: 50, partGain: 5 }]) {
    const limited = run(rows, strategy, { account: { liquidity: true, feePct: 0.25, slippagePct: 0.3, capital: 1e7 } });
    assert.ok(limited.trades.length > 3);
    limited.liquidity.traded.forEach((quantity, i) => {
      if (i < limited.set.bars.length - 1) assert.ok(quantity <= limited.set.bars[i].volume * 0.1, `bar ${i}: ${quantity}`);
    });
    assert.ok(limited.liquidity.traded.some((quantity) => quantity > 0));
  }
});

test("§4а.1–2: a purchase is gathered over days, for no more than 14 calendar days", () => {
  const rows = [[100], [110], ...Array.from({ length: 18 }, () => [100, 100, 100, 100, 1000])];
  const { trades, liquidity } = run(rows, rules([above(105)]), { account: { ...LIQUID, capital: 1e6 }, settings: noFloors() });
  // 3.01–17.01: the 11 trading days within 14 calendar days of the first one.
  assert.equal(trades[0].quantity, 11 * 100);
  close(liquidity.filledPct, 11);
  close(liquidity.wanted, 1e6);
});

const noFloors = () => ({ ...SETTINGS, liquidity: { ...SETTINGS.liquidity, slippage_pct: { high: 0, medium: 0, low: 0 } } });

test("§4а.2: a sell signal drops what is not bought yet; buy and hold has no deadline", () => {
  const rows = [[100], [110], [100, 100, 100, 100, 1000], [100, 100, 80, 80, 1000], [90, 90, 90, 90, 1000], ...Array(30).fill([90, 90, 90, 90, 1000])];
  const { trades } = run(rows, rules([above(105)], [below(85)]), { account: { ...LIQUID, capital: 1e6 }, settings: noFloors() });
  assert.deepEqual([trades[0].quantity, trades[0].exitIndex, trades.length], [200, 5, 1]);
  const { buyHold } = run(Array(40).fill([100, 100, 100, 100, 1000]), rules([above(105)]), { account: LIQUID, settings: noFloors() });
  assert.equal(buyHold.trades[0].quantity, 4000);
});

test("§4а.3, 5: a stop that does not fit into the day goes on at the next opens, as one row", () => {
  const rows = [[100], [110, 110, 110, 110, 1e6], [100, 100, 100, 100, 1e6], [100, 100, 80, 85, 40000], [70, 70, 70, 70, 40000], [60, 60, 60, 60, 40000], [60]];
  const { trades, liquidity } = run(rows, rules([above(105)], [], { stop: 10 }), { account: LIQUID, settings: noFloors() });
  assert.equal(trades.length, 1);
  assert.equal(trades[0].quantity, 10000);
  close(trades[0].exitPrice, (4000 * 90 + 4000 * 70 + 2000 * 60) / 10000);
  assert.deepEqual([trades[0].exitIndex, trades[0].reason], [5, "stop"]);
  assert.equal(liquidity.longestSellDays, 4);      // Thursday to Monday
});

test("§4а.4: slippage is at least the floor of the level known on the day", () => {
  const rows = [...Array(70).fill([100, 100, 100, 100, 1e5, 5e7, 30]), [110, 110, 110, 110, 1e5, 5e7, 30], [100, 100, 100, 100, 1e5, 5e7, 30], [100]];
  const price = (slippagePct) => run(rows, rules([above(105)]), { account: { ...LIQUID, capital: 1e5, slippagePct } }).trades[0].entryPrice;
  close(price(0.3), 101);
  close(price(1.5), 101.5);
});

test("§4а.6: what could not be sold by the end is valued at the last price and reported", () => {
  const rows = [[100], [110, 110, 110, 110, 1e6], [100, 100, 100, 100, 1e6], [100, 100, 80, 80, 10000], [70, 70, 70, 75, 10000]];
  const { trades, liquidity, equity } = run(rows, rules([above(105)], [], { stop: 10 }), { account: LIQUID, settings: noFloors() });
  assert.equal(liquidity.unsold, 8000);
  assert.equal(trades[0].reason, "stop");
  close(equity.at(-1), 1000 * 90 + 1000 * 70 + 8000 * 75);
});

test("a purse too small for one share counts as nothing bought, not as a full purchase", () => {
  const { trades, liquidity } = run([[100], [110], [1000], [1000]], rules([above(105)]), { account: { ...LIQUID, capital: 500 } });
  assert.equal(trades.length, 0);
  assert.equal(liquidity.filledPct, 0);
});

// ---- §4в ------------------------------------------------------------------

test("§8.32: the minimum fee is taken when the percentage is smaller, once for each day of an order", () => {
  const rows = [[100], [110], [100, 100, 100, 100, 1000], [100, 100, 100, 100, 1000], [100, 100, 100, 100, 1e6], [100]];
  const { costs, trades } = run(rows, rules([above(105)]), { account: { ...LIQUID, capital: 30000, feePct: 0.25, minFee: 50 }, settings: noFloors() });
  // 100 + 100 + the rest: three days of buying and one of selling, 10 000 сум × 0.25% < 50.
  assert.ok(trades[0].quantity > 200 && trades[0].quantity < 300);
  const last = Math.max(50, (trades[0].quantity * 100) * 0.0025);
  close(costs.fees, 3 * 50 + last);
  const large = run([[100], [110], [100], [100]], rules([above(105)]), { account: { feePct: 1, minFee: 50 } });
  close(large.costs.fees, large.trades[0].quantity * 2);
});

test("§4в.6: money from a sale buys again only after the settlement days", () => {
  const rows = [[100], [110], [100], [80], [100], [110], [100], [100], [100], [100], [100]];
  const entry = (days) => run(rows, rules([above(105)], [below(90)]), { settings: { ...SETTINGS, settlement_days: days } }).trades[1].entryIndex;
  assert.equal(entry(0), 6);
  assert.equal(entry(2), 6);
  assert.equal(entry(3), 7);
  assert.equal(entry(5), 9);
});

test("§8.30: a repeated day or a day with a zero price never reaches the engine's result", () => {
  // The server drops such rows (tests/test_backtest_data.py); the engine is given what is left.
  const rows = walk(120, 9);
  const dropped = rows.map((row, i) => (i === 60 ? null : row));
  const { equity } = run(dropped, templateById("sma").strategy);
  assert.equal(equity.length, 119);
  assert.ok(equity.every(Number.isFinite));
});

test("§8.28: over a 1:5 split the restated history has no fall for a stop or for buy and hold", () => {
  const after = walk(60, 4, { price: 13000, step: 0.01, drift: 0 });
  const { trades, buyHold } = run(after, rules([above(1)], [], { stop: 20 }));
  assert.ok(trades.every((trade) => trade.reason !== "stop"));
  assert.ok(Math.min(...buyHold.drawdown) > -20);
});

test("§8.7: no candles give an empty result, not an error", () => {
  const empty = run([], templateById("sma").strategy);
  assert.deepEqual([empty.trades, empty.equity, empty.buyHold.equity], [[], [], []]);
});

test("the rows of the trades and the dividends add up to the change of the capital", () => {
  const marketDays = weekdays(600);
  const dividends = [1, 2].map((year) => ({ decision: marketDays[250 * year], record: marketDays[250 * year - 3], pay: marketDays[250 * year + 40], amount: 30 }));
  const all = [];
  for (let seed = 1; seed <= 12; seed += 1) {
    const rows = walk(600, seed).map((row, i) => (seed % 3 === 0 && i % 7 === 0 ? null : [...row, 300 + ((i * 131) % 2000)]));
    const result = run(rows, { ...templateById(["sma", "macd", "stk", "bb"][seed % 4]).strategy, stop: seed % 2 ? 6 : 0, take: 15, partPct: 40, partGain: 5, maxHold: seed % 5 ? 0 : 20 },
      { account: { liquidity: seed % 4 !== 0, capital: 5e6, feePct: 0.25, minFee: 3000, slippagePct: 0.3, dividends: true, dividendTaxPct: 5 }, history: { days: marketDays, dividends }, settings: { ...SETTINGS, settlement_days: seed % 3 } });
    const { trades, equity, dividends: paid, costs, liquidity } = result;
    all.push(...trades);
    close(equity.at(-1) - 5e6, trades.reduce((sum, trade) => sum + trade.pnl, 0) + paid.received + paid.accrued, 1e-3);
    assert.ok(costs.fees > 0 && equity.every((value) => value > 0));
    if (liquidity.enabled) liquidity.traded.forEach((quantity, i) => assert.ok(quantity <= result.set.bars[i].volume * 0.1));
  }
  assert.deepEqual([...new Set(all.map((trade) => trade.reason))].sort(), ["end", "part", "signal", "stop", "take", "time"]);
});

test("a purchase the money cannot pay for is told from one the market had no shares for", () => {
  const dear = (rows, account) => run(rows, rules([above(105)]), { account, settings: noFloors() }).liquidity.tooDear;
  assert.equal(dear([[100], [110], [100], [100]], { capital: 50 }), true);
  assert.equal(dear([[100], [110], [100], [100]], { ...LIQUID, capital: 50 }), true);
  assert.equal(dear([[100], [110], [100, 100, 100, 100, 5], [100, 100, 100, 100, 5]], LIQUID), false);
  assert.equal(dear([[100], [110], [100], [100]], {}), false);
  assert.equal(dear([[100], [100]], { capital: 50 }), false, "no signal, no purchase");
});
