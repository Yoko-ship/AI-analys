import React from "react";
import { priceFormatFor, toTime } from "../charts/lwCore.js";
import { PLAIN_SCALE, TEXT_MAX, changeDrawings, drawingsKey, openDrawings, percentScale, rulerFigures, saveDrawings, trendPoints } from "../lib/chartDrawings.js";
import { formatChangeAmount, formatChangePercent, formatRatio } from "../lib/numberFormat.js";
import { barsText, drawnWords } from "./drawingCopy.js";

const MAGNET_KEY = "uz_chart_magnet";
const readMagnet = () => { try { return localStorage.getItem(MAGNET_KEY) === "1"; } catch { return false; } };
let lastId = 0;
const newId = () => `${Date.now().toString(36)}-${(lastId += 1).toString(36)}`;

function dateText(time, lang) {
  const date = new Date(time * 1000), within = time % 86400 !== 0;
  return date.toLocaleString(lang === "en" ? "en-US" : "ru-RU", { timeZone: "UTC", day: "numeric", month: "short", year: "2-digit",
    ...(within ? { hour: "2-digit", minute: "2-digit" } : null) });
}

/**
 * What the reader draws on one security's chart (lib/chartDrawings.js), for the company
 * chart and the extended one: `canvas` goes to LwCanvas, the rest to ChartDrawingTools.
 *
 * `bars` are the candles on screen and `base` the price a comparison's percents start
 * from. `off`: the look has no dates to draw at; the drawings wait for another one.
 * `view` names the interval and the look: a half-made drawing does not outlive it.
 */
