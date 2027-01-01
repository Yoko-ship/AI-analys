// The trading simulation (§6д): orders, their filling and the account, one day at a
// time. States are never changed: `step`, `place` and `cancel` return new ones, so
// nothing here can hold a day that has not been shown.
import { copy, numberText } from "./copy.js";
import { daysToSell, slippageFloor } from "./liquidity.js";
import { affordable, charge } from "./money.js";
import { rsi } from "./series.js";

const RSI_DAYS = 14;
const last = (items) => items[items.length - 1];
const rsiOf = (bars) => rsi(bars.map((bar) => bar.close), RSI_DAYS).at(-1) ?? null;

/**
 * `past`: the days before the first move, the last of them being day 0. A day is
 * { time (null when dates are hidden), open, high, low, close, volume, turnover, level, typical
 * (what usually changes hands in a day), events }.
 * Events: { kind: "report", … }, { kind: "dividend", id, amount, yield, recordDay }
 * on the day it is decided and { kind: "payment", id } on the day it is paid.
 */
export function createSimulation({ account, settings, past }) {
  const state = {
    account: { ...account, share: (account.participationPct ?? settings.liquidity.participation_pct) / 100 },
    settings, bars: past, start: past.length - 1, day: 0, rsi: rsiOf(past),
    cash: account.capital, pending: [], quantity: 0, average: 0,
    realized: 0, dividends: 0, fees: 0, tax: 0,
    orders: [], trades: [], held: [[0, 0]], due: [], effects: [], nextId: 1, over: false,
  };
  return { ...state, hold: withoutBars(place(state, { side: "buy", type: "market", unit: "pct", amount: 100 })) };
}

export const isUntouched = ({ trades, orders, over }) => !trades.length && !orders.length && !over;
/** The same days with another account, as long as no order has been given. */
export function withAccount(state, account) {
  if (!isUntouched(state)) return state;
  const { bars, settings, start } = state;
  return { ...bars.slice(start + 1).reduce(step, createSimulation({ account, settings, past: bars.slice(0, start + 1) })), effects: [] };
}

// Buying and holding is an account of its own (§4.7: the same costs, §4а.7: the same rules of
// filling) that buys for all its money at the first open. Its days are those of the simulation.
const withoutBars = (state) => ({ ...state, bars: null });
const holderOf = (state) => ({ ...state.hold, bars: state.bars });

/** Money free on a day: what sales brought is not, until it is settled. */
const spendable = ({ cash, pending, day }, on = day) => pending.reduce((left, { due, amount }) => (due > on ? left - amount : left), cash);
export const capitalOf = (state) => state.cash + state.quantity * last(state.bars).close;

const slippageOf = ({ account, settings, bars }) => (account.liquidity
  ? Math.max(account.slippagePct, slippageFloor(last(bars).level ?? 1, settings)) : account.slippagePct) / 100;

// ---- an order's price and size

/** Whether it waits for the price to come up to its own, not down. */
const waitsForRise = ({ side, type }) => (side === "buy") === (type === "stop");
/** The price a day fills an order at, or null: { price, atOpen }. */
function fillOf(order, bar, slip) {
  const buying = order.side === "buy";
  const slipped = (price) => price * (buying ? 1 + slip : 1 - slip);
  if (order.type === "market") return { price: slipped(bar.open), atOpen: true };
  const rising = waitsForRise(order);
  if (rising ? bar.high < order.price : bar.low > order.price) return null;
  const atOpen = rising ? bar.open >= order.price : bar.open <= order.price;
  const price = atOpen ? bar.open : order.price;
  return { price: order.type === "stop" ? slipped(price) : price, atOpen };
}

function sharesOf(state, order, price, free = spendable(state)) {
  if (order.rest != null) return order.side === "sell" ? Math.min(order.rest, state.quantity) : order.rest;
  if (order.unit === "shares") return Math.floor(order.amount);
  if (order.side === "sell") {
    return order.unit === "sum" ? Math.floor(order.amount / price) : Math.min(state.quantity, Math.max(1, Math.floor((state.quantity * order.amount) / 100 + 1e-9)));
  }
  // What it was given when it was sent is its own, whatever has been spent since.
  return affordable(Math.max(order.money || 0, budgetOf(order, free)), price, {}, state.day, state.account);
}

