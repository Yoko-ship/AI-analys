// The order being written: what the reader has typed, and what stands where nothing is.
export const NEW_TICKET = { side: "buy", type: "market", unit: "pct", amount: 100, price: null, above: null, rsi: null, bracket: false, stop: 8, take: 20 };
export const TYPES = ["market", "limit", "stop", "rsi"];
export const UNITS = ["pct", "shares", "sum"];
export const QUICK = [25, 50, 75, 100];
export const isPriced = (type) => type === "limit" || type === "stop";

const START_PRICE = { limit: { buy: 0.97, sell: 1.03 }, stop: { buy: 1.03, sell: 0.95 } };
const START_RSI = { buy: { above: false, rsi: 30 }, sell: { above: true, rsi: 75 } };
const digitsOf = (price) => (price < 1 ? 4 : price < 20 ? 2 : price < 1000 ? 1 : 0);

/** The price a limit or a stop opens at: a few per cent from today's. */
export function startPrice(close, side, type) {
  const price = close * START_PRICE[type][side];
  return Number(price.toFixed(digitsOf(price)));
}

/** `figures`, the ticket's preview, keeps its size when the unit changes. */
export function changeTicket(ticket, change, figures = null) {
  const next = { ...ticket, ...change };
  if ("side" in change || "type" in change) Object.assign(next, { price: null, above: null, rsi: null });
  if ("side" in change && next.unit === "pct") next.amount = 100;
  if ("unit" in change && !("amount" in change)) next.amount = { pct: 100, shares: figures?.quantity || 0, sum: Math.trunc(figures?.gross || 0) }[change.unit];
  return next;
}

/** The ticket as simulation.js takes it. */
export function orderOf(ticket, close) {
  const { side, type, unit, amount, bracket, stop, take } = ticket;
  const start = START_RSI[side];
  return {
    side, type, unit, amount,
    price: isPriced(type) ? ticket.price ?? startPrice(close, side, type) : null,
    above: ticket.above ?? start.above, rsi: ticket.rsi ?? start.rsi,
    bracket: side === "buy" && bracket && (stop > 0 || take > 0) ? { stop, take } : null,
  };
}

/** After it is sent: an RSI order is given once, a price is not repeated. */
export const sentTicket = (ticket) => ({ ...ticket, type: ticket.type === "rsi" ? "market" : ticket.type, price: null, above: null, rsi: null });
