// The backtest itself (§4–§4в, §5б): a signal at the close trades at the next open,
// in whole shares, within a share of the day's volume, with costs on both sides.
import { isoOf, startOf } from "./bars.js";
import { levelAt, median, slippageFloor } from "./liquidity.js";
import { DAY, Purse, affordable, charge, dayOf } from "./money.js";
import { Payouts } from "./payouts.js";
import { signals } from "./signals.js";

const HOLD = { buy: [], sell: [], hold: true };

/** Everything one run changes as it walks the candles. */
class Run {
  constructor({ set, strategy, account, history, settings }) {
    Object.assign(this, { bars: set.bars, strategy, account, settings });
    this.levels = set.bars.map((bar) => levelAt(history, isoOf(startOf(bar)), settings).level);
    this.purse = new Purse(account.capital, settings.settlement_days || 0, history.market_days);
    this.payouts = new Payouts(account.dividends ? history.dividends : [], account);
    this.share = (account.participationPct ?? settings.liquidity.participation_pct) / 100;
    this.quantity = 0;
    this.entry = null;                         // the position: average price, size, fee, extremes
    this.order = null;                         // a purchase not gathered yet
    this.exit = null;                          // a sale not finished yet
    this.part = null;                          // the sale of a part, once per position
    this.trades = [];
    this.traded = new Array(set.bars.length).fill(0);
    this.fees = 0;
    this.slippage = 0;
    this.wanted = 0;
    this.missed = 0;
    this.affordable = false;                   // whether the money was ever enough for one share
    this.longestBuyDays = 0;
    this.longestSellDays = 0;
    this.unsold = 0;
  }

  openBar(i) {
    const bar = this.bars[i];
    const { liquidity, slippagePct } = this.account;
    this.i = i;
    this.bar = bar;
    this.day = dayOf(startOf(bar));
    // A flat candle of a minute nobody traded in fills nothing.
    this.room = bar.quiet ? 0 : liquidity ? Math.floor(bar.volume * this.share + 1e-9) : Infinity;
    this.slip = (liquidity ? Math.max(slippagePct, slippageFloor(this.levels[i], this.settings)) : slippagePct) / 100;
    this.payouts.register(this.day - 1, this.quantity);
    this.purse.cash += this.payouts.pay(this.day - 1);
  }

  // ---- buying

  orderPurchase(signalTime) {
    const budget = (this.purse.cash * this.account.sizePct) / 100;
    this.order = { budget, since: startOf(this.bar), signalTime, bought: 0 };
    this.wanted += budget;
  }

  dropPurchase() {
    if (!this.order) return;
    this.missed += this.order.budget;
    this.order = null;
  }

  buy() {
    const { order, account, bar, day } = this;
    const waited = (startOf(bar) - order.since) / DAY;
    if (!this.strategy.hold && waited > this.settings.liquidity.buy_days) { this.dropPurchase(); return; }
    const price = bar.open * (1 + this.slip);
    const needed = affordable(order.budget, price, order, day, account);
    this.affordable ||= needed >= 1;
    const paidFor = affordable(Math.min(order.budget, this.purse.spendable(day)), price, order, day, account);
    const quantity = Math.min(needed, paidFor, this.room);
    if (quantity > 0) {
      const value = quantity * price;
      const fee = charge(order, day, value, account);
      this.purse.spend(value + fee);
      order.budget -= value + fee;
      order.bought += quantity;
      this.fill(quantity, fee, quantity * (price - bar.open));
      this.hold(quantity, price, fee);
      this.longestBuyDays = Math.max(this.longestBuyDays, waited);
    }
    if (needed - quantity >= 1) return;
    if (order.bought) this.order = null;
    else this.dropPurchase();                  // not even one share fits into the money
  }

  hold(quantity, price, fee) {
    this.quantity += quantity;
    const { entry } = this;
    if (!entry) {
      this.entry = { index: this.i, signalTime: this.order.signalTime, price, quantity, fee, worst: 0, best: 0, proceeds: 0, exitFee: 0 };
      return;
    }
    entry.price = (entry.price * entry.quantity + quantity * price) / (entry.quantity + quantity);
    entry.quantity += quantity;
    entry.fee += fee;
  }

  fill(quantity, fee, slippage) {
    this.room -= quantity;
    this.traded[this.i] += quantity;
    this.fees += fee;
    this.slippage += slippage;
  }

  // ---- selling