// ---- money already in orders

/** The money a purchase asked for in per cent or in сум goes for, of what is `free`. */
const budgetOf = ({ unit, amount }, free) => (unit === "sum" ? Math.min(amount, free) : (free * amount) / 100);

/** What a purchase has still to buy will take, at its own price or today's, with the costs. */
function reservedBy(state, order) {
  if (order.side !== "buy") return 0;
  const count = order.rest ?? (order.unit === "shares" ? order.amount : null);
  if (count == null) return order.money ?? budgetOf(order, spendable(state, state.day + 1));
  const value = count * (order.type !== "market" && order.price > 0 ? order.price : last(state.bars).close) * (order.type === "limit" ? 1 : 1 + slippageOf(state));
  return value + charge({}, state.day, value, state.account);
}

/** Of the money free on `on`, what is already in orders. */
const moneyOrdered = (state, free) => Math.min(Math.max(0, free), state.orders.reduce((sum, order) => sum + reservedBy(state, order), 0));

/** Shares the reader's own orders will sell. A stop and a take guard the position, they do not keep it from being sold. */
function sharesOrdered({ orders, quantity, bars }) {
  let left = quantity;
  for (const order of orders.filter(({ side, pair }) => side === "sell" && !pair)) {
    const taken = order.rest ?? (order.unit === "pct" ? Math.max(1, Math.floor((left * order.amount) / 100 + 1e-9)) : order.unit === "sum" ? Math.floor(order.amount / (order.price || last(bars).close)) : order.amount);
    left -= Math.min(left, taken);
  }
  return quantity - left;
}

/** Money an order may take on the day it fills: all but what the other purchases were given. One kept from before that was counted takes what there is. */
const freeFor = (state, order) => (order.money == null ? spendable(state)
  : Math.max(0, state.orders.reduce((left, other) => (other === order || other.side !== "buy" ? left : left - (other.money || 0)), spendable(state))));

export const rsiMet = ({ above, rsi: level }, value) => value != null && (above ? value > level : value < level);

// ---- filling; these change the draft that `step` made

function book(state, trade) {
  state.trades.push({ n: state.trades.length + 1, day: state.day, time: last(state.bars).time ?? null, ...trade });
}

function buy(state, order, quantity, price) {
  const value = quantity * price;
  const fee = charge(order, state.day, value, state.account);
  state.cash -= value + fee;
  state.fees += fee;
  state.average = (state.average * state.quantity + value + fee) / (state.quantity + quantity);
  state.quantity += quantity;
  book(state, { side: "buy", reason: order.reason || order.type, order: order.id, quantity, price, fee, pnl: null, pnlPct: null, part: false });
  state.effects.push({ kind: "buy", quantity });
}

function sell(state, order, quantity, price) {
  const value = quantity * price;
  const fee = charge(order, state.day, value, state.account);
  const cost = state.average * quantity;
  const pnl = value - fee - cost;
  const part = quantity < state.quantity;
  state.cash += value - fee;
  if (state.settings.settlement_days) state.pending.push({ due: state.day + state.settings.settlement_days, amount: value - fee });
  state.fees += fee;
  state.realized += pnl;
  state.quantity -= quantity;
  if (!state.quantity) state.average = 0;
  book(state, { side: "sell", reason: order.reason || order.type, order: order.id ?? null, quantity, price, fee, pnl, pnlPct: (pnl / cost) * 100, part });
  state.effects.push({ kind: "sell", amount: pnl });
}

