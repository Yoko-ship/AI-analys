import test from "node:test";
import assert from "node:assert/strict";
import { rsi } from "../frontend/src/lib/backtest/series.js";
import { cancel, capitalOf, courseOf, createSimulation, dividendOf, finish, goal, place, preview, standing, step, withAccount } from "../frontend/src/lib/backtest/simulation.js";
import { barsFor } from "../frontend/src/lib/backtest/bars.js";
import { buyAndHold } from "../frontend/src/lib/backtest/engine.js";
import { SETTINGS, close, historyOf, walk } from "./backtest-history.js";

const FREE = { capital: 1e6, feePct: 0, minFee: null, slippagePct: 0, liquidity: false, participationPct: 10, dividendTaxPct: null };
const bar = (row, rest = {}) => {
  const [open, high = open, low = open, last = open, volume = 1e6] = [].concat(row);
  return { open, high, low, close: last, volume, level: 3, ...rest };
};
const start = (account = {}, past = [100], settings = SETTINGS) => createSimulation({ account: { ...FREE, ...account }, settings, past: past.map((row) => bar(row)) });
const order = (state, ticket) => place(state, { side: "buy", type: "market", unit: "pct", amount: 100, ...ticket });
const run = (state, rows) => rows.reduce((now, row) => step(now, row.open ? row : bar(row)), state);
const sells = (state) => state.trades.filter((trade) => trade.side === "sell");

test("§8.9: an order fills at the next day's open and never on the day it was given", () => {
  let state = order(start(), {});
  assert.equal(state.quantity, 0);
  state = step(state, bar([110, 130, 100, 120]));
  assert.deepEqual([state.quantity, state.average, state.trades[0].price, state.trades[0].day], [Math.floor(1e6 / 110), 110, 110, 1]);
});

test("the course of the account: a value for every day, the last one its worth now, and the deepest fall", () => {
  let state = run(order(start({ feePct: 1 }), { unit: "shares", amount: 5000 }), [100, 120, 90]);
  state = run(place(state, { side: "sell", type: "market", unit: "pct", amount: 100 }), [110]);
  const { values, maxFallPct } = courseOf(state);
  assert.equal(values.length, 5);
  assert.deepEqual(values.slice(0, 4), [1e6, 995000, 1095000, 945000]);
  assert.ok(Math.abs(values.at(-1) - capitalOf(state)) < 1e-6);
  assert.ok(Math.abs(maxFallPct - (945 / 1095 - 1) * 100) < 1e-9);
  assert.deepEqual(courseOf(start()), { values: [1e6], maxFallPct: 0 });
});

test("steps do not change the state they start from", () => {
  const before = order(start(), { bracket: { stop: 8, take: 20 } });
  const copy = structuredClone(before);
  run(before, [100, 80]);
  assert.deepEqual(before, copy);
});

test("§6д: limits fill at their price or a better open, stops at their level or a worse open", () => {
  const at = (ticket, row, held = false) => {
    let state = start();
    if (held) state = run(order(state, { unit: "shares", amount: 100 }), [100]);
    state = step(place(state, { unit: "shares", amount: 10, ...ticket }), bar(row));
    return state.trades.at(-1)?.side === ticket.side ? state.trades.at(-1).price : null;
  };
  assert.equal(at({ side: "buy", type: "limit", price: 95 }, [100, 101, 96, 100]), null);
  assert.equal(at({ side: "buy", type: "limit", price: 95 }, [100, 101, 94, 100]), 95);
  assert.equal(at({ side: "buy", type: "limit", price: 95 }, [90, 101, 88, 100]), 90);
  assert.equal(at({ side: "buy", type: "stop", price: 105 }, [100, 106, 99, 100]), 105);
  assert.equal(at({ side: "buy", type: "stop", price: 105 }, [108, 109, 99, 100]), 108);
  assert.equal(at({ side: "sell", type: "limit", price: 105 }, [100, 106, 99, 100], true), 105);
  assert.equal(at({ side: "sell", type: "limit", price: 105 }, [107, 108, 99, 100], true), 107);
  assert.equal(at({ side: "sell", type: "stop", price: 95 }, [100, 101, 94, 100], true), 95);
  assert.equal(at({ side: "sell", type: "stop", price: 95 }, [90, 91, 88, 90], true), 90);
});

