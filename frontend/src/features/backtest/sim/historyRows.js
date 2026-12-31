// The history as it is read: one row for one order, however many days it took.

/**
 * [{ key, side, reason, part, quantity, price, fee, pnl, pnlPct, day, days }], the newest first.
 * The price is the average one, the sums are of all its days, `day` is the last of them and
 * `days` how long it took. A trade without an order, and one kept from before, is on its own.
 */
export function historyRows(trades) {
  const rows = new Map();
  for (const trade of trades) {
    const { n, day, side, order, quantity, price, fee, pnl } = trade, key = order == null ? `trade ${n}` : `${side} ${order}`, row = rows.get(key);
    // What was sold had cost this much, whatever the result.
    const cost = side === "sell" ? quantity * price - fee - pnl : 0;
    if (!row) { rows.set(key, { ...trade, key, value: quantity * price, cost, from: day }); continue; }
    rows.delete(key);   // its place is that of its last day
    rows.set(key, { ...row, ...trade, key, from: row.from, quantity: row.quantity + quantity, value: row.value + quantity * price, fee: row.fee + fee, cost: row.cost + cost, pnl: pnl == null ? null : row.pnl + pnl });
  }
  return [...rows.values()].reverse().map(({ value, cost, from, ...row }) => {
    const one = from === row.day;
    return { ...row, days: row.day - from + 1, ...(one ? null : { price: value / row.quantity, pnlPct: row.pnl == null ? null : cost ? (row.pnl / cost) * 100 : 0 }) };
  });
}
