// The price chart as LwCanvas takes it: candles, the strategy's trades, lines and panes.
import { DOWN, UP, aboveZero, customFormat, priceFormatFor, toneFill } from "../../../charts/lwCore.js";
import { of, operandText, series } from "../../../lib/backtest/indicators.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { amount, percent, plain } from "../model/format.js";
import { levelsOf, panesOf, usedBy } from "./shown.js";

// Told apart on both themes; the average volume is the specification's yellow.
const LINES = ["#d9a531", "#3f8fe8", "#e0803a", "#a070e0", "#d64f9a"];
const BAND = "#8a94a6", LONG = "#2aa8a8", AVERAGE = "#d9a531";
const PANE_COLOR = { rsi: "#a070e0", stk: "#2aa8a8", macd: "#3f8fe8", macds: "#e0803a" };
export const PANE_HEIGHT = { vol: 84, rsi: 92, macd: 92, stoch: 92 };

const line = (key, times, values, color, { pane = 0, width = 1.5, dashed = false, last = false, format } = {}) => ({
  key, kind: "line", pane,
  data: times.map((time, i) => (values[i] == null ? { time } : { time, value: values[i] })),
  options: { color, lineWidth: width, lineStyle: dashed ? 2 : 0, priceLineVisible: false, lastValueVisible: last, crosshairMarkerVisible: false, ...(format ? { priceFormat: format } : null) },
});

function priceLines({ set, strategy, shown, context }, times, lang) {
  const { price } = usedBy(strategy);
  const drawn = price.map((operand) => ({ operand, band: operand.id.startsWith("bb") }));
  if (shown.includes("bb") && !drawn.some(({ band }) => band)) drawn.push(...["bbu", "bbm", "bbl"].map((id) => ({ operand: of(id), band: true })));
  if (shown.includes("sma200") && !price.some(({ id, params }) => id === "sma" && params.n === 200)) drawn.push({ operand: of("sma", { n: 200 }), long: true });
  let next = 0;
  return drawn.map(({ operand, band, long }) => {
    const color = band ? BAND : long ? LONG : LINES[(next++) % LINES.length];
    const name = operandText(operand, lang);
    return { name, color, series: line(`price:${name}`, times, series(set, operand, context), color, { width: band ? 1 : 1.5, dashed: operand.id === "bbm" }) };
  });
}

function volumePane({ set, strategy, context }, times, pane, lang) {
  const format = customFormat((value) => amount(value, lang), 1);
  const averages = usedBy(strategy).vol.filter(({ id }) => id === "vsma");
  return [
    { key: "volume", kind: "histogram", pane, data: set.bars.map((bar, i) => ({ time: times[i], value: bar.volume, color: toneFill(bar.close >= bar.open ? 1 : -1, 0.5) })),
      options: { priceLineVisible: false, lastValueVisible: false, priceFormat: format }, scale: { scaleMargins: { top: 0.2, bottom: 0 } } },
    ...(averages.length ? averages : [of("vsma")]).map((operand) => line(`volume:${operand.params.n}`, times, series(set, operand, context), AVERAGE, { pane, format })),
  ];
}

function linePane({ set, strategy, context }, key, times, pane, lang) {
  const used = usedBy(strategy)[key];
  let operands = used.length ? used : [of({ rsi: "rsi", macd: "macd", stoch: "stk" }[key])];
  if (key === "macd" && !operands.some(({ id }) => id === "macds")) operands = [...operands, of("macds", operands[0].params)];
  if (key === "macd" && !operands.some(({ id }) => id === "macd")) operands = [of("macd", { f: operands[0].params.f, s: operands[0].params.s }), ...operands];
  const format = customFormat((value) => plain(value, lang, key === "macd" ? 2 : 0));
  const id = operands[0].id;
  return operands.map((operand, i) => ({
    ...line(`${key}:${operandText(operand, "en")}`, times, series(set, operand, context), i && PANE_COLOR[operand.id] === PANE_COLOR[id] ? LINES[i % LINES.length] : PANE_COLOR[operand.id], { pane, last: true, format }),
    ...(i ? null : { lines: (key === "macd" ? [0] : levelsOf(strategy, id)).map((price) => ({ price, axisLabelVisible: key !== "macd" })) }),
  }));
}

/** Arrows of the trades: a purchase under its candle, a sale over it with the result. */
export function tradeMarkers(trades, times, copy, lang) {
  const markers = [];
  const bought = new Set();
  for (const trade of trades) {
    // A part sold has a row of its own; the purchase was one.
    if (!bought.has(trade.entryIndex)) markers.push({ time: times[trade.entryIndex], position: "belowBar", shape: "arrowUp", color: UP, text: "" });
    bought.add(trade.entryIndex);
    const lead = trade.part ? "½ " : copy.marker[trade.reason] ? `${copy.marker[trade.reason]} ` : "";
    markers.push({ time: times[trade.exitIndex], position: "aboveBar", shape: "arrowDown", color: trade.pnl > 0 ? UP : DOWN, text: lead + percent(trade.pnlPct, lang) });
  }
  return markers.sort((a, b) => a.time - b.time);
}

/** { spec, legend: [{ name, color }], paneHeights } for the period's candles. */
export function priceSpec({ set, strategy, shown, trades, context, copy, lang }) {
  const times = set.bars.map((bar) => bar.time), input = { set, strategy, shown, context };
  const overlays = priceLines(input, times, lang), keys = panesOf(shown);
  const panes = keys.map((key) => ({ height: PANE_HEIGHT[key], title: copy.indicators[key] }));
  return {
    spec: {
      main: "price", panes, hourly: Boolean(intervalMinutes(set.interval)),
      series: [
        { key: "price", kind: "candle", data: set.bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })),
          options: { upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, priceFormat: aboveZero(priceFormatFor(set.bars.at(-1)?.close, lang)), priceLineVisible: false },
          markers: tradeMarkers(trades, times, copy, lang), spreadLabels: true, scale: { scaleMargins: { top: 0.12, bottom: 0.14 } } },
        ...overlays.map((overlay) => overlay.series),
        ...keys.flatMap((key, i) => (key === "vol" ? volumePane(input, times, i + 1, lang) : linePane(input, key, times, i + 1, lang))),
      ],
    },
    legend: overlays.map(({ name, color }) => ({ name, color })),
    panesHeight: panes.reduce((sum, pane) => sum + pane.height, 0),
  };
}