test("a stop slips and a limit does not", () => {
  const bought = run(order(start({ slippagePct: 1 }), { unit: "shares", amount: 100 }), [100]);
  close(bought.average, 101);
  const stopped = step(place(bought, { side: "sell", type: "stop", price: 90, unit: "pct", amount: 100 }), bar([95, 95, 89, 92]));
  close(sells(stopped)[0].price, 90 * 0.99);
  const limited = step(place(bought, { side: "sell", type: "limit", price: 110, unit: "pct", amount: 100 }), bar([100, 111, 99, 110]));
  assert.equal(sells(limited)[0].price, 110);
});

test("§8.13: selling half leaves the average as it was and moves its profit to «Зафиксировано»", () => {
  let state = run(order(start({ feePct: 1 }), { unit: "shares", amount: 1000 }), [100]);
  close(state.average, 101);
  state = step(place(state, { side: "sell", type: "market", unit: "pct", amount: 50 }), bar(120));
  close(state.average, 101);
  assert.equal(state.quantity, 500);
  const profit = 500 * 120 * 0.99 - 500 * 101;
  close(state.realized, profit);
  assert.deepEqual([sells(state)[0].part, sells(state)[0].pnl], [true, state.realized]);
  // Buying more averages in, with its fee.
  state = step(order(state, { unit: "shares", amount: 500 }), bar(140));
  close(state.average, (500 * 101 + 500 * 140 * 1.01) / 1000);
});

test("§8.13, 24: the results in the history add up to the profit, and the goal shows «Зафиксировано»", () => {
  const rows = walk(300, 31, { price: 1000 });
  let state = start({ feePct: 0.25, minFee: 1000, slippagePct: 0.3, liquidity: true, capital: 5e6 }, rows.slice(0, 60));
  rows.slice(60).forEach((row, i) => {
    if (i % 23 === 2) state = order(state, { unit: "pct", amount: 60, bracket: { stop: 5, take: 9 } });
    if (i % 17 === 5 && state.quantity) state = place(state, { side: "sell", type: "market", unit: "pct", amount: 50 });
    if (i % 31 === 7) state = order(state, { type: "limit", price: state.bars.at(-1).close * 0.97, unit: "sum", amount: 7e5 });
    const events = i === 100 ? [{ kind: "dividend", id: "d1", amount: 20, yield: 2, recordDay: 98 }] : i === 140 ? [{ kind: "payment", id: "d1" }] : [];
    state = step(state, bar([...row, 3000 + (i % 7) * 900], { level: 2, events }));
    close(goal(state, 25).earned, state.realized + state.dividends);
    assert.ok(state.cash >= -1e-6 && state.quantity >= 0);
  });
  state = finish(state);
  assert.ok(sells(state).length > 8 && state.trades.some((trade) => trade.side === "dividend"));
  close(state.trades.reduce((sum, trade) => sum + (trade.pnl || 0), 0), capitalOf(state) - 5e6, 1e-3);
  close(goal(state, 25).earned, capitalOf(state) - 5e6, 1e-3);
});

test("§8.14: the stop takes its take away with it, and the other way round", () => {
  const bracketed = run(order(start(), { unit: "shares", amount: 100, bracket: { stop: 10, take: 20 } }), [100]);
  assert.deepEqual(bracketed.orders.map(({ type, price, amount }) => [type, price, amount]), [["stop", 90, 100], ["limit", 120, 100]]);
  for (const [row, price] of [[[95, 96, 89, 90], 90], [[110, 121, 109, 115], 120]]) {
    const after = step(bracketed, bar(row));
    assert.deepEqual([sells(after)[0].price, after.orders.length, after.quantity], [price, 0, 0]);
  }
  assert.equal(cancel(bracketed, bracketed.orders[0].id).orders.length, 0);
});

test("§6д: a purchase gathered over days has one stop and one take, for all that was bought and from its average", () => {
  const thin = (price) => bar(price, { volume: 1000 });
  let state = order(start({ liquidity: true }), { unit: "shares", amount: 250, bracket: { stop: 10, take: 20 } });
  state = run(state, [thin(100), thin(110)]);
  const guards = () => state.orders.filter(({ side }) => side === "sell").map(({ type, price, amount }) => [type, price, amount]);
  assert.deepEqual(guards(), [["stop", 94.5, 200], ["limit", 126, 200]]);
  state = step(state, thin(120));
  assert.deepEqual(guards(), [["stop", 97.2, 250], ["limit", 129.6, 250]]);
  assert.equal(new Set(state.trades.map((trade) => trade.order)).size, 1, "the days of one order can be told");
  state = step(state, bar(130));
  assert.deepEqual([state.quantity, state.orders.length], [0, 0]);
});