/** A stop and a take for all an order has bought so far, from its average price; each knows its pair. */
function protect(state, order, bought, paid, atOpen) {
  const { bracket, guarded } = order;
  if (!bracket) return;
  const quantity = bought + (guarded?.quantity || 0), price = (bought * paid + (guarded?.value || 0)) / quantity;
  const level = (reason) => Number((price * (reason === "stop" ? 1 - bracket.stop / 100 : 1 + bracket.take / 100)).toFixed(4));
  if (guarded) {
    for (const one of state.orders.filter(({ pair }) => pair === guarded.pair)) {
      Object.assign(one, { price: level(one.reason), amount: one.amount + bought }, one.rest != null && { rest: one.rest + bought }, one.reason === "take" && !atOpen && { from: state.day + 1 });
    }
    order.guarded = { pair: guarded.pair, quantity, value: quantity * price };
    return;
  }
  const pair = state.nextId;
  const guard = (type, reason) => ({ id: state.nextId++, side: "sell", type, reason, price: level(reason), unit: "shares", amount: quantity, pair });
  const made = [];
  if (bracket.stop > 0) made.push(guard("stop", "stop"));
  // Bought during the day, the day's high may have come before: the take waits for tomorrow.
  if (bracket.take > 0) made.push({ ...guard("limit", "take"), ...(atOpen ? null : { from: state.day + 1 }) });
  state.orders.push(...made);
  order.guarded = { pair, quantity, value: quantity * price };
}

/** Orders to sell never exceed the position, and go with it. */
function fitToPosition(state) {
  state.orders = state.orders.filter((order) => order.side === "buy" || state.quantity > 0);
  for (const order of state.orders) {
    if (order.side === "buy") continue;
    if (order.unit === "shares") order.amount = Math.min(order.amount, state.quantity);
    if (order.rest != null) order.rest = Math.min(order.rest, state.quantity);
  }
}

const dropPair = (state, order) => { if (order.pair) state.orders = state.orders.filter((other) => other === order || other.pair !== order.pair); };
const drop = (state, order) => { state.orders = state.orders.filter((other) => other !== order); };
/** §4а: a stop or a take that works ends the purchase it guards, if that is still going on. */
function endPurchase(state, { pair, reason }) {
  const purchase = pair && state.orders.find(({ guarded }) => guarded?.pair === pair);
  if (!purchase) return;
  drop(state, purchase);
  state.effects.push({ kind: "ended", reason });
}

/** One order against the day; `room` is how many shares the day still allows. Returns the shares traded. */
function work(state, order, bar, room, rsiBefore) {
  if (order.from > state.day) return 0;
  if (order.type === "rsi") {
    if (!rsiMet(order, rsiBefore)) return 0;
    Object.assign(order, { type: "market", reason: "rsi" });
    state.effects.push({ kind: "triggered", side: order.side, rsi: rsiBefore, above: order.above, level: order.rsi });
  }
  const fill = fillOf(order, bar, slippageOf(state));
  if (!fill) return 0;
  if (order.type === "stop") {
    // Reached once, it goes on at the market even if the day had no room for it.
    Object.assign(order, { type: "market", reason: order.reason || "stop" });
    dropPair(state, order);
  }
  endPurchase(state, order);
  const free = order.side === "buy" ? freeFor(state, order) : 0, before = state.cash;
  const wanted = sharesOf(state, order, fill.price, free);
  const possible = order.side === "sell" ? state.quantity : affordable(free, fill.price, order, state.day, state.account);
  const quantity = Math.min(wanted, possible, room);
  if (quantity < 1) {
    if (room >= 1) { drop(state, order); state.effects.push({ kind: order.rest == null ? "rejected" : "short", side: order.side }); }
    return 0;
  }
  const first = order.rest == null;
  (order.side === "buy" ? buy : sell)(state, order, quantity, fill.price);
  if (order.side === "buy") protect(state, order, quantity, fill.price, fill.atOpen);
  const spent = order.side === "buy" && quantity === possible;
  if (spent && wanted > quantity) state.effects.push({ kind: "short", side: "buy" });
  const rest = spent ? 0 : wanted - quantity;
  if (rest > 0 && (order.side === "buy" || state.quantity > 0)) {
    order.rest = rest;
    if (order.money != null) order.money = Math.max(0, order.money - (before - state.cash));
    for (const other of state.orders) if (order.pair && other !== order && other.pair === order.pair) other.amount = rest;
    if (first) state.effects.push({ kind: "partial", side: order.side, quantity, of: wanted });
  } else {
    dropPair(state, order);
    drop(state, order);
  }
  if (order.side === "sell") fitToPosition(state);
  return quantity;
}

