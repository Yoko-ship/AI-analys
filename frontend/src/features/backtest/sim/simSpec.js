// The simulation's chart as LwCanvas takes it: the days up to today and nothing after them.
import { DOWN, UP, aboveZero, customFormat, priceFormatFor } from "../../../charts/lwCore.js";
import { rsi, sma } from "../../../lib/backtest/series.js";
import { percent, plain } from "../model/format.js";

export const SHOWN_BEFORE = 60;
export const COLORS = { sma: "#3f8fe8", average: "#8b7cff", rsi: "#a070e0", asked: "#8a94a6", up: UP, down: DOWN };
const RSI_HEIGHT = 92;
// A line further off than this would flatten the candles; it is still in the table of orders.
const FARTHEST = 0.35;

const line = (key, times, values, color, rest = {}) => ({
  key, kind: "line", data: times.map((time, i) => (values[i] == null ? { time } : { time, value: values[i] })), ...rest,
  options: { color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, ...rest.options },
});

/** One that has worked and waits only for the day's room is at the market: it has no line. */
export const hasLine = ({ type, price }) => price > 0 && type !== "market";

function priceLines({ quantity, average, orders }, words) {
  const make = (price, color, title) => ({ price, color, title, lineStyle: 2, axisLabelVisible: true });
  return [
    ...(quantity ? [make(average, COLORS.average, words.averagePrice)] : []),
    ...orders.filter(hasLine).map(({ side, price, type, reason }) => make(price, side === "buy" ? COLORS.up : COLORS.down,
      reason === "take" ? words.take : reason === "stop" ? words.stopLoss : (side === "buy" ? words.buyLine : words.sellLine)[type])),
  ];
}

/**
 * A purchase under its candle, in green, with the quantity when it adds; a sale over it, in red, with the result,
 * «½» for a part. The days one order took have an arrow each and, at the last, one text for all.
 */
function markers({ trades, start }, times, first, words, lang) {
  const parts = new Map(), orderOf = ({ order, n }) => order ?? `trade ${n}`;
  let held = 0;
  const own = trades.filter(({ side }) => side !== "dividend");
  for (const trade of own) {
    const sum = parts.get(orderOf(trade)) || { quantity: 0, pnl: 0, cost: 0, added: held > 0 };
    parts.set(orderOf(trade), { ...sum, last: trade, quantity: sum.quantity + trade.quantity, pnl: sum.pnl + trade.pnl, cost: sum.cost + trade.quantity * trade.price - trade.fee - trade.pnl });
    held += trade.side === "buy" ? trade.quantity : -trade.quantity;
  }
  return own.map((trade) => {
    const { quantity, pnl, cost, added, last } = parts.get(orderOf(trade)), time = times[start + trade.day - first], ended = last === trade;
    return trade.side === "buy" ? { time, position: "belowBar", shape: "arrowUp", color: UP, text: !ended ? "" : added ? `+${plain(quantity, lang, 0)}` : words.bought }
      : { time, position: "aboveBar", shape: "arrowDown", color: DOWN, text: ended ? `${trade.part ? "½ " : ""}${percent((pnl / cost) * 100, lang)}` : "" };
  });
}

/** The RSI levels to draw: of the orders that wait, and of the one being written. */
function rsiLevels(orders, ticket) {
  const levels = new Map(orders.filter(({ type }) => type === "rsi").map((order) => [order.rsi, order.side === "buy" ? COLORS.up : COLORS.down]));
  if (ticket.type === "rsi" && ticket.rsi >= 1 && ticket.rsi <= 99 && !levels.has(ticket.rsi)) levels.set(ticket.rsi, COLORS.asked);
  return [...levels].map(([price, color]) => ({ price, color, axisLabelVisible: true }));
}

/** { spec, first, bars, paneHeight }: `first` is the index of the first candle drawn. */
export function simSpec({ sim, calendar, ticket, copy, lang }) {
  const first = Math.max(0, sim.start - SHOWN_BEFORE + 1), closes = sim.bars.map(({ close }) => close);
  const bars = sim.bars.slice(first), times = calendar.times.slice(first), last = closes.at(-1);
  const format = aboveZero(priceFormatFor(last, lang)), lines = priceLines(sim, copy.sim.chart);
  const near = lines.map(({ price }) => price).filter((price) => Math.abs(price / last - 1) <= FARTHEST);
  const autoscaleInfoProvider = (own) => {
    const info = own();
    if (!info?.priceRange) return info;
    const { minValue, maxValue } = info.priceRange;
    return { ...info, priceRange: { minValue: Math.min(minValue, ...near), maxValue: Math.max(maxValue, ...near) } };
  };
  const withRsi = ticket.type === "rsi" || sim.orders.some(({ type }) => type === "rsi");
  const series = [
    { key: "price", kind: "candle", data: bars.map(({ open, high, low, close }, i) => ({ time: times[i], open, high, low, close })), markers: markers(sim, times, first, copy.sim.chart, lang), spreadLabels: true, lines,
      options: { upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false, priceFormat: format, priceLineVisible: false, autoscaleInfoProvider } },
    line("sma", times, sma(closes, 50).slice(first), COLORS.sma, { options: { priceFormat: format } }),
    ...(withRsi ? [line("rsi", times, rsi(closes, 14).slice(first), COLORS.rsi, { pane: 1, lines: rsiLevels(sim.orders, ticket),
      options: { lastValueVisible: true, priceFormat: customFormat((value) => plain(value, lang, 0), 1), autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) } })] : []),
  ];
  return { spec: { main: "price", panes: withRsi ? [{ key: "rsi", height: RSI_HEIGHT, title: copy.sim.chart.rsi }] : [], series }, first, bars, paneHeight: withRsi ? RSI_HEIGHT : 0 };
}

/** The badges of reports and dividends on the days drawn: [{ key, type, time, day }]. */
export const badgesOf = (sim, times) => sim.bars.flatMap(({ events }, i) => (i < sim.start - SHOWN_BEFORE + 1 ? []
  : (events || []).filter(({ kind }) => kind !== "payment").map(({ kind }, n) => ({ key: `${i}:${n}`, type: kind, time: times[i], day: i - sim.start }))));