  /** Sells up to `wanted` shares at `price` before slippage: { quantity, value, fee }. */
  sellShares(wanted, price, order) {
    const quantity = Math.min(wanted, this.room);
    if (quantity < 1) return { quantity: 0, value: 0, fee: 0 };
    const value = quantity * price * (1 - this.slip);
    const fee = charge(order, this.day, value, this.account);
    this.purse.receive(value - fee, this.day);
    this.quantity -= quantity;
    this.fill(quantity, fee, quantity * price - value);
    return { quantity, value, fee };
  }

  startExit(reason, price, signalTime = null) {
    this.dropPurchase();
    this.finishPart();
    this.exit = { reason, signalTime, since: this.bar.time };
    this.continueExit(price);
  }

  continueExit(price) {
    const { entry, exit } = this;
    const { value, fee } = this.sellShares(this.quantity, price, exit);
    entry.proceeds += value;
    entry.exitFee += fee;
    if (this.quantity) return;
    this.longestSellDays = Math.max(this.longestSellDays, (this.bar.time - exit.since) / DAY);
    this.record({ quantity: entry.quantity, value: entry.proceeds, fee: entry.exitFee, entryFee: entry.fee, index: this.i, reason: exit.reason, signalTime: exit.signalTime, part: false });
    this.entry = null;
    this.exit = null;
    this.part = null;
  }

  startPart(price) {
    const target = Math.floor((this.entry.quantity * this.strategy.partPct) / 100);
    if (target < 1 || target >= this.quantity) return;
    this.dropPurchase();
    this.part = { left: target, quantity: 0, value: 0, sold: 0 };
    this.continuePart(price);
  }

  continuePart(price) {
    const { part } = this;
    const { quantity, value, fee } = this.sellShares(part.left, price, part.order ||= {});
    if (quantity) Object.assign(part, { left: part.left - quantity, quantity: part.quantity + quantity, sold: part.sold + value, paid: (part.paid || 0) + fee, index: this.i });
    if (!part.left) this.finishPart();
  }

  finishPart() {
    const { part, entry } = this;
    if (!part || part.done) return;
    part.done = true;
    part.left = 0;
    if (!part.quantity) return;
    const entryFee = (entry.fee * part.quantity) / entry.quantity;
    this.record({ quantity: part.quantity, value: part.sold, fee: part.paid, entryFee, index: part.index, reason: "part", signalTime: null, part: true });
    entry.fee -= entryFee;
    entry.quantity -= part.quantity;
  }

  record({ quantity, value, fee, entryFee, index, reason, signalTime, part }) {
    const { entry, bars } = this;
    const cost = quantity * entry.price + entryFee;
    const pnl = value - fee - cost;
    const seconds = bars[index].time - bars[entry.index].time;
    this.trades.push({ n: this.trades.length + 1, part, reason, quantity,
      entryIndex: entry.index, entryTime: bars[entry.index].time, entryPrice: entry.price, signalTime: entry.signalTime,
      exitIndex: index, exitTime: bars[index].time, exitPrice: value / quantity, exitSignalTime: signalTime,
      pnl, pnlPct: (pnl / cost) * 100, seconds, days: Math.floor(seconds / DAY + 0.5), worst: entry.worst, best: entry.best });
  }

  // ---- one candle

  /** Yesterday's signals, at today's open. */
  tradeAtOpen(signalled) {
    const { bar } = this;
    if (signalled.sell && !this.exit) {
      if (this.quantity) this.startExit("signal", bar.open, signalled.time);
      else this.dropPurchase();
    } else if (this.exit) this.continueExit(bar.open);
    else if (signalled.buy && !this.quantity && !this.order) this.orderPurchase(signalled.time);
    if (this.part?.left && this.quantity) this.continuePart(bar.open);
    if (this.order) this.buy();
  }

  /** Stop, take, part and term, by the day's low and high. */
  guard(last) {
    const { bar, entry, strategy } = this;
    if (!entry) return;
    entry.worst = Math.min(entry.worst, (bar.low / entry.price - 1) * 100);
    entry.best = Math.max(entry.best, (bar.high / entry.price - 1) * 100);
    if (this.exit) return;
    const level = (percent) => entry.price * (1 + percent / 100);
    const stop = strategy.stop > 0 ? level(-strategy.stop) : -Infinity;
    const take = strategy.take > 0 ? level(strategy.take) : Infinity;
    if (bar.open <= stop) { this.startExit("stop", bar.open); return; }
    const partAt = strategy.partPct > 0 && strategy.partGain > 0 && !this.part ? level(strategy.partGain) : Infinity;
    if (bar.high >= partAt) this.startPart(Math.max(bar.open, partAt));
    if (bar.low <= stop) this.startExit("stop", stop);
    else if (bar.high >= take) this.startExit("take", Math.max(bar.open, take));
    else if (!last && this.heldLongEnough()) this.startExit("time", bar.close);
  }

