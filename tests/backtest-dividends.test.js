import test from "node:test";
import assert from "node:assert/strict";
import { barsFor, isoOf } from "../frontend/src/lib/backtest/bars.js";
import { runBacktest } from "../frontend/src/lib/backtest/engine.js";
import { num, of } from "../frontend/src/lib/backtest/indicators.js";
import { PLAIN, SETTINGS, close, historyOf, weekdays } from "./backtest-history.js";

// GRBK, decided on 17.06.2022, paid «27 июн. – 15 авг. 2022»; the register is taken three trading days earlier.
const GRBK = { decision: "2022-06-17", record: "2022-06-14", record_estimated: true, pay: "2022-08-15", pay_estimated: false, amount: 1.32, yield_pct: 10 };
const days = weekdays(90, "2022-05-25");

/** A price of 10 throughout; volume marks tell the rules when to trade. */
function holding(boughtOn, soldOn, { account = {}, dividend = GRBK, until = days.length } = {}) {
  const mark = (day) => days.findIndex((date) => date >= day) - 1;
  const rows = days.slice(0, until).map((_, i) => [10, 10, 10, 10, i === mark(boughtOn) ? 7 : i === mark(soldOn) ? 9 : 1]);
  const history = historyOf(rows, { days: days.slice(0, until), dividends: [dividend] });
  const rule = (value) => [{ left: of("vol"), op: "gt", right: num(value) }];
  const strategy = { buy: [...rule(5), { left: of("vol"), op: "lt", right: num(8) }], sell: rule(8), buyMode: "all", sellMode: "all" };
  const set = barsFor(history, null, "D", "max");
  return { set, ...runBacktest({ set, strategy, account: { ...PLAIN, capital: 10000, dividends: true, ...account }, history, settings: SETTINGS }) };
}

test("§8.34: whoever bought GRBK on 20.06.2022 gets nothing of the dividend decided on 17.06", () => {
  const { trades, dividends, equity } = holding("2022-06-20", "2022-08-20");
  assert.equal(isoOf(trades[0].entryTime), "2022-06-20");
  assert.equal(dividends.received, 0);
  assert.equal(equity.at(-1), 10000);
});

test("§8.34: held from 1.06 and sold on 1.07.2022, it pays 1.32 сум a share on 15.08.2022", () => {
  const { trades, dividends, equity, set } = holding("2022-06-01", "2022-07-01");
  assert.deepEqual([isoOf(trades[0].entryTime), isoOf(trades[0].exitTime), trades[0].quantity], ["2022-06-01", "2022-07-01", 1000]);
  close(dividends.received, 1320);
  assert.deepEqual(dividends.items.map(({ pay, quantity, status }) => [pay, quantity, status]), [["2022-08-15", 1000, "paid"]]);
  const paidAt = equity.findIndex((value) => value > 10000);
  assert.equal(isoOf(set.bars[paidAt].time), "2022-08-15");
  close(equity.at(-1), 11320);
});

test("§8.16: the register's day decides: bought on it counts, sold on it does not", () => {
  assert.equal(holding("2022-06-14", "2022-07-01").dividends.items.length, 1);
  assert.equal(holding("2022-06-15", "2022-07-01").dividends.items.length, 0);
  assert.equal(holding("2022-06-01", "2022-06-14").dividends.items.length, 0);
  assert.equal(holding("2022-06-01", "2022-06-15").dividends.items.length, 1);
});

test("§5б: a dividend paid after the period is shown as accrued and is part of the capital", () => {
  const { dividends, equity } = holding("2022-06-01", "2022-07-01", { until: days.indexOf("2022-07-20") });
  close(dividends.accrued, 1320);
  assert.equal(dividends.received, 0);
  assert.equal(dividends.items[0].status, "accrued");
  close(equity.at(-1), 11320);
  assert.equal(equity.at(-2), 10000);
});

test("a decision the period has not reached yet is not known, though its register is past", () => {
  const { dividends, equity } = holding("2022-06-01", "2022-07-01", { until: days.indexOf("2022-06-16") });
  assert.deepEqual([dividends.items, equity.at(-1)], [[], 10000]);
});

test("§8.32: the tax takes exactly its percentage, and is a line of its own in the costs", () => {
  const { dividends, costs, equity } = holding("2022-06-01", "2022-07-01", { account: { dividendTaxPct: 5 } });
  close(dividends.received, 1320 * 0.95);
  close(costs.dividendTax, 1320 * 0.05);
  close(equity.at(-1), 10000 + 1320 * 0.95);
});

test("the switch turns dividends off, for buy and hold as well", () => {
  const off = holding("2022-06-01", "2022-07-01", { account: { dividends: false } });
  assert.equal(off.equity.at(-1), 10000);
  assert.equal(off.buyHold.equity.at(-1), 10000);
  close(holding("2022-06-01", "2022-07-01").buyHold.equity.at(-1), 11320);
});
