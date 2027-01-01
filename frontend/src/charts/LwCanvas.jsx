// TradingView Lightweight Charts™
// Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/
// Licensed under the Apache License 2.0. Its logo stands on the chart, as the terms ask.
import React from "react";
import {
  createChart, createSeriesMarkers, createTextWatermark, AreaSeries, LineSeries, BaselineSeries, CandlestickSeries,
  BarSeries, HistogramSeries, CrosshairMode, ColorType, PriceScaleMode, TickMarkType, TrackingModeExitMode,
} from "lightweight-charts";
import {
  readChartTheme, nearestInt, LastPointPrimitive, PointFigurePrimitive, SegmentsPrimitive, BoxesPrimitive,
} from "./lwCore.js";
import { FADE_MS, PANE_MS, ZOOM_MS, appear, easeOut, isStill, play } from "./motion.js";
import { drawingLayer } from "./drawingGestures.js";
import { CutColumns } from "./cutColumns.js";
import { MarkerLabelsPrimitive } from "./markerLabels.js";
import { chartDay, chartTick } from "../lib/dayMonth.js";
import "./lwCanvas.css";
import { RIGHT_GAP, gapAfter, gapWithin, isAtEnd, panRange, refit, restingPlace, takesWheel, wheelFactor, zoomRange } from "./chartZoom.js";

const TICK_KINDS = new Map([[TickMarkType.Year, "year"], [TickMarkType.Month, "month"], [TickMarkType.DayOfMonth, "day"]]);
const KINDS = {
  line: LineSeries, area: AreaSeries, baseline: BaselineSeries,
  candle: CandlestickSeries, bar: BarSeries, histogram: HistogramSeries,
};

// Over an indicator there is room for its name.
const PANE_MARGINS = { top: 0.2, bottom: 0.08 };
// Fewer bars than this and a zoomed view stops being a chart.
const MIN_VISIBLE_BARS = 12;
const TO_LAST_MS = 600;
const AXIS_TEXT = 12;
/** Frames the library needs before a new view stands where it was put. */
const SETTLE = 3;
// What has a line with an end to mark.
const LINES = new Set(["line", "area", "baseline"]);

/**
 * One Lightweight Charts canvas, driven by a declarative spec.
 *
 * Number formats belong to the series (options.priceFormat), so an RSI pane
 * and a price pane on one canvas each read in their own unit.
 *
 * spec = {
 *   series: [{ key, kind, pane, data, options, markers, glyphs, segments, boxes, lines, scale }],
 *   (`spreadLabels`: the texts of `markers` keep off one another, markerLabels.js; an object
 *   there is the look of them, { outlined, most }),
 *   (`top`: a function of the visible logical range that gives the top of the scale, from zero, or
 *   null for the library's own; kind "column" cuts and marks what is above it, cutColumns.js),
 *   main: key of the series the crosshair, clicks and the visible range read,
 *   panes: [{ key, height, title, margins }] for panes 1…n (pane 0 takes the rest; `margins` of its scale, instead of the usual),
 *   (a `paneTitles` prop, one entry per sub-pane, overrides a title in place —
 *   for a heading that follows the view, which must not rebuild the series),
 *   hourly: the axis carries hours,
 *   labels: Map(time → date) for synthetic types with no calendar of their own,
 * }
 *
 * The series are rebuilt whenever the spec changes; the visible range survives
 * that unless `viewKey` changed, in which case `initialView` ({ from, to } in
 * chart time, or null to fit everything) is applied. Bumping `resetToken`
 * re-applies it. `focus` ({ from, to, token } in chart time) moves the view to
 * a span — a pattern picked from a list — without resetting anything else.
 *
 * `overlay(layout)` draws HTML over the canvas — badges a reader can tab to and
 * tap. `layout` is { width, height, x(time), index(x) } of the price pane, renewed on
 * every pan, zoom, resize and rebuild; `index` is the bar at a place, whole or not.
 *
 * `cursor` is a ref that receives { show(time) }: the crosshair of this chart put at a
 * time by another one, or taken away with null. `onHover` is not told of it.
 *
 * `followNewBars`: when a rebuild brings a later last bar and the reader has not
 * moved the view, it opens again on `initialView`, so a running session stays
 * in sight; a view the reader chose is left where it is.
 *
 * Without `explore` the scroll-wheel over the chart scrolls the PAGE and
 * Ctrl + wheel zooms.
 *
 * `explore` is the behaviour of the price charts, which share one set of
 * gestures (chartZoom.js): { wheel: "hover" | "plain", floor, onZoom, onLimit,
 * onWheelZoom, onDefault, controls }. With "plain" the wheel always zooms. With
 * "hover", for a chart in the middle of a long page, it zooms once the mouse has
 * been moved over the plot or clicked it (`data-wheel="zoom"`), until the mouse
 * leaves, Esc, or another window; a page scroll that brings the chart under a
 * still mouse goes on (takesWheel). After Esc the wheel is the page's until the
 * mouse comes back or clicks. `onWheelZoom` is told of each such zoom.
 * With `explore`, `initialView` is a pair of bar indices, a view the reader
 * moved stays on its candles when older ones arrive before them, and `onRange`
 * also says `atEnd` and `atStart`. `floor(right)` is the first bar a zoom may
 * reach with `right` on the edge; `controls` is a ref that receives { toLast }.
 * `axis` = { tick(time), title(time) } names the bars under the chart and at the
 * crosshair. `room` is the part of the view an opening leaves empty after the last bar, for what is shown there.
 *
 * `log`: the price scale is logarithmic.
 *
 * `reveal` = { key, ms }: with a new key the chart is drawn from left to right in `ms`,
 * a point running ahead of the line. A new view under the same key is reached by a
 * smooth zoom, and a new sub-pane opens by its height. A press, the wheel or a key ends
 * all of it at once (motion.js).
 *
 * `drawing` (shared/useChartDrawings.js) is what the reader draws, on a chart with
 * `explore`: it lies over the main series and changes without rebuilding any.
 */