  /** «Hold up to N»: candles by the day and within it, calendar days for weeks and months. */
  heldLongEnough() {
    const { maxHold } = this.strategy;
    if (!(maxHold > 0)) return false;
    const first = this.bars[this.entry.index];
    return this.bar.start == null ? this.i - this.entry.index >= maxHold : (this.bar.time - startOf(first)) / DAY >= maxHold;
  }

  /** The last close ends the period: what is held is valued at it. */
  close(halted) {
    const { bar } = this;
    this.payouts.register(dayOf(bar.time), this.quantity);
    this.dropPurchase();
    if (!this.quantity) return null;
    const position = { quantity: this.quantity, price: bar.close, entryPrice: this.entry.price, unsold: this.exit ? this.quantity : 0, halted };
    this.unsold = position.unsold;
    const sold = this.traded[this.i];
    this.room = Infinity;
    if (this.exit) this.continueExit(bar.close);
    else this.startExit("end", bar.close);
    this.traded[this.i] = sold;
    return position;
  }

  value() { return this.purse.cash + this.quantity * this.bar.close; }
}

function drawdownOf(equity, capital) {
  let peak = capital;
  return equity.map((value) => {
    peak = Math.max(peak, value);
    return (value / peak - 1) * 100;
  });
}

/** One strategy without the comparison to buy and hold. */
export function simulate(input) {
  const { set, strategy, account, history } = input;
  const run = new Run(input);
  const { bars } = set;
  const last = bars.length - 1;
  const context = { history };
  const buy = strategy.hold ? null : signals(set, strategy.buy, strategy.buyMode, context);
  const sell = strategy.hold ? null : signals(set, strategy.sell, strategy.sellMode, context);
  const equity = [];
  let openPosition = null;
  for (let i = 0; i <= last; i += 1) {
    run.openBar(i);
    run.tradeAtOpen(strategy.hold ? { buy: i === 0, sell: false, time: null }
      : { buy: i > 0 && buy[i - 1], sell: i > 0 && sell[i - 1], time: i > 0 ? bars[i - 1].time : null });
    run.guard(i === last);
    if (i === last) openPosition = run.close(Boolean(history.halted && isoOf(bars[i].time) >= history.last_trade));
    run.purse.cash += run.payouts.pay(dayOf(bars[i].time));
    equity.push(run.value());
  }
  const dividends = run.payouts.summary(last < 0 ? 0 : dayOf(bars[last].time));
  if (last >= 0) equity[last] += dividends.accrued;
  return {
    trades: run.trades, equity, drawdown: drawdownOf(equity, account.capital), openPosition, dividends,
    costs: { fees: run.fees, slippage: run.slippage, dividendTax: dividends.tax },
    liquidity: { enabled: Boolean(account.liquidity), level: Math.floor(median(run.levels) + 0.5) || null, wanted: run.wanted, tooDear: run.wanted > 0 && !run.affordable,
      filledPct: run.wanted ? (1 - run.missed / run.wanted) * 100 : 100,
      longestBuyDays: run.longestBuyDays, longestSellDays: run.longestSellDays, unsold: run.unsold, traded: run.traded },
  };
}

/** The same purse, costs and rules of filling for a share bought on the first day and kept. */
export const buyAndHold = (input) => simulate({ ...input, strategy: HOLD });

/**
 * `equity` and `drawdown` (%, ≤ 0) have a value for each of `set.bars`. A trade:
 * { n, part, reason: "signal" | "stop" | "take" | "time" | "part" | "end", quantity,
 *   entryIndex, entryTime, entryPrice, exitIndex, exitTime, exitPrice, signalTime,
 *   exitSignalTime, pnl, pnlPct, seconds, days, worst, best } — prices with slippage,
 * the result after fees, `worst` and `best` in % of the entry. `openPosition` is what
 * was still held at the last close, before it was valued. `dividends`: { items:
 * [{ …dividend, quantity, gross, tax, net, status: "paid" | "accrued" }], received,
 * accrued, tax }. `buyHold` has the shape of the result itself.
 */
export function runBacktest(input) {
  return { ...simulate(input), buyHold: buyAndHold(input) };
}