test("a stop and a take withdrawn while the purchase goes on do not come back", () => {
  const thin = (row) => bar(row, { volume: 1000 }), bought = step(order(start({ liquidity: true }), { unit: "shares", amount: 250, bracket: { stop: 10, take: 20 } }), thin(100));
  const alone = step(cancel(bought, bought.orders.find(({ type }) => type === "stop").id), thin(100));
  assert.deepEqual(alone.orders.map(({ side }) => side), ["buy"]);
});

test("a stop or a take that works ends the purchase it guards, and sells before anything is bought", () => {
  const thin = (row) => bar(row, { volume: 1000 }), going = run(order(start({ liquidity: true }), { unit: "shares", amount: 1000, bracket: { stop: 10, take: 20 } }), [thin(100), thin(100)]);
  assert.equal(going.quantity, 200);
  for (const [row, reason] of [[[85, 85, 85, 85], "stop"], [[125, 125, 125, 125], "take"]]) {
    const worked = step(going, thin(row));
    assert.deepEqual([worked.quantity, worked.trades.at(-1).side, worked.trades.at(-1).reason], [100, "sell", reason]);
    assert.equal(worked.orders.filter(({ side }) => side === "buy").length, 0, "nothing more is bought");
    assert.ok(worked.effects.some(({ kind, reason: why }) => kind === "ended" && why === reason));
    assert.deepEqual([step(worked, thin(row)).quantity, step(worked, thin(row)).orders], [0, []]);
  }
});

test("§4а: the day's room goes to sales first, whatever was ordered earlier", () => {
  const thin = (row) => bar(row, { volume: 1000 });
  let state = step(order(start({ liquidity: true }), { unit: "shares", amount: 100 }), thin(100));
  state = order(order(state, { unit: "shares", amount: 500 }), { side: "sell" });
  state = step(state, thin(100));
  assert.deepEqual([state.quantity, state.trades.at(-1).side], [0, "sell"]);
});

test("a level the price is already past is told, and counted at the price it will get", () => {
  const state = run(order(start({ slippagePct: 1 }), { unit: "shares", amount: 100 }), [100]);
  const at = (side, type, price) => preview(state, { side, type, price, unit: "shares", amount: 10 });
  for (const [side, type, price, met, expected] of [
    ["sell", "stop", 130, true, 99], ["sell", "stop", 90, false, 90 * 0.99], ["sell", "limit", 70, true, 100], ["sell", "limit", 110, false, 110],
    ["buy", "limit", 119, true, 100], ["buy", "limit", 95, false, 95], ["buy", "stop", 90, true, 101], ["buy", "stop", 110, false, 110 * 1.01],
  ]) {
    const said = at(side, type, price);
    assert.equal(said.met, met, `${side} ${type} ${price}`);
    close(said.price, expected);
    // The next day at the same price does what was said.
    if (met) close(step(place(state, { side, type, price, unit: "shares", amount: 10 }), bar(100)).trades.at(-1).price, expected);
  }
  assert.equal(preview(state, { side: "buy", type: "market", unit: "pct", amount: 10 }).met, false);
});

test("a purchase for more than the money is cut to what it buys, and says so", () => {
  const state = start({ feePct: 1 });
  const most = Math.floor(1e6 / 101);
  for (const ticket of [{ unit: "shares", amount: 5e6 }, { unit: "sum", amount: 5e6 }]) {
    const said = preview(state, { side: "buy", type: "market", ...ticket });
    assert.deepEqual([said.quantity, said.capped, said.error], [most, true, null]);
    close(said.spend + said.cashAfter, 1e6);
    assert.equal(step(place(state, { side: "buy", type: "market", ...ticket }), bar(100)).quantity, most);
  }
  assert.equal(preview(state, { side: "buy", type: "market", unit: "pct", amount: 100 }).capped, false);
  assert.equal(preview(state, { side: "buy", type: "market", unit: "shares", amount: 10 }).capped, false);
});

test("a purchase over several days that runs out of money says so, not that it was refused", () => {
  const thin = (row) => bar(row, { volume: 40000 });
  let state = order(start({ liquidity: true }), { unit: "shares", amount: 9000 });
  state = run(state, [thin(100), thin(140), thin(140)]);
  const kinds = state.effects.map(({ kind }) => kind);
  assert.ok(kinds.includes("short") && !kinds.includes("rejected"), String(kinds));
  assert.deepEqual(state.orders, []);
});

test("the stop and take switch needs at least one of the two", () => {
  const ticket = { side: "buy", type: "market", unit: "pct", amount: 50 };
  assert.equal(preview(start(), { ...ticket, bracket: { stop: 0, take: null } }).error.code, "bracket");
  assert.equal(preview(start(), { ...ticket, bracket: { stop: 0, take: 20 } }).error, null);
  assert.equal(place(start(), { ...ticket, bracket: { stop: 0, take: 0 } }).orders.length, 0);
  assert.deepEqual(step(order(start(), { bracket: { stop: 0, take: 20 } }), bar(100)).orders.map(({ reason }) => reason), ["take"]);
});

