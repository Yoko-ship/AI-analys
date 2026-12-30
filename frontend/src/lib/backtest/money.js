// Fees and the purse, shared by the backtest and the trading simulation.
import { lowerBound } from "./liquidity.js";

export const DAY = 86400;
export const dayOf = (time) => Math.floor(time / DAY);
const dayOfDate = (date) => Date.parse(`${date}T00:00:00Z`) / 1000 / DAY;

const feeOn = (value, { feePct, minFee }) => Math.max((value * feePct) / 100, minFee || 0);
const sameDay = (order, day) => (order.feeDay === day ? order : { value: 0, fee: 0 });

/** What `value` more adds to an order's fee. The minimum is taken once for each day the order traded on. */
export function charge(order, day, value, account) {
  const before = sameDay(order, day);
  const total = before.value + value;
  const fee = feeOn(total, account);
  Object.assign(order, { feeDay: day, value: total, fee });
  return fee - before.fee;
}

/** The most whole shares `money` buys at `price` with the fee. */
export function affordable(money, price, order, day, account) {
  const before = sameDay(order, day);
  const rate = account.feePct / 100;
  const byRate = (money + before.fee - before.value * rate) / (price * (1 + rate));
  const byMinimum = (money + before.fee - (account.minFee || 0)) / price;
  return Math.max(0, Math.floor(Math.min(byRate, byMinimum) + 1e-9));
}

/** The day money from a sale can be spent: the Nth trading day of the exchange after it. */
export function settlementDay(day, wait, marketDays) {
  if (!wait) return day;
  const next = lowerBound(marketDays, day + 1, dayOfDate);
  const due = marketDays[next + wait - 1];
  return due ? dayOfDate(due) : Infinity;
}

/** Money of the account; what sales brought is part of it before it can be spent. */
export class Purse {
  constructor(cash, wait, marketDays) {
    Object.assign(this, { cash, wait, marketDays, pending: [] });
  }

  spendable(day) {
    if (this.pending.length) this.pending = this.pending.filter(({ due }) => due > day);
    return this.pending.reduce((left, { amount }) => left - amount, this.cash);
  }

  spend(amount) { this.cash -= amount; }

  receive(amount, day) {
    this.cash += amount;
    if (this.wait) this.pending.push({ due: settlementDay(day, this.wait, this.marketDays), amount });
  }
}