function workOrders(state, bar, rsiBefore) {
  let room = state.account.liquidity ? Math.floor(bar.volume * state.account.share + 1e-9) : Infinity;
  const tried = new Set();
  // Sales take the day's room first; orders born of a purchase join the queue of the same day.
  const waiting = () => { const left = state.orders.filter(({ id }) => !tried.has(id)); return left.find(({ side }) => side === "sell") || left[0]; };
  for (let next = waiting(); next; next = waiting()) {
    tried.add(next.id);
    room -= work(state, next, bar, room, rsiBefore);
  }
}

// ---- dividends

const heldOn = (state, day) => state.held.reduce((quantity, [from, held]) => (from <= day ? held : quantity), 0);

function payDividend(state, dividend) {
  state.cash += dividend.net;
  state.dividends += dividend.net;
  state.tax += dividend.gross - dividend.net;
  book(state, { side: "dividend", reason: "dividend", quantity: dividend.quantity, price: dividend.amount, fee: 0, pnl: dividend.net, pnlPct: dividend.yield, part: false });
  state.effects.push({ kind: "dividend", amount: dividend.net });
}

const afterTax = ({ account }, sum) => sum * (1 - (account.dividendTaxPct || 0) / 100);

function meetEvents(state, events) {
  for (const event of events || []) {
    const { kind, id } = event;
    if (kind === "dividend") {
      const quantity = heldOn(state, event.recordDay);
      const gross = quantity * event.amount;
      if (quantity) state.due.push({ ...event, quantity, gross, net: afterTax(state, gross) });
    } else if (kind === "payment") {
      for (const dividend of state.due.filter((one) => one.id === id)) payDividend(state, dividend);
      state.due = state.due.filter((one) => one.id !== id);
    }
  }
}

/** What a dividend already decided brings: { quantity, net, paid }, or null when none were held on the register's day. */
export function dividendOf(state, { id, amount, recordDay }) {
  const quantity = heldOn(state, recordDay);
  return quantity ? { quantity, net: afterTax(state, quantity * amount), paid: !state.due.some((one) => one.id === id) } : null;
}

// ---- moves

const draftOf = (state) => ({ ...state, orders: state.orders.map((order) => ({ ...order })), trades: [...state.trades], pending: [...state.pending], held: [...state.held], due: [...state.due], effects: [] });

function advance(state, bar) {
  const next = draftOf(state);
  next.day += 1;
  next.bars = [...state.bars, bar];
  next.pending = next.pending.filter(({ due }) => due > next.day);
  workOrders(next, bar, state.rsi);
  if (next.quantity !== state.quantity) next.held.push([next.day, next.quantity]);
  meetEvents(next, bar.events);
  next.rsi = rsiOf(next.bars);
  return next;
}

/** The next day: orders given before it are filled, then its events happen. */
export function step(state, bar) {
  if (state.over) return state;
  return { ...advance(state, bar), hold: withoutBars(advance(holderOf(state), bar)) };
}

function close(state) {
  const next = draftOf(state);
  // Sold at the last price with the costs of any sale at the market, as the backtest ends (§4.6).
  if (next.quantity) sell(next, { type: "market", reason: "end" }, next.quantity, last(next.bars).close * (1 - slippageOf(next)));
  for (const dividend of next.due) payDividend(next, dividend);
  return { ...next, orders: [], due: [], pending: [], over: true };
}

/** The end of the history: the position is sold at the last price, orders are withdrawn, dividends still owed are counted. */
export function finish(state) {
  return state.over ? state : { ...close(state), hold: withoutBars(close(holderOf(state))) };
}