test("the day a limit filled during, its take waits: the high may have come first", () => {
  const state = step(order(start(), { type: "limit", price: 90, unit: "shares", amount: 10, bracket: { stop: 10, take: 5 } }), bar([100, 101, 89, 95]));
  assert.deepEqual([state.quantity, sells(state).length], [10, 0]);
});

test("§8.35: «sell when RSI is above 75» sells at the open after the close that first showed it", () => {
  const closes = [100, 99, 101, 100, 102, 101, 103, 102, 101, 103, 104, 103, 105, 104, 105, 104];
  let state = run(order(start({}, closes), {}), [105]);
  state = place(state, { side: "sell", type: "rsi", above: true, rsi: 75, unit: "pct", amount: 100 });
  const all = [...closes, 105];
  let crossed = null;
  for (let price = 107; state.quantity && price < 200; price += 4) {
    const before = rsi(all, 14).at(-1);
    all.push(price);
    state = step(state, bar(price));
    if (crossed != null) { assert.equal(state.quantity, 0); break; }
    assert.ok(before <= 75 && state.quantity > 0, "sold before the close had shown it");
    if (rsi(all, 14).at(-1) > 75) crossed = state.day;
  }
  assert.ok(crossed != null);
  assert.deepEqual([sells(state)[0].day, sells(state)[0].reason], [crossed + 1, "rsi"]);
});

/** Orders for more than there is: a game kept from before could have them. */
const together = (state, ...tickets) => ({ ...state, orders: tickets.map((ticket, i) => ({ ...place(state, ticket).orders.at(-1), id: 90 + i })), nextId: 99 });

test("an RSI order whose position is gone is withdrawn", () => {
  let state = run(order(start(), {}), [100]);
  state = step(together(state, { side: "sell", type: "rsi", above: true, rsi: 99, unit: "pct", amount: 100 }, { side: "sell", type: "market", unit: "pct", amount: 100 }), bar(100));
  assert.deepEqual([state.quantity, state.orders.length], [0, 0]);
});

test("§4а: an order over a tenth of the day's volume goes on over the next days", () => {
  let state = order(start({ liquidity: true }), { unit: "shares", amount: 250 });
  state = step(state, bar([100, 100, 100, 100, 1000]));
  assert.deepEqual([state.quantity, state.orders[0].rest], [100, 150]);
  assert.deepEqual(state.effects.filter(({ kind }) => kind === "partial").map(({ quantity, of }) => [quantity, of]), [[100, 250]]);
  state = step(state, bar([100, 100, 100, 100, 1000]));
  assert.equal(state.effects.some(({ kind }) => kind === "partial"), false);
  state = step(state, bar([100, 100, 100, 100, 1000]));
  assert.deepEqual([state.quantity, state.orders.length], [250, 0]);
});

test("a stop reached on a day without room is sold at the next opens, not forgotten", () => {
  let state = run(order(start({ liquidity: true }), { unit: "shares", amount: 100, bracket: { stop: 10, take: 50 } }), [100]);
  state = step(state, bar([95, 95, 85, 95, 5]));
  assert.deepEqual([state.quantity, state.orders.length], [100, 1]);
  state = step(state, bar([97, 99, 96, 98, 1e4]));
  assert.deepEqual([state.quantity, sells(state)[0].price, sells(state)[0].reason], [0, 97, "stop"]);
});

test("an order to sell more than is left shrinks to what is left; a market purchase takes what the money allows", () => {
  let state = run(order(start(), { unit: "shares", amount: 100 }), [100]);
  state = step(together(state, { side: "sell", type: "limit", price: 150, unit: "shares", amount: 80 }, { side: "sell", type: "market", unit: "shares", amount: 60 }), bar(100));
  assert.deepEqual([state.quantity, state.orders[0].amount], [40, 40]);
  const poor = step(order(start({ capital: 950 }), { unit: "shares", amount: 100 }), bar(100));
  assert.equal(poor.quantity, 9);
});

test("§4в.6: money from a sale waits its settlement days", () => {
  const settings = { ...SETTINGS, settlement_days: 2 };
  let state = run(order(start({}, [100], settings), {}), [100]);
  state = step(place(state, { side: "sell", type: "market", unit: "pct", amount: 100 }), bar(100));
  assert.deepEqual([state.cash, standing(state).spendable], [1e6, 0]);
  assert.equal(preview(state, { side: "buy", type: "market", unit: "pct", amount: 100 }).error.code, "money");
  state = step(order(step(state, bar(100)), {}), bar(100));
  assert.deepEqual([state.day, state.quantity], [4, 10000]);
});