export function useChartDrawings({ ticker, adjustments, bars, base = null, off = false, view, lang }) {
  const [state, dispatch] = React.useReducer(changeDrawings, ticker, openDrawings);
  if (state.ticker !== ticker) dispatch({ type: "open", ticker });
  const [magnet, setMagnet] = React.useState(readMagnet);
  const [menu, setMenu] = React.useState(null);
  const [editor, setEditor] = React.useState(null);      // text being typed: { id?, point, x, y, value }
  const rootRef = React.useRef(null);
  const layer = React.useRef(null);

  // Saved as it changes, and not merely because it was read.
  const saved = React.useRef(state.items);
  const savedFor = React.useRef(ticker);
  React.useEffect(() => {
    if (savedFor.current === state.ticker && saved.current !== state.items) saveDrawings(state.ticker, state.items);
    saved.current = state.items;
    savedFor.current = state.ticker;
  }, [state.ticker, state.items]);
  // The same security open in another tab.
  React.useEffect(() => {
    const onStorage = (event) => {
      if (event.key !== drawingsKey(ticker)) return;
      savedFor.current = null;
      dispatch({ type: "open", ticker });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [ticker]);

  React.useEffect(() => { if (adjustments?.length) dispatch({ type: "restate", splits: adjustments }); }, [adjustments, state.items]);
  React.useEffect(() => { dispatch({ type: "drop" }); setMenu(null); setEditor(null); }, [ticker, view]);

  const times = React.useMemo(() => (bars || []).map((bar) => toTime(bar.date)), [bars]);
  const lastPrice = bars?.at(-1)?.close || 1;
  const say = React.useMemo(() => {
    const { formatter } = priceFormatFor(lastPrice, lang);
    const words = drawnWords(lang);
    return {
      words, price: formatter, percent: (value) => formatChangePercent(value, lang), date: (time) => dateText(time, lang),
      ratio: (value) => formatRatio(value, 3, lang),
      ruler: (points) => {
        const { change, percent, bars: count, from, to } = rulerFigures(points, times);
        const amount = Math.abs(lastPrice) >= 1 ? formatChangeAmount(change, lang) : `${change > 0 ? "+" : ""}${formatter(change)}`;
        return `${amount} (${formatChangePercent(percent, lang)}) · ${barsText(Math.abs(count), lang)} · ${dateText(from, lang)} – ${dateText(to, lang)}`;
      },
    };
  }, [lang, lastPrice, times]);

  const splits = React.useRef(adjustments);
  splits.current = adjustments;
  const act = React.useMemo(() => {
    const add = (action) => dispatch({ ...action, id: newId(), splits: splits.current });
    const pick = (tool, text) => { setMenu(null); setEditor(null); dispatch({ type: "tool", tool, text }); };
    return {
      pick, setMenu, setEditor,
      undo: () => dispatch({ type: "undo" }), redo: () => dispatch({ type: "redo" }),
      remove: () => dispatch({ type: "remove" }), clear: () => { setEditor(null); dispatch({ type: "clear" }); },
      hide: () => dispatch({ type: "hide" }),
      toggleMagnet: () => setMagnet((on) => {
        try { localStorage.setItem(MAGNET_KEY, on ? "0" : "1"); } catch { /* storage blocked */ }
        return !on;
      }),
      point: (point, reach) => add({ type: "point", point, reach }),
      stroke: (points) => add({ type: "stroke", points }),
      select: (id) => dispatch({ type: "select", id }),
      change: (drawing) => dispatch({ type: "change", drawing }),
      escape: () => dispatch({ type: "escape" }),
      write: (at, value) => {
        setEditor(null);
        const text = value.slice(0, TEXT_MAX);
        if (!at.id) add({ type: "point", point: at.point, text });
        else if (text.trim()) dispatch({ type: "change", drawing: { ...at.drawing, text } });
        else dispatch({ type: "remove", id: at.id });
      },
    };
  }, []);

  const { items } = state;
  const edit = React.useCallback((id) => {
    const drawing = items.find((item) => item.id === id);
    const spot = drawing && layer.current?.spot(drawing.points[0]);
    if (spot) setEditor({ id, drawing, ...spot, value: drawing.text });
  }, [items]);

  const canvas = React.useMemo(() => ({
    items: editor?.id ? items.filter((item) => item.id !== editor.id) : items,
    tool: state.tool, draft: state.draft, ruler: state.ruler, selected: state.selected, hidden: state.hidden || off, disabled: off,
    magnet, bars, scale: base ? percentScale(base) : PLAIN_SCALE, say, layer,
    onPoint: act.point, onStroke: act.stroke, onSelect: act.select, onChange: act.change, onText: (at) => act.setEditor({ ...at, value: "" }), onEdit: edit,
  }), [items, editor?.id, state.tool, state.draft, state.ruler, state.selected, state.hidden, off, magnet, bars, base, say, act, edit]);

  // The keys belong to the drawings while the chart or its tools are in use.
  const keys = React.useRef(null);
  keys.current = (event) => {
    if (event.defaultPrevented || event.target.closest?.("input, textarea, select, [contenteditable='true']")) return;
    const root = rootRef.current, focused = document.activeElement;
    const near = Boolean(root?.contains(focused));
    const command = (event.ctrlKey || event.metaKey) && !event.altKey;
    let run = null;
    if (event.key === "Escape") {
      if (menu && (near || focused === document.body)) run = () => setMenu(null);
      else if (state.tool || ((state.ruler || state.selected) && (near || focused === document.body))) run = act.escape;
    } else if (!near) return;
    else if (event.key === "Delete" || event.key === "Backspace") run = state.selected && !command ? act.remove : null;
    else if (command && event.code === "KeyZ") run = event.shiftKey ? act.redo : act.undo;
    else if (event.ctrlKey && event.code === "KeyY") run = act.redo;
    if (!run) return;
    event.preventDefault();
    event.stopPropagation();
    run();
  };
  React.useEffect(() => {
    const onKey = (event) => keys.current(event);
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  const attributes = {
    "data-drawings": items.length, "data-drawing-tool": state.tool || undefined, "data-selected-drawing": state.selected || undefined,
    "data-drawings-hidden": state.hidden || undefined, "data-trend-points": trendPoints(state),
  };
  return { ...act, state, canvas, attributes, off, magnet, menu, editor, edit, rootRef, focusChart: () => rootRef.current?.querySelector(".lw-canvas")?.focus({ preventScroll: true }),
    rulerText: state.ruler ? say.ruler(state.ruler) : null };
}
