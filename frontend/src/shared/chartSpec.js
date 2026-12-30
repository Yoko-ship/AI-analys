// What a price chart puts on its canvas (charts/LwCanvas.jsx) for one view. Pure.
import { LineType } from "lightweight-charts";
import {
  DOWN, DOWN_FILL, DOWN_FILL_FAINT, UP, UP_FILL, UP_FILL_FAINT, customFormat, heikinAshi, levelLine, moveTones,
  ohlcBar, percentFormat, priceFormatFor, syntheticSeries, toTime, volumeColumns,
} from "../charts/lwCore.js";
import { joinedCandles } from "../lib/chartIntervals.js";
import { ALL_INDICATORS, OHLC_TYPES, PANE_INDICATORS, SYNTHETIC_TYPES } from "./chartOptions.jsx";

const colorOf = (key) => ALL_INDICATORS.find((one) => one.key === key).color;
const AVERAGES = ["sma20", "sma50", "sma200", "ema20", "ema50", "ema200"];
// The columns of the volume take the foot of the plot; the price keeps clear of the tallest.
const VOLUME_TOP = 0.78;
const drawnAt = (values, times, scale = (value) => value) => times.map((time, i) => (values?.[i] == null ? { time } : { time, value: scale(values[i]) }));

// The room under the lowest price is the volume's: no price is written there below zero.
const aboveZero = (format) => ({ ...format, formatter: (value) => (value < 0 ? "" : format.formatter(value)) });

/** The exchange's daily limit: a move that stopped exactly at ±20 % was stopped by a rule. */
function limitMarks(points, times) {
  return points.flatMap((point, i) => {
    const before = i ? points[i - 1].close : null;
    return before && Math.abs(Math.abs(point.close / before - 1) * 100 - 20) < 0.5
      ? [{ time: times[i], position: "inBar", color: "#fbbf24", shape: "square", size: 0.6 }] : [];
  });
}

/**
 * `type` is the look drawn, `points` its candles, `cmp` the comparison on one percent
 * scale or null, `values` the indicators on candle by candle (lib/indicators.js),
 * `level` the close the period began with. `steps`: a thinly traded share by the day.
 */