test("§8.18: only a position held on the register's day gets the dividend, on the day it is paid", () => {
  const dividend = (recordDay) => bar(100, { events: [{ kind: "dividend", id: "d1", amount: 5, yield: 5, recordDay }] });
  const paid = (recordDay, tax = null) => {
    let state = run(order(start({ dividendTaxPct: tax }), { unit: "shares", amount: 100 }), [100, 100, 100]);
    state = step(place(state, { side: "sell", type: "market", unit: "pct", amount: 100 }), dividend(recordDay));
    assert.equal(state.dividends, 0);
    return step(state, bar(100, { events: [{ kind: "payment", id: "d1" }] }));
  };
  assert.equal(paid(1).dividends, 500);
  assert.equal(paid(3).dividends, 500);
  assert.equal(paid(0).dividends, 0);
  assert.equal(paid(1, 5).dividends, 475);
  assert.deepEqual(paid(1).trades.at(-1), { n: 3, day: 5, time: null, side: "dividend", reason: "dividend", quantity: 100, price: 5, fee: 0, pnl: 500, pnlPct: 5, part: false });
});

test("§5б: a dividend not paid before the history ends is counted in the outcome", () => {
  let state = run(order(start(), { unit: "shares", amount: 100 }), [100]);
  state = step(state, bar(100, { events: [{ kind: "dividend", id: "d1", amount: 5, yield: 5, recordDay: 1 }] }));
  state = finish(state);
  assert.equal(capitalOf(state), 1e6 + 500);
  assert.deepEqual([state.over, state.quantity, state.orders], [true, 0, []]);
  assert.equal(step(state, bar(1)), state);
});

test("the ticket says what the order will do before it is sent", () => {
  const state = run(order(start({ feePct: 1, liquidity: true }), { unit: "shares", amount: 1000 }), [100]);
  const sell = preview(state, { side: "sell", type: "market", unit: "pct", amount: 50 });
  assert.deepEqual([sell.quantity, sell.left, sell.error], [500, 500, null]);
  close(sell.receive, 500 * 100 * 0.99);
  close(sell.pnl, 500 * 100 * 0.99 - 500 * 101);
  const buy = preview(state, { side: "buy", type: "limit", price: 90, unit: "sum", amount: 1e5 });
  assert.equal(buy.quantity, Math.floor(1e5 / 90.9));
  close(buy.spend, buy.quantity * 90 * 1.01);
  close(buy.cashAfter, state.cash - buy.spend);
});

test("money and shares already in orders cannot be ordered again", () => {
  const all = { side: "buy", type: "market", unit: "pct", amount: 100 }, why = (state, ticket) => preview(state, { ...all, ...ticket }).error?.text.ru ?? null;
  let state = place(start(), all);
  assert.equal(why(state, {}), "Все деньги уже в заявках");
  assert.equal(place(state, all), state);
  assert.deepEqual([standing(state).free, standing(state).ordered], [0, 1e6]);
  state = place(start(), { ...all, amount: 40 });
  assert.equal(preview(state, all).quantity, 6000);
  state = place(place(start(), { ...all, type: "limit", price: 50, amount: 100, unit: "shares" }), { ...all, unit: "sum", amount: 3e5 });
  assert.equal(standing(state).free, 1e6 - 5000 - 3e5);
  assert.equal(why(state, { type: "limit", price: 100, unit: "shares", amount: 7000 }), "Не хватает денег", "there is money, but not for so many");
  assert.equal(standing(cancel(state, state.orders[1].id)).free, 1e6 - 5000, "a withdrawn order gives its money back");

  const held = run(place(start(), all), [100]), sale = { side: "sell", type: "limit", price: 130 };
  const listed = place(held, { ...all, ...sale, unit: "shares", amount: 4000 });
  assert.equal(why(listed, { side: "sell", unit: "shares", amount: 7000 }), "Свободно 6 000 шт");
  assert.equal(preview(listed, { ...all, side: "sell" }).quantity, 6000);
  assert.equal(why(place(held, { ...all, ...sale }), { side: "sell" }), "Все бумаги уже в заявках");
  // The stop and the take that came with a purchase guard the position; they do not keep it from being sold.
  const guarded = run(place(start(), { ...all, bracket: { stop: 8, take: 20 } }), [100]);
  assert.equal(guarded.orders.length, 2);
  assert.equal(preview(guarded, { ...all, side: "sell" }).quantity, 10000);
});

