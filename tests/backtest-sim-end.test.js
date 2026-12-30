import assert from "node:assert/strict";
import test from "node:test";
import { strategyEnd } from "../frontend/src/features/backtest/sim/end.js";
import { runBacktest } from "../frontend/src/lib/backtest/engine.js";
import { templateById } from "../frontend/src/lib/backtest/templates.js";
import { barsFor } from "../frontend/src/lib/backtest/bars.js";
import { SETTINGS, historyOf, walk, weekdays } from "./backtest-history.js";

const DAYS = weekdays(420), ACCOUNT = { capital: 1e7, feePct: 0.4, minFee: null, slippagePct: 0.1, liquidity: true, participationPct: 10, dividendTaxPct: 5 };
const dividend = { decision: DAYS[300], record: DAYS[298], pay: DAYS[330], amount: 20, yield_pct: 2 };
const history = historyOf(walk(420, 11), { days: DAYS, dividends: [dividend] });
const sim = { start: 59, account: ACCOUNT };
const given = (from, to) => DAYS.slice(from, to);

test("the strategy at the end trades the simulation's own days with its account, dividends counted", () => {
  const dates = given(100, 400), got = strategyEnd({ history, dates, sim, settings: SETTINGS });
  const all = barsFor(history, null, "D", "max", { until: DAYS[399] }), offset = 159;
  const run = runBacktest({ set: { ...all, offset, bars: all.full.slice(offset) }, strategy: templateById("sma").strategy, account: { ...ACCOUNT, sizePct: 100, dividends: true }, history, settings: SETTINGS });
  assert.ok(run.trades.length > 0);
  assert.equal(got.trades, run.trades.length);
  assert.ok(Math.abs(got.netPct - (run.equity.at(-1) / 1e7 - 1) * 100) < 1e-6);
});

test("a history that no longer has those days gives no number", () => {
  assert.equal(strategyEnd({ history: { ...history, candles: [] }, dates: given(100, 400), sim, settings: SETTINGS }), null);
  assert.equal(strategyEnd({ history, dates: ["2031-01-01"], sim: { ...sim, start: 0 }, settings: SETTINGS }), null);
});
