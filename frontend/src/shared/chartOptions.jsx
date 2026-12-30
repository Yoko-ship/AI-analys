// What the price charts can draw: the looks and the indicators, each list first as the
// specification of 25.12.2026 names it (§2, §5), then what the site had besides.
import React from "react";

export const CHART_TYPES = [
  { key: "area", label: ["Область", "Maydon", "Area"] },
  { key: "line", label: ["Линия", "Chiziq", "Line"] },
  { key: "candle", label: ["Свечи", "Shamlar", "Candles"] },
  { key: "bars", label: ["Бары", "Barlar", "Bars"] },
];
export const MORE_TYPES = [
  { key: "baseline", label: ["Базовая линия", "Asosiy chiziq", "Baseline"] },
  { key: "columns", label: ["Колонки", "Ustunlar", "Columns"] },
  { key: "heikin_ashi", label: ["Хейкин Аши", "Heikin Ashi", "Heikin Ashi"] },
  { key: "renko", label: ["Ренко", "Renko", "Renko"] },
  { key: "kagi", label: ["Каги", "Kagi", "Kagi"] },
  { key: "point_figure", label: ["Крестики-нолики", "Nuqta va shakl", "Point and Figure"] },
];
/** Built from moves of the price alone, with no calendar. */
export const SYNTHETIC_TYPES = new Set(["kagi", "point_figure", "renko"]);
export const OHLC_TYPES = new Set(["candle", "bars", "heikin_ashi"]);
export const COMPARISON_TYPES = new Set(["line", "area", "baseline", "columns"]);

const TYPE_SHAPES = {
  line: <path d="M3 16.5l5-5.5 3.5 3L15 8l6 6.5" />,
  area: <><path d="M3 19V9.5l5 4L12 6l4.5 6 4.5-3.5V19z" fill="currentColor" fillOpacity="0.22" /><path d="M3 9.5l5 4L12 6l4.5 6 4.5-3.5" /></>,
  candle: <><path d="M8.5 3.5v17M16 5v14" /><rect x="6" y="7.5" width="5" height="8" rx="1" fill="currentColor" fillOpacity="0.25" /><rect x="13.5" y="9" width="5" height="6.5" rx="1" /></>,
  bars: <path d="M7 5v14M4 8h3M7 15h3M16 4v13M13 13h3M16 8h3" />,
};
const SHAPES = {
  ...TYPE_SHAPES,
  indicators: <><path d="M3 17c3 0 3-9 6-9s3 7 6 7 3-10 6-10" /><path d="M3 20.5h18" strokeDasharray="2 2.5" opacity=".6" /></>,
  draw: <><path d="m4 20 1-4.5L16.5 4 20 7.5 8.5 19z" /><path d="m14 6.5 3.5 3.5" /></>,
  compare: <><path d="M3 18l5-6 4 3 4.5-7" /><path d="M19 13v7M15.5 16.5h7" /></>,
  more: <><circle cx="5" cy="12" r="1.4" fill="currentColor" /><circle cx="12" cy="12" r="1.4" fill="currentColor" /><circle cx="19" cy="12" r="1.4" fill="currentColor" /></>,
  full: <path d="M8 3H3v5M16 3h5v5M8 21H3v-5M21 16v5h-5" />,
  restore: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  strategy: <><path d="M4 19V5M4 19h16" /><path d="m7 14 4-4 3 3 5-6" /><path d="M15.5 7H19v3.5" /></>,
  lists: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
};
export const ChartIcon = ({ kind, size = 18 }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SHAPES[kind] || TYPE_SHAPES.line}</svg>
);

// Windows are counted in trading candles (lib/indicators.js).
export const INDICATORS = [
  { key: "volume", color: "#8a94a6", label: ["Объём", "Hajm", "Volume"] },
  { key: "sma20", color: "#e0962a", label: ["SMA 20", "SMA 20", "SMA 20"] },
  { key: "sma50", color: "#a855f7", label: ["SMA 50", "SMA 50", "SMA 50"] },
  { key: "ema20", color: "#3b82f6", label: ["EMA 20", "EMA 20", "EMA 20"] },
  { key: "bb", color: "#14b8a6", label: ["Боллинджер (20, 2)", "Bollinjer (20, 2)", "Bollinger (20, 2)"] },
];
export const PANE_INDICATORS = [
  { key: "rsi", color: "#0ea5c6", label: ["RSI (14)", "RSI (14)", "RSI (14)"] },
  { key: "macd", color: "#ec4899", label: ["MACD (12, 26, 9)", "MACD (12, 26, 9)", "MACD (12, 26, 9)"] },
  { key: "stoch", color: "#84a817", label: ["Стохастик (14, 3)", "Stoxastik (14, 3)", "Stochastic (14, 3)"] },
];
export const MORE_AVERAGES = [
  { key: "sma200", color: "#8b5cf6", label: ["SMA 200", "SMA 200", "SMA 200"] },
  { key: "ema50", color: "#f97316", label: ["EMA 50", "EMA 50", "EMA 50"] },
  { key: "ema200", color: "#be185d", label: ["EMA 200", "EMA 200", "EMA 200"] },
];
export const ALL_INDICATORS = [...INDICATORS, ...PANE_INDICATORS, ...MORE_AVERAGES];
export const INDICATOR_KEYS = ALL_INDICATORS.map(({ key }) => key);

/** The one figure an indicator is read by at a candle. */
export const indicatorValue = (key, values, index) => (key === "bb" ? values.bb?.mid
  : key === "macd" ? values.macd?.line : key === "stoch" ? values.stoch?.k : values[key])?.[index] ?? null;