test("what a ticket shows beside other orders is what it does", () => {
  const market = { side: "buy", type: "market", unit: "pct", amount: 50 }, waiting = place(start(), { ...market, type: "limit", price: 50 });
  const said = preview(waiting, { ...market, amount: 100 });
  assert.equal(said.quantity, 5000);
  assert.equal(run(place(waiting, { ...market, amount: 100 }), [100]).quantity, said.quantity, "the money of the order that waits is not taken");
  const held = run(place(start(), { ...market, amount: 100 }), [100]), sale = { side: "sell", type: "limit", price: 130, unit: "pct", amount: 50 };
  const sold = run(place(place(held, sale), { ...sale, type: "market" }), [100]);
  assert.equal(sold.quantity, 7500, "a half of the free half");
});

test("a sum smaller than one share is not a lack of money", () => {
  const why = (ticket, account) => preview(start(account), { side: "buy", type: "market", unit: "sum", amount: 60, ...ticket }).error?.text ?? null;
  assert.equal(why().ru, "Меньше цены одной акции: 100 сум");
  assert.equal(why().en, "Less than one share costs: 100 UZS");
  assert.equal(why({}, { capital: 60 }).ru, "Не хватает денег");
});

test("an order that cannot be sent says why", () => {
  const state = start();
  const why = (ticket) => preview(state, { side: "buy", type: "market", unit: "pct", amount: 100, ...ticket }).error?.text.ru ?? null;
  assert.equal(why({}), null);
  assert.equal(why({ side: "sell" }), "Нет бумаг для продажи");
  assert.equal(why({ type: "limit" }), "Укажите цену больше нуля");
  assert.equal(why({ type: "limit", price: 100, unit: "shares", amount: 1e6 }), "Не хватает денег");
  assert.equal(why({ type: "rsi", above: false, rsi: 100 }), "RSI от 1 до 99");
  assert.equal(why({ amount: 0 }), "Укажите количество больше нуля");
  assert.equal(place(state, { side: "sell", type: "market", unit: "pct", amount: 100 }), state);
});

test("the account can be changed until the first order, on whatever day that is, and not after it", () => {
  const events = [{ kind: "dividend", id: 1, amount: 5, recordDay: 0 }], state = run(start(), [100, bar(110, { events })]);
  const richer = withAccount(state, { ...FREE, capital: 5e6, participationPct: 20 });
  assert.deepEqual([richer.cash, richer.day, richer.start, richer.account.share, richer.rsi, richer.bars], [5e6, 2, 0, 0.2, state.rsi, state.bars]);
  assert.deepEqual([richer.hold.account.capital, richer.hold.day], [5e6, 2], "buy and hold starts over with the new account, on the same first day");
  const waiting = order(state, { type: "limit", price: 1 });
  assert.equal(withAccount(waiting, { ...FREE, capital: 5e6 }), waiting);
  const traded = step(order(state, {}), bar(100));
  assert.equal(withAccount(traded, FREE), traded);
});

test("what a dividend brings can be told on any later day: who held, how much, and whether it is paid", () => {
  const dividend = { kind: "dividend", id: 1, amount: 10, yield: 5, recordDay: 1 };
  let state = run(order(start({ dividendTaxPct: 10 }), { unit: "shares", amount: 100 }), [100]);
  state = step(state, bar(100, { events: [dividend] }));
  assert.deepEqual(dividendOf(state, dividend), { quantity: 100, net: 900, paid: false });
  state = step(step(place(state, { side: "sell", type: "market", unit: "pct", amount: 100 }), bar(100)), bar(100, { events: [{ kind: "payment", id: 1 }] }));
  assert.deepEqual(dividendOf(state, dividend), { quantity: 100, net: 900, paid: true });
  assert.equal(dividendOf(state, { ...dividend, recordDay: 0 }), null, "the register was closed before the purchase");
  assert.equal(dividendOf(state, { ...dividend, recordDay: -1 }), null);
});

test("buy and hold has its dividends too: what was paid on the way, and at the end what is still owed", () => {
  const events = [{ kind: "dividend", id: 1, amount: 10, recordDay: 1 }, { kind: "dividend", id: 2, amount: 7, recordDay: 0 }, { kind: "dividend", id: 3, amount: 5, recordDay: 1 }];
  let state = run(start(), [100, bar(120, { events })]);
  close(standing(state).buyHoldPct, 20);
  state = step(state, bar(120, { events: [{ kind: "payment", id: 1 }, { kind: "payment", id: 2 }] }));
  close(standing(state).buyHoldPct, 30);                // the register of the second was closed before the purchase
  close(standing(finish(state)).buyHoldPct, 35);
});

