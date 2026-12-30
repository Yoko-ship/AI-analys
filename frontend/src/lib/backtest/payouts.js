// Dividends of a run (§5б): who held the share on the register's day is paid on
// the last day of the payment, whether or not the share has been sold since.
import { dayOf } from "./money.js";

const dayOfDate = (date) => dayOf(Date.parse(`${date}T00:00:00Z`) / 1000);

export class Payouts {
  constructor(dividends, account) {
    this.taxRate = (account.dividendTaxPct || 0) / 100;
    this.waiting = (dividends || []).filter(({ record, pay, amount }) => record && pay && amount > 0 && record <= pay)
      .map((dividend) => ({ ...dividend, recordDay: dayOfDate(dividend.record), payDay: dayOfDate(dividend.pay), decisionDay: dayOfDate(dividend.decision || dividend.record) }))
      .sort((a, b) => a.recordDay - b.recordDay);
    this.items = [];
  }

  /** The registers closed by `day` list `quantity` shares. */
  register(day, quantity) {
    while (this.waiting.length && this.waiting[0].recordDay <= day) {
      const dividend = this.waiting.shift();
      if (!quantity) continue;
      const gross = quantity * dividend.amount;
      const tax = gross * this.taxRate;
      this.items.push({ ...dividend, quantity, gross, tax, net: gross - tax, status: "accrued" });
    }
  }

  /** What is paid out by `day`. */
  pay(day) {
    const due = this.items.filter((item) => item.status === "accrued" && item.payDay <= day);
    for (const item of due) item.status = "paid";
    return due.reduce((sum, item) => sum + item.net, 0);
  }

  /** Received and accrued by the last day; a decision not taken yet is nobody's money. */
  summary(lastDay) {
    const items = this.items.filter((item) => item.decisionDay <= lastDay);
    const total = (status, key) => items.reduce((sum, item) => (status && item.status !== status ? sum : sum + item[key]), 0);
    return { items, received: total("paid", "net"), accrued: total("accrued", "net"), tax: total(null, "tax") };
  }
}