export default function LwCanvas({
  spec, height, lang, grid = true, crosshair = true, pan = true, viewKey, initialView = null,
  resetToken = 0, focus = null, paneTitles = null, preserveTimeOnPrepend = false, followNewBars = false, onHover, onClick, onRange, onReady, overlay = null, cursor = null, explore = null, axis = null, drawing = null, log = false, reveal = null, className = "", style, ...rest
}) {
  const boxRef = React.useRef(null);
  const chartRef = React.useRef(null);
  const liveRef = React.useRef({ series: new Map(), detach: [] });
  const cbRef = React.useRef({});
  const specRef = React.useRef(spec);
  const initialViewRef = React.useRef(initialView);
  const viewKeyRef = React.useRef(undefined);
  // The view as it stood when the previous series were taken down.
  const lastRangeRef = React.useRef(null);
  const lastFirstTimeRef = React.useRef(null);
  const lastTimeRef = React.useRef(null);
  // The first candle in view when the series were taken down, and whether the last was.
  const placeRef = React.useRef(null);
  // Home was pressed: the view stays on the first candle while older ones arrive.
  const homeRef = React.useRef(false);
  // On the way to the last candle; anything the reader does ends it.
  const toLastRef = React.useRef(false);
  const actRef = React.useRef({});
  const movedRef = React.useRef(false);
  const rebuildingRef = React.useRef(false);
  // The view being opened, by number, until the library has drawn it; 0 after.
  // The range it gives before that is the previous one, or a guess.
  const openingRef = React.useRef(0);
  const openedRef = React.useRef(0);
  const [themeTick, setThemeTick] = React.useState(0);
  const [layout, setLayout] = React.useState(null);
  // Whether the plain wheel is the chart's, and whether Esc has given it back. The
  // ref decides: a wheel can follow the first move before React draws again.
  const wheelRef = React.useRef({ held: false, refused: false });
  const [wheelZooms, setWheelZooms] = React.useState(false);
  const holdWheel = React.useCallback((held, refused = false) => {
    wheelRef.current = { held, refused };
    setWheelZooms(held);
  }, []);
  const frameRef = React.useRef(0);
  const drawingRef = React.useRef(null);
  // The movements under way, by name, and what they start from.
  const movesRef = React.useRef(new Map());
  const revealedRef = React.useRef(null);
  const paneKeysRef = React.useRef(null);
  const heightRef = React.useRef(height);
  const leadRef = React.useRef(null);
  const pulseRef = React.useRef(null);
  const hasOverlay = Boolean(overlay);
  // Another chart is putting the crosshair here.
  const placingRef = React.useRef(false);

  const exploring = Boolean(explore);
  cbRef.current = { onHover, onClick, onRange, onReady, explore, pan, crosshair };
  const paneTitlesRef = React.useRef(paneTitles);
  paneTitlesRef.current = paneTitles;

  // The last price of a line beats three times, then stands still.
  const pulseLast = () => {
    const chart = chartRef.current, main = specRef.current?.series.find((item) => item.key === specRef.current.main);
    const last = main?.data.at(-1), pulse = pulseRef.current;
    if (!chart || !pulse || isStill() || !LINES.has(main?.kind) || last?.value == null) return;
    const x = chart.timeScale().timeToCoordinate(last.time), y = liveRef.current.series.get(main.key)?.priceToCoordinate(last.value);
    if (x == null || y == null || x > chart.timeScale().width()) return;
    pulse.style.color = main.options?.lineColor || main.options?.color || "currentColor";
    pulse.style.left = `${x}px`;
    pulse.style.top = `${y}px`;
    pulse.dataset.on = "";
  };

  // One measurement a frame, after the library has laid its panes out.
  const measure = React.useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = 0;
        const chart = chartRef.current;
        if (!chart) return;
        const ts = chart.timeScale();
        setLayout({ width: ts.width(), height: chart.panes()[0]?.getHeight() || 0, x: (time) => ts.timeToCoordinate(time), index: (x) => ts.coordinateToLogical(x) });
      });
    });
  }, []);

  // The library takes a range over with its next drawing. A gesture that comes before it
  // goes on from the range set, not from the one still on screen.
  const pendingRef = React.useRef(null);
  // The range in view and the width it is in view at. The library moves the candles when the
  // width changes, so the range is put back; until then what it says is not the reader's.
  const shownRef = React.useRef({ range: null, width: 0 });
  const resized = React.useCallback(() => exploring && shownRef.current.range && shownRef.current.width !== chartRef.current.timeScale().width(), [exploring]);
  const setRange = React.useCallback((range) => {
    const ts = chartRef.current.timeScale();
    ts.setVisibleLogicalRange(range);
    pendingRef.current = range;
    shownRef.current = { range, width: shownRef.current.width || ts.width() };
    requestAnimationFrame(() => { if (pendingRef.current === range) pendingRef.current = null; });
  }, []);
  const rangeNow = React.useCallback(() => pendingRef.current || (resized() ? shownRef.current.range : chartRef.current.timeScale().getVisibleLogicalRange()), [resized]);

  // The visible data span, reported as indices into the main series' data.
  const reportRange = React.useCallback(() => {
    const chart = chartRef.current;
    const s = specRef.current;
    const main = s?.series.find((x) => x.key === s.main);
    const lr = chart && rangeNow();
    if (rebuildingRef.current || !chart || !main || !lr || !main.data.length) return;
    const last = main.data.length - 1;
    // "Changed" means the reader moved away from the view the chart opened on:
    // the bars that view shows, not whatever range an interim frame reported.
    const view = initialViewRef.current;
    let expFrom = 0, expTo = last;
    if (view && exploring) {
      expFrom = view.from;
      expTo = Math.min(last, view.to);
    } else if (view) {
      const i = main.data.findIndex((d) => d.time >= view.from);
      expFrom = i < 0 ? 0 : i;
    }
    if (openingRef.current) {
      movedRef.current = false;
      cbRef.current.onRange?.({ from: expFrom, to: expTo, changed: false, logicalFrom: expFrom, atEnd: expTo === last, atStart: expFrom <= 0 });
      return;
    }
    pulseRef.current?.removeAttribute("data-on");
    // A bar is in view when its centre is: logical i spans i − ½ … i + ½.
    const from = Math.max(0, Math.min(last, Math.ceil(lr.from - 0.5)));
    const to = Math.max(0, Math.min(last, Math.floor(lr.to + 0.5)));
    const changed = Math.abs(from - expFrom) > 1 || Math.abs(to - expTo) > 1;
    movedRef.current = changed;
    cbRef.current.onRange?.({ from, to, changed, logicalFrom: lr.from, atEnd: isAtEnd(lr, last), atStart: from <= 0 });
  }, [exploring, rangeNow]);

  const move = React.useCallback((name, options) => {
    movesRef.current.get(name)?.cancel();
    const { done } = options;
    const running = play({ ...options, done: () => { movesRef.current.delete(name); done?.(); } });
    movesRef.current.set(name, running);
  }, []);
  const settle = React.useCallback(() => {
    [...movesRef.current.values()].forEach((running) => running.finish());
    movesRef.current.clear();
    pulseRef.current?.removeAttribute("data-on");
  }, []);

  // `glide`: the range on screen, to go on from.
  const applyInitialView = React.useCallback((glide = null) => {
    const target = () => {
      const view = initialViewRef.current;
      const main = specRef.current?.series.find((x) => x.key === specRef.current.main);
      const last = (main?.data.length || 1) - 1;
      const from = view?.from || 0, count = last - from + 1, room = cbRef.current.explore?.room || 0;
      return { from, to: view && view.to < last ? view.to : last + Math.max(count * room / (1 - room), gapAfter(count, chartRef.current.timeScale().width())) };
    };
    const apply = () => {
      const chart = chartRef.current;
      if (!chart) return;
      const ts = chart.timeScale();
      const view = initialViewRef.current;
      if (exploring) {
        homeRef.current = toLastRef.current = false;
        chart.priceScale("right").applyOptions({ autoScale: true });
        setRange(target());
        return;
      }
      try {
        if (view) ts.setVisibleRange(view); else ts.fitContent();
      } catch {
        ts.fitContent();
      }
    };
    if (glide) {
      openingRef.current = ++openedRef.current;
      homeRef.current = toLastRef.current = false;
      chartRef.current.priceScale("right").applyOptions({ autoScale: true });
      move("zoom", { ms: ZOOM_MS, ease: easeOut(4),
        draw: (k) => {
          const to = target();
          if (chartRef.current) setRange({ from: glide.from + (to.from - glide.from) * k, to: glide.to + (to.to - glide.to) * k });
        },
        done: () => {
          if (!chartRef.current) return;
          apply();
          openingRef.current = 0;
          reportRange();
        } });
      return;
    }
    apply();
    // On a fresh canvas the width arrives a frame later (autoSize observes the
    // box), and a range set against a zero-width scale lands on the wrong bars.
    if (typeof requestAnimationFrame !== "undefined") {
      const opening = ++openedRef.current;
      openingRef.current = opening;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        // The reader has moved it already, or another view is being opened.
        if (openingRef.current !== opening) return;
        apply();
        // The library takes a new range over with its next drawing.
        requestAnimationFrame(() => {
          if (openingRef.current !== opening) return;
          openingRef.current = 0;
          reportRange();
        });
      }));
    }
  }, [reportRange, exploring, move, setRange]);

  // What is on the canvas, and the view meant for it. These change together with the series,
  // which are rebuilt in an effect below: a frame drawn between a render and that effect would
  // otherwise open the new view, counted in bars, on the old candles.
  React.useEffect(() => {
    specRef.current = spec;
    initialViewRef.current = initialView;
  });

  // One chart for the component's life.
  React.useEffect(() => {
    const el = boxRef.current;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, fontFamily: getComputedStyle(el).fontFamily, fontSize: AXIS_TEXT,
        attributionLogo: true,
        panes: { separatorColor: "rgba(127,127,127,0.18)", enableResize: false } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderVisible: false, entireTextOnly: true, scaleMargins: { top: 0.08, bottom: 0.08 } },
      // «Макс» is ten years of sessions — it has to fit the width, not stop at
      // the library's half-pixel default spacing.
      timeScale: { borderVisible: false, rightOffset: exploring ? RIGHT_GAP : 3, lockVisibleTimeRangeOnResize: true, minBarSpacing: 0.05,
        fixLeftEdge: exploring },
      // The price charts zoom time themselves, within their interval's limits.
      handleScale: { mouseWheel: false, pinch: !exploring, axisPressedMouseMove: { time: !exploring, price: true },
        axisDoubleClickReset: { time: !exploring, price: true } },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      // The crosshair of a long press leaves with the finger: kept until the next
      // tap, it would take the next swipe for itself.
      trackingMode: { exitMode: exploring ? TrackingModeExitMode.OnTouchEnd : TrackingModeExitMode.OnNextTap },
    });
    chartRef.current = chart;

    // ── The price charts' own gestures ──────────────────────────────────────
    const lastBar = () => {
      const s = specRef.current;
      return (s?.series.find((x) => x.key === s.main)?.data.length || 0) - 1;
    };
    // The page can be zoomed (viewport.jsx): the canvas's pixels are not the pointer's.
    const pointIn = (clientX, clientY) => {
      const rect = el.getBoundingClientRect();
      const scale = el.clientWidth / (rect.width || 1);
      return { x: (clientX - rect.left) * scale, y: (clientY - rect.top) * scale };
    };
    const layer = exploring ? drawingLayer(el, { pointIn }) : null;
    drawingRef.current = layer;
    const logicalAt = (range, x) => range.from - 0.5
      + (Math.max(0, Math.min(1, x / (chart.timeScale().width() || 1)))) * (range.to - range.from + 1);
    const plotHeight = () => chart.panes().reduce((sum, pane) => sum + pane.getHeight() + 1, 0);
    const inPlot = ({ x, y }) => x <= chart.timeScale().width() && y <= plotHeight();
    const setZoom = (range, anchor, factor) => {
      const last = lastBar();
      if (last < 0 || !range) return;
      const live = cbRef.current.explore;
      const next = zoomRange(range, { last, anchor, factor, floor: live?.floor, plot: chart.timeScale().width() });
      if (next.limited) live?.onLimit?.();
      const now = rangeNow();
      if (Math.abs(next.from - now.from) + Math.abs(next.to - now.to) < 1e-6) return;
      openingRef.current = 0;
      homeRef.current = toLastRef.current = false;
      setRange({ from: next.from, to: next.to });
      live?.onZoom?.();
    };
    const setPan = (count) => {
      const range = rangeNow();
      if (!range) return;
      openingRef.current = 0;
      homeRef.current = toLastRef.current = false;
      setRange(panRange(range, count, lastBar(), chart.timeScale().width()));
    };
    // The library's own animated scroll ends wherever a rebuild catches it, so the
    // way back is walked here, measured from the last candle: older ones arriving
    // on the way change every index but not the distance left.
    let walk = 0;
    const toLast = () => {
      const range = rangeNow();
      if (!range) return;
      cancelAnimationFrame(walk);
      homeRef.current = false;
      toLastRef.current = true;
      const width = range.to - range.from, gap = gapWithin(width + 1, chart.timeScale().width()), away = lastBar() + gap - range.to;
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      let began = null;
      const step = (now) => {
        if (!toLastRef.current) return;
        began ??= now;
        const left = still ? 0 : Math.max(0, 1 - (now - began) / TO_LAST_MS) ** 3;
        const to = lastBar() + gap - away * left;
        setRange({ from: to - width, to });
        if (left > 0) walk = requestAnimationFrame(step); else toLastRef.current = false;
      };
      walk = requestAnimationFrame(step);
    };
    actRef.current = {
      pan: setPan,
      zoom: (factor) => {
        const range = rangeNow();
        if (range) setZoom(range, (range.from + range.to) / 2, factor);
      },
      width: () => {
        const range = rangeNow();
        return range ? range.to - range.from + 1 : 0;
      },
      home: () => {
        const range = rangeNow();
        if (!range) return;
        openingRef.current = 0;
        toLastRef.current = false;
        setRange({ from: 0, to: range.to - range.from });
        homeRef.current = true;
      },
      toLast,
      wheel: (event) => onWheel(event),
      inPlot: (event) => inPlot(pointIn(event.clientX, event.clientY)),
    };

    const onWheel = (event) => {
      if (exploring) {
        const live = cbRef.current.explore;
        const aside = event.shiftKey ? event.deltaX || event.deltaY
          : Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : 0;
        const range = rangeNow();
        if (!range || (!aside && !event.deltaY)) return;
        if (!event.ctrlKey && !aside && live?.wheel !== "plain" && !wheelRef.current.held) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.ctrlKey && aside) {
          const pixels = aside * (event.deltaMode === 1 ? 16 : 1);
          setPan(pixels * (range.to - range.from + 1) / (chart.timeScale().width() || 1));
        } else if (event.deltaY) {
          if (!event.ctrlKey && live?.wheel === "hover") live.onWheelZoom?.();
          setZoom(range, logicalAt(range, pointIn(event.clientX, event.clientY).x), wheelFactor(event));
        }
        return;
      }
      if (!event.ctrlKey || event.deltaY === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const ts = chart.timeScale();
      const lr = ts.getVisibleLogicalRange();
      if (!lr) return;
      const rect = el.getBoundingClientRect();
      const anchor = ts.coordinateToLogical(event.clientX - rect.left) ?? (lr.from + lr.to) / 2;
      const f = event.deltaY < 0 ? 0.8 : 1.25;
      const from = anchor - (anchor - lr.from) * f;
      const to = anchor + (lr.to - anchor) * f;
      if (to - from < MIN_VISIBLE_BARS && f < 1) return;
      ts.setVisibleLogicalRange({ from, to });
    };
    el.addEventListener("wheel", onWheel, { passive: false });

    // While the chart is dragged nothing is pointed at: the crosshair and its
    // figures leave, and return where the button is let go.
    let drag = null, lastParam = null;
    const endDrag = () => {
      const moved = drag?.moved;
      drag = null;
      if (!moved) return;
      chart.applyOptions({ crosshair: { mode: cbRef.current.crosshair ? CrosshairMode.Normal : CrosshairMode.Hidden } });
      if (lastParam) onMove(lastParam);
    };
    const onMove = (param) => {
      if (placingRef.current) return;
      lastParam = param;
      if (drag?.moved) return;
      const s = specRef.current;
      if (!param.point || param.logical == null || param.point.x < 0) { cbRef.current.onHover?.(null); return; }
      const values = {};
      (liveRef.current.series || new Map()).forEach((api, key) => {
        const d = param.seriesData.get(api);
        if (d) values[key] = d.value ?? d.close;
      });
      const main = s?.series.find((x) => x.key === s.main);
      const index = nearestInt(param.logical);
      if (!main || index < 0 || index >= main.data.length) { cbRef.current.onHover?.(null); return; }
      cbRef.current.onHover?.({ index, time: main.data[index].time, point: param.point, pane: param.paneIndex ?? 0,
        width: el.clientWidth, height: el.clientHeight, values });
    };
    // Clicks are read off the element, not chart.subscribeClick: the library
    // drops a second click that lands within 500 ms of the first unless it is
    // on the same spot (it waits for a double-click), and a trend line's
    // second point is exactly that click.
    let down = null, axisDrag = null, pinch = null, lastTap = null, lastTouchAt = 0;
    const spread = (touches) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);
    // Two fingers are a pinch and nothing else until both are up. These listen
    // before the library's own, which would take the first finger for a drag or
    // a long press.
    const onTouchStart = (e) => {
      if (e.touches.length === 1) pinch = null;
      if (e.touches.length < 2) return;
      e.stopPropagation();
      const range = rangeNow();
      down = null; lastTap = null;
      if (!pinch) {
        // Ends the wait for a long press the first finger began.
        e.target.dispatchEvent(new Event("touchcancel"));
        chart.clearCrosshairPosition();
      }
      const middle = pointIn((e.touches[0].clientX + e.touches[1].clientX) / 2, 0).x;
      pinch = { range, size: spread(e.touches), anchor: range && logicalAt(range, middle) };
    };
    const onTouchMove = (e) => {
      if (!pinch) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.touches.length === 2 && pinch.range) setZoom(pinch.range, pinch.anchor, pinch.size / Math.max(1, spread(e.touches)));
    };
    const onTouchEnd = (e) => { if (!e.touches.length) pinch = null; };
    const onDragMove = (e) => {
      if (axisDrag) {
        setZoom(axisDrag.range, axisDrag.range.to, Math.exp((axisDrag.x - e.clientX) * 3 / (el.clientWidth || 1)));
        return;
      }
      if (!drag || drag.moved || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) <= 3) return;
      drag.moved = true;
      chart.applyOptions({ crosshair: { mode: CrosshairMode.Hidden } });
      cbRef.current.onHover?.(null);
    };
    const onDragEnd = () => { axisDrag = null; endDrag(); };
    const onDoubleClick = (e) => {
      // A phone sends one of its own after the second tap.
      if (!cbRef.current.pan || Date.now() - lastTouchAt < 800 || !inPlot(pointIn(e.clientX, e.clientY))) return;
      cbRef.current.explore?.onDefault?.();
    };
    const onExploreDown = (e) => {
      homeRef.current = toLastRef.current = false;
      if (e.pointerType === "touch") lastTouchAt = Date.now();
      if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
      const at = pointIn(e.clientX, e.clientY);
      if (at.y > plotHeight() && at.x <= chart.timeScale().width()) {
        const range = rangeNow();
        axisDrag = range && { range, x: e.clientX };
      } else if (e.pointerType === "mouse" && cbRef.current.pan && inPlot(at)) {
        drag = { x: e.clientX, y: e.clientY, moved: false };
      }
    };
    const onExploreUp = (e) => {
      if (e.pointerType !== "touch" || !e.isPrimary || !down || !cbRef.current.pan) return;
      lastTouchAt = Date.now();
      const tap = { at: e.timeStamp, x: e.clientX, y: e.clientY };
      const still = Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 10 && e.timeStamp - down.at < 300;
      const second = still && lastTap && tap.at - lastTap.at < 350 && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 30;
      lastTap = still && !second ? tap : null;
      if (second && inPlot(pointIn(e.clientX, e.clientY))) cbRef.current.explore?.onDefault?.();
    };
    if (exploring) {
      el.addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
      el.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
      el.addEventListener("touchend", onTouchEnd);
      el.addEventListener("touchcancel", onTouchEnd);
      el.addEventListener("dblclick", onDoubleClick);
      el.addEventListener("pointerdown", onExploreDown);
      window.addEventListener("pointermove", onDragMove);
      window.addEventListener("pointerup", onDragEnd);
      window.addEventListener("pointercancel", onDragEnd);
    }
    const onPointerDown = (e) => {
      if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
      down = { x: e.clientX, y: e.clientY, at: e.timeStamp };
    };
    const onPointerUp = (e) => {
      if (!down || !e.isPrimary) return;
      if (exploring) onExploreUp(e);
      const moved = Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y);
      down = null;
      if (moved > 4) return;
      if (e.pointerType === "mouse" && cbRef.current.explore?.wheel === "hover" && cbRef.current.pan
        && inPlot(pointIn(e.clientX, e.clientY))) holdWheel(true);
      const s = specRef.current;
      const main = s?.series.find((x) => x.key === s.main);
      if (!main) return;
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left, y = e.clientY - rect.top;
      const logical = chart.timeScale().coordinateToLogical(x);
      if (logical == null) return;
      let top = 0, pane = -1;
      chart.panes().forEach((p, i) => {
        const h = p.getHeight();
        if (pane < 0 && y >= top && y < top + h) pane = i;
        top += h + 1;
      });
      const index = nearestInt(logical);
      if (pane < 0 || index < 0 || index >= main.data.length) return;
      cbRef.current.onClick?.({ index, time: main.data[index].time, point: { x, y }, pane });
    };
    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("pointerup", onPointerUp);
    chart.subscribeCrosshairMove(onMove);
    const onRangeDrawn = () => {
      if (resized() || rebuildingRef.current || (held && held === pendingRef.current)) return;
      pendingRef.current = null;
      shownRef.current = { range: chart.timeScale().getVisibleLogicalRange(), width: chart.timeScale().width() };
      reportRange();
    };
    let held = null;                                           // the range put back, until it is drawn
    const onResize = (width) => {
      const { range, width: before } = shownRef.current;
      if (!width) return;                                      // hidden: the candles wait for it to be back
      shownRef.current = { range, width };
      if (exploring && range && before && !openingRef.current) setRange(held = refit(range, lastBar(), before, width));
      reportRange();
    };
    chart.timeScale().subscribeSizeChange(onResize);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRangeDrawn);

    // A press or a scroll does not wait for a movement to end.
    const wrapper = el.parentElement, moves = movesRef.current;
    if (exploring) {
      wrapper.addEventListener("pointerdown", settle, true);
      wrapper.addEventListener("wheel", settle, { capture: true, passive: true });
      wrapper.addEventListener("keydown", settle, true);
    }

    const mo = new MutationObserver(() => setThemeTick((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    mo.observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      cancelAnimationFrame(walk);
      moves.forEach((running) => running.cancel());
      moves.clear();
      wrapper.removeEventListener("pointerdown", settle, true);
      wrapper.removeEventListener("wheel", settle, { capture: true });
      wrapper.removeEventListener("keydown", settle, true);
      mo.disconnect();
      layer?.dispose();
      drawingRef.current = null;
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart, { capture: true });
      el.removeEventListener("touchmove", onTouchMove, { capture: true });
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("dblclick", onDoubleClick);
      el.removeEventListener("pointerdown", onExploreDown);
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onDragEnd);
      window.removeEventListener("pointercancel", onDragEnd);
      chart.unsubscribeCrosshairMove(onMove);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("pointerup", onPointerUp);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRangeDrawn);
      chart.remove();
      chartRef.current = null;
      liveRef.current = { series: new Map(), detach: [] };
    };
  }, [reportRange, exploring, holdWheel, settle, setRange, rangeNow, resized]);

  // Who has the plain wheel, on a chart that shares it with the page.
  const hovering = explore?.wheel === "hover";
  React.useEffect(() => {
    if (!hovering) return undefined;
    const wrapper = boxRef.current.parentElement;
    let seen = null, paged = null;
    const placeOf = (event) => ({ x: event.clientX, y: event.clientY, time: event.timeStamp });
    const onPointerMove = (event) => {
      const at = placeOf(event), before = seen;
      seen = at;
      paged = restingPlace(paged, at);
      const { held, refused } = wheelRef.current;
      if (held || !wrapper.contains(event.target)) return;
      if (takesWheel({ type: event.pointerType, pan: cbRef.current.pan, inPlot: actRef.current.inPlot(event), refused, at, seen: before, paged })) holdWheel(true);
    };
    // The chart stops the wheel events it takes, so what gets here is the page's.
    const onPageWheel = (event) => { paged = placeOf(event); };
    // Once the chart has had the wheel, the page's scroll before that is over: it
    // must not keep the mouse from taking the wheel when it comes back.
    const giveBack = (refused) => {
      if (wheelRef.current.held) paged = null;
      holdWheel(false, refused);
    };
    const release = () => giveBack(false);
    const onEscape = (event) => { if (event.key === "Escape" && wheelRef.current.held) giveBack(true); };
    // The badges of the overlay lie over the canvas, not in it.
    const onBadgeWheel = (event) => {
      if (wheelRef.current.held && !boxRef.current.contains(event.target) && event.target.closest("button")) actRef.current.wheel(event);
    };
    wrapper.addEventListener("pointerleave", release);
    wrapper.addEventListener("wheel", onBadgeWheel, { passive: false });
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("wheel", onPageWheel, { passive: true });
    window.addEventListener("keydown", onEscape);
    window.addEventListener("blur", release);
    return () => {
      wrapper.removeEventListener("pointerleave", release);
      wrapper.removeEventListener("wheel", onBadgeWheel);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("wheel", onPageWheel);
      window.removeEventListener("keydown", onEscape);
      window.removeEventListener("blur", release);
    };
  }, [hovering, holdWheel]);
  // Drawing a line uses the clicks for itself.
  React.useEffect(() => { if (!pan) holdWheel(false); }, [pan, holdWheel]);

  React.useEffect(() => {
    const ts = chartRef.current?.timeScale();
    if (!hasOverlay || !ts) return undefined;
    ts.subscribeVisibleLogicalRangeChange(measure);
    ts.subscribeSizeChange(measure);
    measure();
    return () => {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
      if (!chartRef.current) return;
      ts.unsubscribeVisibleLogicalRangeChange(measure);
      ts.unsubscribeSizeChange(measure);
    };
  }, [hasOverlay, measure]);

  // A rebuilt chart can keep its range and still move its panes.
  React.useEffect(() => { if (hasOverlay) measure(); }, [hasOverlay, measure, spec, height, viewKey]);

  // Look and feel: theme, grid, crosshair, the axis language.
  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const th = readChartTheme();
    const labels = spec?.labels || null;
    const dateOf = (time) => {
      if (labels?.has(time)) return new Date(`${String(labels.get(time)).slice(0, 10)}T00:00:00Z`);
      return new Date(time * 1000);
    };
    chart.applyOptions({
      layout: { textColor: th.muted },
      grid: { vertLines: { visible: false }, horzLines: { visible: grid, color: th.border, style: 2 } },
      crosshair: {
        mode: crosshair ? CrosshairMode.Normal : CrosshairMode.Hidden,
        vertLine: { color: th.muted, labelBackgroundColor: th.text },
        horzLine: { color: th.muted, labelBackgroundColor: th.text },
      },
      localization: {
        locale: lang === "en" ? "en-US" : "ru-RU",
        timeFormatter: (time) => {
          const named = axis?.title(time);
          if (named) return named;
          const d = dateOf(time);
          const withHour = !labels && (d.getUTCHours() || d.getUTCMinutes());
          return chartDay(d, lang, { hours: Boolean(withHour) });
        },
      },
      timeScale: {
        timeVisible: Boolean(spec?.hourly),
        tickMarkFormatter: (time, type) => {
          const named = axis?.tick(time);
          if (named != null) return named;
          const d = dateOf(time);
          return chartTick(d, lang, labels ? "day" : TICK_KINDS.get(type) || "time");
        },
        ...spec?.timeScale,
      },
      handleScroll: { pressedMouseMove: pan, horzTouchDrag: pan },
    });
  }, [grid, crosshair, pan, lang, axis, spec?.hourly, spec?.labels, spec?.timeScale, themeTick]);

  // The series themselves.
  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !spec) return undefined;
    const ts = chart.timeScale();
    // A view being opened is opened again, on the way or not: what it is counted in may have changed.
    const sameView = viewKeyRef.current === viewKey && !openingRef.current;
    const drawn = Boolean(reveal) && revealedRef.current !== reveal.key;
    // Where the last view stands among these candles.
    let glide = !sameView && exploring && reveal && !drawn && !isStill() ? lastRangeRef.current : null;
    movesRef.current.get("zoom")?.cancel();
    movesRef.current.delete("zoom");
    let keep = sameView ? lastRangeRef.current : null;
    if (keep && preserveTimeOnPrepend && lastFirstTimeRef.current != null) {
      const offset = spec.series.find(item => item.key === spec.main)?.data.findIndex(point => point.time === lastFirstTimeRef.current) ?? -1;
      if (offset > 0) keep = {from: keep.from + offset, to: keep.to + offset};
    }
    const mainData = spec.series.find((item) => item.key === spec.main)?.data || [];
    const lastTime = mainData.at(-1)?.time;
    const place = placeRef.current;
    if (keep && exploring && place) {
      const width = keep.to - keep.from;
      const found = mainData.findIndex((point) => point.time >= place.time);
      if (homeRef.current) keep = { from: 0, to: width };
      else if (place.atEnd && lastTime > lastTimeRef.current) {
        const to = keep.to - place.last + mainData.length - 1;
        keep = { from: to - width, to };
      } else if (found >= 0) keep = { from: keep.from + found - place.index, to: keep.to + found - place.index };
    }
    if (glide) {
      const found = place ? mainData.findIndex((point) => point.time >= place.time) : -1;
      glide = found < 0 ? null : { from: glide.from + found - place.index, to: glide.to + found - place.index };
    }
    if (keep && followNewBars && !movedRef.current && lastTime > lastTimeRef.current) keep = null;
    rebuildingRef.current = true;
    const th = readChartTheme();

    // `themed`: what is drawn in a colour of the theme is told of another one, without a rebuild.
    const live = { series: new Map(), detach: [], titles: [], themed: [] };
    spec.series.forEach((item) => {
      if (!item.data?.length) return;
      const options = item.top ? { ...item.options, autoscaleInfoProvider: (own) => {
        const top = item.top(ts.getVisibleLogicalRange());
        return top > 0 ? { priceRange: { minValue: 0, maxValue: top } } : own();
      } } : item.options || {};
      const api = item.kind === "column" ? chart.addCustomSeries(new CutColumns((spec.panes?.[item.pane - 1]?.margins || PANE_MARGINS).top), options, item.pane || 0)
        : chart.addSeries(KINDS[item.kind], options, item.pane || 0);
      api.setData(item.data);
      live.series.set(item.key, api);
      if (item.markers?.length) {
        const m = createSeriesMarkers(api, item.spreadLabels ? item.markers.map(({ text: _text, ...marker }) => marker) : item.markers);
        live.detach.push(() => m.detach());
        if (item.spreadLabels) {
          const p = new MarkerLabelsPrimitive(item.markers, item.data, item.spreadLabels === true ? {} : { surface: th.panel, ...item.spreadLabels });
          api.attachPrimitive(p);
          if (item.spreadLabels !== true && !item.spreadLabels.surface) live.themed.push((now) => p.setSurface(now.panel));
          live.detach.push(() => api.detachPrimitive(p));
        }
      }
      if (item.boxes?.length) {
        const p = new BoxesPrimitive(item.boxes);
        api.attachPrimitive(p);
        live.detach.push(() => api.detachPrimitive(p));
      }
      if (item.segments?.length) {
        const p = new SegmentsPrimitive(item.segments);
        api.attachPrimitive(p);
        live.detach.push(() => api.detachPrimitive(p));
      }
      if (item.glyphs?.columns?.length) {
        const p = new PointFigurePrimitive(item.glyphs.columns, item.glyphs.box);
        api.attachPrimitive(p);
        live.detach.push(() => api.detachPrimitive(p));
      }
      if (item.key === spec.main && reveal && LINES.has(item.kind) && item.data.at(-1).value != null) {
        const p = new LastPointPrimitive(item.data.at(-1), item.options?.lineColor || item.options?.color || th.accent);
        api.attachPrimitive(p);
        if (!item.options?.lineColor && !item.options?.color) live.themed.push((now) => { p.color = now.accent; });
        live.detach.push(() => api.detachPrimitive(p));
      }
      (item.lines || []).forEach((line) => {
        const pl = api.createPriceLine({ lineWidth: 1, lineStyle: 2, axisLabelVisible: false, color: th.muted, ...line });
        if (!line.color) live.themed.push((now) => pl.applyOptions({ color: now.muted }));
        live.detach.push(() => api.removePriceLine(pl));
      });
      if (item.key === spec.main && drawingRef.current) live.detach.push(drawingRef.current.attach(api, item.data.map((bar) => bar.time)));
      if (item.scale) chart.priceScale(item.options?.priceScaleId || "right", item.pane || 0).applyOptions(item.scale);
    });
    // A pane has no heading of its own; its name sits in its top-left corner.
    chart.panes().forEach((pane, i) => {
      const title = i > 0 ? (paneTitlesRef.current?.[i - 1] || spec.panes?.[i - 1]?.title) : null;
      if (!title) return;
      const color = spec.panes[i - 1].color || th.muted;
      const wm = createTextWatermark(pane, { horzAlign: "left", vertAlign: "top",
        lines: [{ text: title, color, fontSize: AXIS_TEXT }] });
      const entry = live.titles[i - 1] = { wm, text: title, color };
      if (!spec.panes[i - 1].color) live.themed.push((now) => { entry.color = now.muted; wm.applyOptions({ lines: [{ text: entry.text, color: entry.color, fontSize: AXIS_TEXT }] }); });
      live.detach.push(() => wm.detach());
    });
    liveRef.current = live;
    // A new pane is made with the options last given to a right scale, so each is told its own, the price last.
    const paneScales = chart.panes().slice(1).map((_, i) => chart.priceScale("right", i + 1));
    paneScales.forEach((scale, i) => scale.applyOptions({ mode: PriceScaleMode.Normal, scaleMargins: spec.panes?.[i]?.margins || PANE_MARGINS }));
    if (paneScales.length) chart.priceScale("right").applyOptions({ scaleMargins: spec.series.find((item) => item.key === spec.main)?.scale?.scaleMargins || { top: 0.08, bottom: 0.08 } });
    chart.priceScale("right").applyOptions({ mode: log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal });
    boxRef.current.dataset.scales = chart.panes().map((_, i) => (chart.priceScale("right", i).options().mode === PriceScaleMode.Logarithmic ? "log" : "normal")).join(",");

    // Sub-panes get their pixel height; the price pane takes what is left.
    const wrapper = boxRef.current?.parentElement;
    const total = height || boxRef.current?.clientHeight || 400;
    const known = paneKeysRef.current;
    const opens = (pane) => Boolean(known && pane.key && !known.includes(pane.key));
    const grown = height && heightRef.current ? Math.max(0, height - heightRef.current) : 0;
    const share = (k) => {
      const heights = (spec.panes || []).map((pane) => (pane.height || 0) * (opens(pane) ? k : 1));
      const now = total - grown * (1 - k);
      chart.panes().forEach((pane, i) => {
        const h = i === 0 ? Math.max(120, now - heights.reduce((sum, one) => sum + one, 0)) : heights[i - 1];
        if (h != null) pane.setStretchFactor(Math.max(1, h));
      });
      if (height && wrapper) wrapper.style.height = `${now}px`;
    };
    movesRef.current.get("pane")?.cancel();
    movesRef.current.delete("pane");
    if (reveal && !drawn && (spec.panes || []).some(opens)) move("pane", { ms: PANE_MS, draw: share, done: measure });
    else share(1);
    paneKeysRef.current = (spec.panes || []).map((pane) => pane.key);
    heightRef.current = height;

    rebuildingRef.current = false;
    if (keep) {
      setRange(keep);
    } else {
      viewKeyRef.current = viewKey;
      applyInitialView(glide);
    }
    reportRange();
    if (drawn && live.series.has(spec.main)) {
      revealedRef.current = reveal.key;
      const main = spec.series.find((item) => item.key === spec.main);
      const lead = leadRef.current;
      lead.style.background = main.options?.lineColor || main.options?.color || th.accent;
      move("draw", { ms: reveal.ms, lead: SETTLE,
        draw: (k) => {
          const x = k * ts.width(), end = ts.timeToCoordinate(main.data.at(-1).time) ?? x;
          const { series } = liveRef.current;
          const data = specRef.current?.series.find((item) => item.key === specRef.current.main)?.data || [];
          const bar = data[Math.max(0, Math.min(data.length - 1, nearestInt(ts.coordinateToLogical(x) ?? 0)))];
          const y = series.get(specRef.current?.main)?.priceToCoordinate(bar?.value ?? bar?.close);
          wrapper.style.setProperty("--reveal", `${x}px`);
          wrapper.dataset.revealing = "";
          lead.style.transform = y == null || k === 0 ? "translate(-99px, -99px)" : `translate(${Math.min(x, end)}px, ${y}px)`;
        },
        done: () => {
          delete wrapper.dataset.revealing;
          wrapper.style.removeProperty("--reveal");
          pulseLast();
        } });
    }
    // The caller can observe a real, populated chart after all series are installed.
    const stopObservation = live.series.has(spec.main) ? cbRef.current.onReady?.(boxRef.current) : undefined;

    return () => {
      stopObservation?.();
      if (chartRef.current !== chart) return;
      // Read BEFORE the series go: an empty chart has no visible range, and the
      // next pass would fall back to the opening view — zoom lost on every
      // indicator toggle or window resize.
      lastRangeRef.current = rangeNow();
      lastFirstTimeRef.current = spec.series.find(item => item.key === spec.main)?.data[0]?.time;
      lastTimeRef.current = lastTime;
      const range = lastRangeRef.current;
      const index = range ? Math.max(0, Math.min(mainData.length - 1, nearestInt(range.from))) : 0;
      placeRef.current = range && mainData.length
        ? { index, time: mainData[index].time, last: mainData.length - 1, atEnd: isAtEnd(range, mainData.length - 1) } : null;
      rebuildingRef.current = true;
      live.detach.forEach((fn) => { try { fn(); } catch { /* already gone with its series */ } });
      live.series.forEach((api) => chart.removeSeries(api));
    };
  }, [spec, viewKey, height, log, reveal?.key, preserveTimeOnPrepend, followNewBars, exploring, applyInitialView, reportRange, rangeNow]); // eslint-disable-line react-hooks/exhaustive-deps

  // The series stand as they are when the theme changes, and the view with them.
  React.useEffect(() => {
    if (!themeTick) return;
    const th = readChartTheme();
    liveRef.current.themed?.forEach((repaint) => repaint(th));
  }, [themeTick]);

  // The other scale fades in, unless the chart is on its way somewhere already.
  const logRef = React.useRef(log);
  React.useEffect(() => {
    if (logRef.current === log) return;
    logRef.current = log;
    if (movesRef.current.size) return;
    const fade = appear(boxRef.current, { opacity: 0.25 }, FADE_MS);
    if (fade) movesRef.current.set("fade", { finish: () => fade.finish(), cancel: () => fade.cancel() });
    fade?.finished.then(() => movesRef.current.delete("fade")).catch(() => {});
  }, [log]);

  React.useEffect(() => { drawingRef.current?.update(drawing); }, [drawing, themeTick, exploring]);

  // A title that follows the view is rewritten on the watermark it already has.
  const paneTitlesKey = (paneTitles || []).join("\u0000");
  React.useEffect(() => {
    (liveRef.current.titles || []).forEach((entry, i) => {
      const text = paneTitlesRef.current?.[i];
      if (!entry || !text || text === entry.text) return;
      entry.wm.applyOptions({ lines: [{ text, color: entry.color, fontSize: AXIS_TEXT }] });
      entry.text = text;
    });
  }, [paneTitlesKey]);

  React.useEffect(() => {
    if (resetToken) applyInitialView();
  }, [resetToken, applyInitialView]);

  React.useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !focus) return;
    if (!exploring) {
      try { chart.timeScale().setVisibleRange({ from: focus.from, to: focus.to }); } catch { /* outside the data */ }
      return;
    }
    // Set like any other range: a rebuild or an opening on its way would take back one it does not know of.
    const data = specRef.current?.series.find((item) => item.key === specRef.current.main)?.data || [];
    const from = data.findIndex((bar) => bar.time >= focus.from), to = data.findLastIndex((bar) => bar.time <= focus.to);
    if (from < 0 || to < from) return;
    settle();
    openingRef.current = 0;
    homeRef.current = toLastRef.current = false;
    setRange({ from, to });
  }, [focus, exploring, settle, setRange]);

  React.useImperativeHandle(explore?.controls, () => ({
    // The button leaves with the walk it starts; the keyboard goes back to the chart.
    toLast: () => { boxRef.current?.parentElement.focus({ preventScroll: true }); actRef.current.toLast?.(); },
    zoom: (factor) => { settle(); actRef.current.zoom?.(factor); },
  }), [settle]);
  React.useImperativeHandle(cursor, () => ({
    show: (time) => {
      const chart = chartRef.current, { series } = liveRef.current, main = specRef.current?.main, api = series.get(main);
      if (!chart || !api) return;
      placingRef.current = true;
      try {
        const bar = time == null ? null : specRef.current.series.find((item) => item.key === main).data.find((one) => one.time === time);
        if (bar) chart.setCrosshairPosition(bar.value ?? bar.close, time, api); else chart.clearCrosshairPosition();
      } finally { placingRef.current = false; }
    },
  }), []);
  const onKeyDown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target !== event.currentTarget) return;
    const act = actRef.current;
    const step = event.shiftKey ? act.width() : 10;
    const run = { ArrowLeft: () => act.pan(-step), ArrowRight: () => act.pan(step), "+": () => act.zoom(0.8), "=": () => act.zoom(0.8),
      "-": () => act.zoom(1.25), _: () => act.zoom(1.25), Home: act.home, End: act.toLast }[event.key];
    if (!run) return;
    event.preventDefault();
    run();
  };

  return (
    <div className={`lw-canvas ${exploring ? "lw-explore" : ""} ${className}`} style={{ position: "relative", height, ...style }}
      {...(exploring ? { tabIndex: 0, role: "group", onKeyDown, "data-wheel": wheelZooms ? "zoom" : undefined } : null)} {...rest}>
      <div ref={boxRef} className="lw-canvas-surface" style={{ position: "absolute", inset: 0 }} />
      {overlay && layout && overlay(layout)}
      {reveal && <i className="lw-lead" ref={leadRef} aria-hidden="true" />}
      {reveal && <i className="lw-pulse" ref={pulseRef} aria-hidden="true" onAnimationEnd={(event) => event.currentTarget.removeAttribute("data-on")} />}
    </div>
  );
}