test("§4.7, §4а.7: buy and hold pays the same costs and is filled as in the backtest", () => {
  const rows = walk(80, 5).map(([, , , price]) => [price, price, price, price, 40]);
  for (const account of [{}, { feePct: 0.5, slippagePct: 1 }, { feePct: 0.5, minFee: 5000 }, { liquidity: true }, { feePct: 0.5, liquidity: true, capital: 1e5 }]) {
    const settings = { ...SETTINGS, liquidity: { ...SETTINGS.liquidity, slippage_pct: { high: 1, medium: 1, low: 1 } } };
    const history = historyOf(rows), given = { ...FREE, sizePct: 100, ...account };
    const held = buyAndHold({ set: barsFor(history, null, "D", "max"), account: given, history, settings }).equity;
    // The backtest buys on its first day, the simulation on the day after the start.
    let state = start(given, [rows[0]], settings);
    rows.forEach((row, i) => {
      state = step(state, bar(row));
      // The backtest's last day has the closing sale in it.
      const { buyHoldPct } = standing(i === rows.length - 1 ? finish(state) : state), expected = (held[i] / given.capital - 1) * 100;
      assert.ok(Math.abs(buyHoldPct - expected) < 0.5, `${JSON.stringify(account)}, day ${i}: ${buyHoldPct}, not ${expected}`);
    });
  }
});

test("an order set off by RSI says which one it was", () => {
  const falling = [100, ...Array.from({ length: 20 }, (_, i) => 99 - i)];
  let state = createSimulation({ account: FREE, settings: SETTINGS, past: falling.map((row) => bar(row)) });
  state = step(order(state, { type: "rsi", above: false, rsi: 30 }), bar(80));
  const [effect] = state.effects;
  assert.deepEqual([effect.kind, effect.side, effect.above, effect.level], ["triggered", "buy", false, 30]);
});

test("at the end the reader who bought everything on the first day and kept it has what buy and hold has", () => {
  let state = order(start({ feePct: 0.5, slippagePct: 2 }), {});
  state = finish(run(state, [100, 110, 130]));
  close(standing(state).changePct, standing(state).buyHoldPct);
  close(state.trades.at(-1).price, 130 * 0.98);
});

// ---- money already in orders

const spentOn = (state) => state.trades.filter(({ side }) => side === "buy").reduce((sum, { quantity, price, fee }) => sum + quantity * price + fee, 0);

test("money in a waiting purchase is not offered to the next one, and comes back when it is withdrawn", () => {
  const market = { side: "buy", type: "market", unit: "pct", amount: 100 };
  let state = order(start({ feePct: 1 }), { type: "limit", price: 90, unit: "sum", amount: 6e5 });
  const said = preview(state, market);
  assert.deepEqual([said.waiting, said.quantity], [6e5, Math.floor(4e5 / 101)]);
  close(said.spend + said.cashAfter, 4e5);
  assert.equal(preview(state, { ...market, amount: 50 }).quantity, Math.floor(2e5 / 101), "a per cent is of what is left");
  assert.equal(preview(state, { ...market, type: "limit", price: 95, unit: "sum", amount: 5e5 }).quantity, Math.floor(4e5 / 95.95), "a sum is cut to what is left");
  assert.equal(preview(state, { ...market, type: "limit", price: 95, unit: "shares", amount: 5000 }).error.code, "money");
  assert.equal(preview(cancel(state, state.orders[0].id), market).waiting, 0);
  state = step(state, bar([95, 95, 85, 95]));
  assert.deepEqual([preview(state, market).waiting, state.orders.length], [0, 0], "filled, it holds nothing");
  assert.equal(preview(order(start(), {}), market).error.code, "ordered", "all of it is in one order");
});

test("a sale is not told of money in purchases", () => {
  const state = order(run(order(start(), { unit: "shares", amount: 100 }), [100]), { type: "limit", price: 90, unit: "sum", amount: 1e5 });
  assert.equal(preview(state, { side: "sell", type: "market", unit: "pct", amount: 100 }).error, null);
});

