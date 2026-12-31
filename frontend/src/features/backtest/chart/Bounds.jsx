import React from "react";
import { LEAST_DAYS, daysWithin, isoOf, startOf } from "../../../lib/backtest/bars.js";
import { useBacktest } from "../Context.jsx";
import { dateText } from "../model/format.js";

// A result that takes longer than this waits for the line to be let go.
const LIVE_MS = 100;

/** The two lines the test runs between: each is moved by its handle or by the arrows, whole candles at a time. */
export function Bounds({ layout }) {
  const { set, history, act, copy, lang, took } = useBacktest();
  const [held, setHeld] = React.useState(null);              // { side, from, to } in bars, while a line is on its way
  const root = React.useRef(null), frame = React.useRef(0), moved = React.useRef(null);
  React.useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const { all } = set, now = held || { from: set.offset, to: set.offset + set.bars.length - 1 };
  if (now.to < now.from) return null;

  const placeOf = (side) => {
    const at = now[side], beside = side === "from" ? at - 1 : at + 1, x = layout.x(all[at].time), other = all[beside] ? layout.x(all[beside].time) : null;
    return x == null ? null : other == null ? x : (x + other) / 2;
  };
  const daysOf = ({ from, to }) => ({ from: isoOf(startOf(all[from])), to: isoOf(all[to].time) });
  const commit = (next) => act({ type: "range", range: daysOf(next) });
  /** The nearest place the line can stand at, or null: the test keeps its fewest days. */
  const movedTo = (side, index) => {
    const at = Math.max(0, Math.min(all.length - 1, index)), next = { ...now, [side]: at };
    return next[side] === now[side] || next.from > next.to || daysWithin(history, set, daysOf(next)) < LEAST_DAYS ? null : next;
  };
  const drag = (side) => (event) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const box = root.current.getBoundingClientRect(), x = (event.clientX - box.left) * (root.current.offsetWidth / (box.width || 1));
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const logical = layout.index(x), next = logical == null ? null : movedTo(side, side === "from" ? Math.ceil(logical) : Math.floor(logical));
      if (!next) return;
      moved.current = next;
      setHeld({ side, ...next });
      if (took.current <= LIVE_MS) commit(next);
    });
  };
  const drop = () => { if (moved.current && took.current > LIVE_MS) commit(moved.current); moved.current = null; setHeld(null); };
  const onKeyDown = (side) => (event) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    event.stopPropagation();
    const next = movedTo(side, now[side] + by);
    if (next) commit(next);
  };
  return (
    <div className="bt-bounds" ref={root} style={{ width: `${layout.width}px`, height: `${layout.height}px` }}>
      {["from", "to"].map((side) => {
        const x = placeOf(side);
        if (x == null || x < -1 || x > layout.width + 1) return null;
        const day = dateText(all[now[side]].time, lang);
        return (
          <div key={side} className={`bt-bound is-${side} ${held?.side === side ? "is-held" : ""}`} style={{ left: `${x}px` }}>
            <button type="button" role="slider" aria-label={copy.screen.dates[side]} aria-valuemin={0} aria-valuemax={all.length - 1} aria-valuenow={now[side]} aria-valuetext={day} title={`${copy.screen.dates[side]}: ${day}`} data-testid={`bt-bound-${side}`}
              onPointerDown={(event) => { event.preventDefault(); event.currentTarget.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId); }}
              onPointerMove={drag(side)} onPointerUp={drop} onPointerCancel={drop} onKeyDown={onKeyDown(side)}><i aria-hidden="true" /></button>
          </div>
        );
      })}
    </div>
  );
}