export const AMOUNT_NEEDED = copy("Укажите количество больше нуля", "Noldan katta miqdor kiriting", "Enter an amount above zero");
const ERRORS = {
  over: copy("Симуляция окончена", "Simulyatsiya tugadi", "The simulation is over"),
  nothing: copy("Нет бумаг для продажи", "Sotish uchun qog‘oz yo‘q", "There are no shares to sell"),
  listed: copy("Все бумаги уже в заявках", "Hamma qog‘oz buyurtmalarda", "All the shares are already in orders"),
  price: copy("Укажите цену больше нуля", "Noldan katta narx kiriting", "Enter a price above zero"),
  rsi: copy("RSI от 1 до 99", "RSI 1 dan 99 gacha", "RSI from 1 to 99"),
  amount: AMOUNT_NEEDED,
  bracket: copy("Укажите стоп-лосс или тейк-профит", "Stop-loss yoki teyk-profitni kiriting", "Enter a stop-loss or a take-profit"),
  money: copy("Не хватает денег", "Pul yetarli emas", "Not enough money"),
  ordered: copy("Все деньги уже в заявках", "Hamma pul buyurtmalarda", "All the money is already in orders"),
  spare: (count) => copy(`Свободно ${numberText(count, "ru", 0)} шт`, `Bo‘sh: ${numberText(count, "uz", 0)} dona`, `${numberText(count, "en", 0)} shares are free`),
  // Rounded up: that much does buy one.
  tiny: (cost) => {
    const scale = cost < 20 ? 1e4 : 1, sum = (lang) => numberText(Math.ceil(cost * scale - 1e-6) / scale, lang, 4);
    return copy(`Меньше цены одной акции: ${sum("ru")} сум`, `Bitta aksiya narxidan kam: ${sum("uz")} so‘m`, `Less than one share costs: ${sum("en")} UZS`);
  },
};

/** What one share costs with its fee. */
const costOfOne = (state, price) => price + charge({}, state.day, price, state.account);

/** `one`: what a share costs with its fee; `free`, `shares`: what is in no order yet; `waiting`: the money that is. */
function errorOf(state, { side, type, price, rsi: level, unit, amount, bracket }, { quantity, asked, spend, free, waiting, shares, one }) {
  if (state.over) return "over";
  if (side === "sell" && !state.quantity) return "nothing";
  if (side === "sell" && !shares) return "listed";
  if (side === "buy" && waiting > 0 && free < one && free + waiting >= one) return "ordered";
  const priced = type === "limit" || type === "stop";
  if (priced && !(price > 0)) return "price";
  if (type === "rsi" && !(level >= 1 && level <= 99)) return "rsi";
  if (!(amount > 0)) return "amount";
  if (quantity < 1) return side === "sell" || (unit === "shares" && amount < 1) ? "amount" : free >= one ? "tiny" : "money";
  if (side === "sell" && asked > shares) return "spare";
  if (side === "buy" && bracket && !(bracket.stop > 0 || bracket.take > 0)) return "bracket";
  // A purchase at the market takes what the money allows; one at a price must be affordable in full.
  return priced && side === "buy" && spend > free + 1e-6 ? "money" : null;
}

/**
 * What a ticket would do at today's price: the figures shown before it is sent, and why it cannot
 * be. `waiting`: money already in other purchases, which this one cannot have; `met`: the price is already past the order's own, so it fills at the open; `slips`: the price
 * has slippage in it; `capped`: more was asked for than the money buys.
 */
export function preview(state, ticket) {
  const buying = ticket.side === "buy";
  const slip = slippageOf(state);
  const today = last(state.bars);
  const priced = (ticket.type === "limit" || ticket.type === "stop") && ticket.price > 0;
  const met = priced && (waitsForRise(ticket) ? today.close >= ticket.price : today.close <= ticket.price), slips = ticket.type !== "limit" && slip > 0;
  const price = (priced && !met ? ticket.price : today.close) * (slips ? (buying ? 1 + slip : 1 - slip) : 1);
  const all = spendable(state, state.day + 1);   // the order can fill tomorrow at the earliest
  const waiting = moneyOrdered(state, all), free = all - waiting, shares = state.quantity - sharesOrdered(state);
  const asked = ticket.amount > 0 ? sharesOf({ ...state, quantity: shares }, ticket, price, free) : 0;
  const most = buying && !priced ? affordable(free, price, {}, state.day, state.account) : Infinity;
  const quantity = buying ? Math.min(asked, most) : Math.min(asked, shares);
  const capped = quantity > 0 && Number.isFinite(most) && (asked > most || (ticket.unit === "sum" && ticket.amount > free + 1e-6));
  const gross = quantity * price;
  const fee = quantity ? charge({}, state.day, gross, state.account) : 0;
  const one = costOfOne(state, price), error = errorOf(state, ticket, { quantity, asked, spend: gross + fee, free, waiting, shares, one });
  const text = error === "tiny" ? ERRORS.tiny(one) : error === "spare" ? ERRORS.spare(shares) : ERRORS[error];
  const cost = state.average * quantity;
  return {
    price, met, slips, capped, quantity, gross, fee, error: error && { code: error, text },
    days: state.account.liquidity && quantity ? daysToSell({ amount: gross, turnover: today.typical, participationPct: state.account.share * 100 }) : null,
    ...(buying ? { free, waiting, spend: gross + fee, cashAfter: Math.max(0, free - gross - fee) }
      : { shares, receive: gross - fee, pnl: gross - fee - cost, pnlPct: cost ? ((gross - fee - cost) / cost) * 100 : 0, left: state.quantity - quantity }),
  };
}