test("two purchases in a row never spend more than there is, and each gets what it was promised", () => {
  for (const first of [{ unit: "pct", amount: 50 }, { unit: "sum", amount: 5e5 }, { unit: "shares", amount: 5000 }, { type: "limit", price: 100, unit: "pct", amount: 50 }]) {
    let state = order(start(), first);
    const second = preview(state, { side: "buy", type: "market", unit: "pct", amount: 100 });
    state = order(state, {});
    state = step(state, bar(100));
    assert.deepEqual([second.quantity, state.quantity, state.cash], [5000, 10000, 0], JSON.stringify(first));
  }
  // The later one fills first: the earlier still has its own half.
  let state = order(order(start(), { type: "limit", price: 80, unit: "pct", amount: 50 }), {});
  state = step(state, bar(100));
  assert.deepEqual([state.quantity, state.cash], [5000, 5e5]);
  state = step(state, bar([85, 85, 79, 80]));
  assert.deepEqual([state.quantity, state.cash], [5000 + 6250, 0]);
});

test("whatever is ordered, the cash never goes below zero and no order takes another's money", () => {
  const rows = walk(200, 77, { price: 1000 });
  let state = start({ feePct: 0.5, minFee: 500, slippagePct: 1, liquidity: true, capital: 3e6 }, rows.slice(0, 30));
  rows.slice(30).forEach((row, i) => {
    const now = state.bars.at(-1).close, tickets = [{ unit: "pct", amount: 40 }, { type: "limit", price: now * 0.98, unit: "sum", amount: 9e5 }, { type: "stop", price: now * 1.02, unit: "pct", amount: 100 }, { unit: "shares", amount: 700 }, { type: "rsi", above: false, rsi: 45, unit: "shares", amount: 300 }];
    for (const ticket of [tickets[i % 5], tickets[(i * 3 + 1) % 5]]) {
      const { spend, cashAfter, waiting } = preview(state, { side: "buy", ...ticket });
      if (spend) assert.ok(spend + waiting + cashAfter <= state.cash + 1e-6 || waiting > state.cash, `day ${i}`);
      state = order(state, ticket);
    }
    if (i % 11 === 4 && state.quantity) state = place(state, { side: "sell", type: "market", unit: "pct", amount: 100 });
    if (i % 29 === 8) state = state.orders.reduce((left, { id }) => cancel(left, id), state);
    state = step(state, bar([...row, 2500 + (i % 9) * 800], { level: 2 }));
    assert.ok(state.cash >= -1e-6, `day ${i}: ${state.cash}`);
  });
  assert.ok(state.trades.length > 50 && spentOn(state) > 3e6);
});

test("an order gathered over days holds only what it has still to buy", () => {
  let state = order(start({ liquidity: true }), { unit: "shares", amount: 250 });
  state = step(state, bar(100, { volume: 1000 }));
  assert.equal(preview(state, { side: "buy", type: "market", unit: "pct", amount: 100 }).waiting, 15000);
});

test("orders of a game kept from before hold their money too, and still fill", () => {
  const old = (state) => ({ ...state, orders: state.orders.map(({ money: _money, ...rest }) => rest) });
  let state = old(order(start(), { unit: "pct", amount: 60 }));
  assert.equal(preview(state, { side: "buy", type: "market", unit: "pct", amount: 100 }).waiting, 6e5);
  const twice = { ...state, orders: [...state.orders, { ...state.orders[0], id: 99, amount: 100 }] };
  assert.deepEqual([step(twice, bar(100)).quantity, step(twice, bar(100)).cash], [10000, 0]);
  state = step(state, bar(100));
  assert.equal(state.quantity, 6000);
});

test("less than one share costs is said so, with what it costs; money that is not there is another thing", () => {
  const why = (state, ticket) => { const { error } = preview(state, { side: "buy", type: "market", unit: "sum", amount: 1000, ...ticket }); return error && [error.code, error.text.ru]; };
  const state = start({ capital: 7e6, feePct: 0.35 }, [2020]);
  assert.deepEqual(why(state, {}), ["tiny", "Меньше цены одной акции: 2 028 сум"]);   // 2 027,07 with the fee: 2 027 would not buy it
  assert.equal(preview(state, { side: "buy", type: "market", unit: "sum", amount: 2028 }).quantity, 1);
  assert.deepEqual(why(state, { unit: "pct", amount: 0.01 })[0], "tiny");
  assert.deepEqual(why(state, { type: "limit", price: 1500 })[1], "Меньше цены одной акции: 1 506 сум");
  assert.deepEqual(why(start({ capital: 1000 }, [2020]), {}), ["money", "Не хватает денег"]);
  assert.deepEqual(why(order(state, {  }), {}), ["ordered", "Все деньги уже в заявках"], "all the money is in an order");
  assert.deepEqual(why(start({ capital: 7e6 }, [0.0123]), { amount: 0.01 })[1], "Меньше цены одной акции: 0,0123 сум");
});