export function chartSpec({ type, points, cmp, values, indicators, level, steps, within, prefs, paneHeight, lang }) {
  if (!points.length) return null;
  const synthetic = SYNTHETIC_TYPES.has(type);
  const times = points.map((point) => toTime(point.date));
  const tones = moveTones(points);
  const closes = cmp ? cmp.basePct : points.map((point) => point.close);
  const base = cmp ? 0 : level ?? closes[0];
  const up = closes.at(-1) >= base;
  const color = up ? UP : DOWN;
  const priceFormat = cmp ? percentFormat(lang) : aboveZero(priceFormatFor(points.at(-1).close, lang));
  const last = { lastValueVisible: prefs.lastPrice, priceLineVisible: prefs.lastPrice, priceFormat };
  const lineType = steps ? LineType.WithSteps : LineType.Simple;
  const data = drawnAt(closes, times);
  const marks = { pointMarkersVisible: steps && points.length <= 260 };
  const markers = steps && !synthetic ? limitMarks(points, times) : [];
  const series = [];
  const price = (kind, bars, options, more) => series.push({ key: "price", kind, data: bars, options: { ...last, ...options }, markers, ...more });
  let labels = null;

  if (synthetic) {
    const figure = syntheticSeries(type, points);
    labels = figure.labels;
    price(figure.kind, figure.data, figure.kind === "line" ? { lineType: LineType.WithSteps, lineWidth: 2 }
      : type === "point_figure" ? { upColor: "rgba(0,0,0,0)", downColor: "rgba(0,0,0,0)", borderVisible: false, wickVisible: false }
        : { upColor: UP_FILL, downColor: DOWN_FILL, borderUpColor: UP, borderDownColor: DOWN, wickVisible: false },
    { markers: [], glyphs: figure.glyphs ? { columns: figure.glyphs, box: figure.box } : null });
  } else if (OHLC_TYPES.has(type)) {
    if (within) series.push(levelLine(points, times, priceFormat, tones));
    const smooth = type === "heikin_ashi";
    const bars = smooth ? heikinAshi(points) : within ? joinedCandles(points) : points;
    const colors = smooth ? moveTones(bars) : tones;
    price(type === "bars" ? "bar" : "candle", bars.map((bar, i) => ohlcBar(bar, times[i], colors[i])), type === "bars"
      ? { upColor: UP, downColor: DOWN, thinBars: false }
      : { upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN });
  } else if (type === "columns") {
    price("histogram", data.map((bar, i) => ({ ...bar, color: i && bar.value < data[i - 1].value ? DOWN : UP })), cmp ? { base: 0 } : {});
  } else if (type === "baseline") {
    price("baseline", data, { lineType, lineWidth: 2, baseValue: { type: "price", price: base }, topLineColor: UP, bottomLineColor: DOWN,
      topFillColor1: UP_FILL, topFillColor2: UP_FILL_FAINT, bottomFillColor1: DOWN_FILL_FAINT, bottomFillColor2: DOWN_FILL });
  } else if (type === "area" && !cmp && prefs.fill) {
    price("area", data, { lineType, lineColor: color, lineWidth: 2, topColor: up ? UP_FILL : DOWN_FILL, bottomColor: up ? UP_FILL_FAINT : DOWN_FILL_FAINT, ...marks });
  } else {
    price("line", data, { lineType, color, lineWidth: 2, ...marks });
  }

  const panes = [];
  if (!synthetic) {
    const toScale = cmp ? (value) => (value / cmp.base0 - 1) * 100 : undefined;
    const line = (key, values_, lineColor, more = {}, pane = 0) => series.push({ key, kind: "line", pane,
      data: drawnAt(values_, times, pane ? undefined : toScale),
      options: { color: lineColor, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: pane ? priceFormatFor(100, lang) : priceFormat, ...more } });
    if (values.bb) {
      line("bb:upper", values.bb.upper, "rgba(20,184,166,0.75)", { lineWidth: 1 });
      line("bb:lower", values.bb.lower, "rgba(20,184,166,0.75)", { lineWidth: 1 });
      line("bb:mid", values.bb.mid, "rgba(20,184,166,0.5)", { lineWidth: 1, lineStyle: 2 });
    }
    AVERAGES.forEach((key) => { if (values[key]) line(key, values[key], colorOf(key)); });
    cmp?.series.forEach((peer) => series.push({ key: `cmp:${peer.ticker}`, kind: "line", data: drawnAt(peer.pct, times),
      options: { color: peer.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: prefs.lastPrice, crosshairMarkerRadius: 3, priceFormat } }));

    const withVolume = indicators.includes("volume") && !cmp;
    series.find((one) => one.key === "price").scale = { scaleMargins: { top: 0.08, bottom: withVolume ? 1 - VOLUME_TOP + 0.04 : 0.08 } };
    if (withVolume) {
      series.push({ key: "volume", kind: "histogram", data: volumeColumns(points, times, tones), scale: { scaleMargins: { top: VOLUME_TOP, bottom: 0 } },
        options: { priceScaleId: "vol", priceFormat: customFormat(() => ""), lastValueVisible: false, priceLineVisible: false } });
    }

    const li = lang === "uz" ? 1 : lang === "en" ? 2 : 0;
    PANE_INDICATORS.filter(({ key }) => indicators.includes(key)).forEach(({ key, label, color: tone }) => {
      const pane = panes.push({ key, height: paneHeight, title: label[li] });
      const span = (from, to) => ({ autoscaleInfoProvider: () => ({ priceRange: { minValue: from, maxValue: to } }) });
      if (key === "rsi") {
        line("rsi", values.rsi, tone, span(0, 100), pane);
        series.at(-1).lines = [{ price: 30 }, { price: 70 }];
      } else if (key === "stoch") {
        line("stoch:k", values.stoch?.k, tone, span(0, 100), pane);
        series.at(-1).lines = [{ price: 20 }, { price: 80 }];
        line("stoch:d", values.stoch?.d, "#f97316", { ...span(0, 100), lineStyle: 2, lineWidth: 1.2 }, pane);
      } else {
        series.push({ key: "macd:hist", kind: "histogram", pane, lines: [{ price: 0 }],
          data: drawnAt(values.macd?.hist, times).map((bar) => (bar.value == null ? bar : { ...bar, color: bar.value >= 0 ? "rgba(47,197,132,0.45)" : "rgba(238,106,96,0.45)" })),
          options: { priceLineVisible: false, lastValueVisible: false, priceFormat: priceFormatFor(100, lang) } });
        line("macd:line", values.macd?.line, tone, {}, pane);
        line("macd:signal", values.macd?.signal, "#e0962a", { lineWidth: 1.2 }, pane);
      }
    });
  }
  return { series, main: "price", panes, hourly: within, labels, color };
}