/** Sends a ticket: { side, type: "market" | "limit" | "stop" | "rsi", price, above, rsi, unit: "pct" | "shares" | "sum", amount, bracket: { stop, take } }. */
export function place(state, ticket) {
  const { error, capped, quantity, free, spend } = preview(state, ticket);
  if (error) return state;
  const { side, type, price, above, rsi: level, bracket } = ticket;
  // A part of what other sales leave is told in shares: when it fills they may still be waiting.
  const part = side === "sell" && ticket.unit === "pct" && sharesOrdered(state) > 0, unit = part ? "shares" : ticket.unit;
  const amount = part || (capped && unit === "shares" && type === "market") ? quantity : ticket.amount;
  const order = { id: state.nextId, side, type, unit, amount: unit === "pct" ? Math.min(amount, 100) : amount,
    ...(type === "limit" || type === "stop" ? { price } : null), ...(type === "rsi" ? { above, rsi: level } : null), ...(side === "buy" && bracket ? { bracket } : null) };
  if (side === "buy") order.money = unit === "shares" ? spend : budgetOf(order, free);
  return { ...state, orders: [...state.orders, order], nextId: state.nextId + 1, effects: [] };
}

/** Withdraws an order, and with one of a pair the other. */
export function cancel(state, id) {
  const found = state.orders.find((order) => order.id === id);
  if (!found) return state;
  const left = state.orders.filter((order) => order !== found && !(found.pair && order.pair === found.pair));
  // A purchase still going on does not bring back the stop and the take withdrawn.
  return { ...state, orders: left.map((order) => (found.pair && order.guarded?.pair === found.pair ? { ...order, bracket: null } : order)), effects: [] };
}

/** The plaques: capital, money (`free` of orders and `ordered`), position, and buy and hold since the start, with costs and dividends as the reader's. */
export function standing(state) {
  const { close } = last(state.bars);
  const capital = capitalOf(state), money = spendable(state), ordered = moneyOrdered(state, money);
  return {
    ordered, free: money - ordered,
    capital, changePct: (capital / state.account.capital - 1) * 100, cash: state.cash, spendable: money, invested: state.quantity * close,
    profitPct: state.quantity ? (close / state.average - 1) * 100 : 0, profit: state.quantity * (close - state.average),
    fixed: state.realized + state.dividends, buyHoldPct: (capitalOf(holderOf(state)) / state.account.capital - 1) * 100,
  };
}

/** How far the money already made is towards `percent` of the capital. */
export function goal(state, percent = 25) {
  const target = (state.account.capital * percent) / 100;
  const earned = state.realized + state.dividends;
  return { earned, target, pct: (earned / target) * 100, reached: earned >= target };
}

/** The account at every close since the start, from what was traded: { values, maxFallPct }. */
export function courseOf({ account, bars, start, trades }) {
  let cash = account.capital, quantity = 0, at = 0, high = cash, maxFallPct = 0;
  const values = bars.slice(start).map(({ close }, day) => {
    for (; at < trades.length && trades[at].day <= day; at += 1) {
      const { side, quantity: count, price, fee, pnl } = trades[at];
      if (side === "dividend") cash += pnl;
      else { const way = side === "buy" ? 1 : -1; quantity += way * count; cash -= way * count * price + fee; }
    }
    const value = cash + quantity * close;
    high = Math.max(high, value);
    maxFallPct = Math.min(maxFallPct, (value / high - 1) * 100);
    return value;
  });
  return { values, maxFallPct };
}
