import React from "react";
import { isDark, periodOf, release, rest, step, throwSpeed, toggle } from "../lib/duskMotion.js";
import { createDuskScene } from "./duskScene.js";
import "./duskSwitch.css";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** «Сумерки»: the theme switch that takes the sun behind the mountains. Drag the
 * glass ball, throw it or press; the theme changes as the sun goes under. It
 * draws only while the ball moves. */
export function DuskSwitch({ dark, label, states, periods, onChange }) {
  const frame = React.useRef(null), canvas = React.useRef(null);
  const motion = React.useRef(null);
  if (!motion.current) motion.current = { ...rest(dark), dark, clock: 0, last: 0, request: 0, drag: null, dragged: false };
  const [period, setPeriod] = React.useState(() => periodOf(motion.current.at));
  const report = React.useRef(onChange);
  React.useEffect(() => { report.current = onChange; });
  const scene = React.useRef(null);

  const paint = React.useCallback(() => {
    const ball = motion.current;
    const colours = scene.current.draw(ball.at, ball.v, ball.clock);
    for (const [name, value] of Object.entries(colours)) frame.current.style.setProperty(`--dusk-${name}`, value);
    setPeriod(periodOf(ball.at));
    const now = isDark(ball.at, ball.dark);
    if (now !== ball.dark) { ball.dark = now; report.current(now); }
  }, []);

  const run = React.useCallback(() => {
    const ball = motion.current;
    if (ball.request) return;
    ball.last = performance.now();
    const tick = now => {
      const dt = Math.max(0, Math.min(0.05, (now - ball.last) / 1000));
      ball.last = now;
      ball.clock += dt;
      if (!ball.drag) {
        if (reducedMotion()) Object.assign(ball, rest(ball.to === 1));
        else step(ball, dt);
      }
      const still = ball.drag || (ball.at === ball.to && ball.v === 0);
      ball.request = still ? 0 : requestAnimationFrame(tick);
      paint();
    };
    ball.request = requestAnimationFrame(tick);
  }, [paint]);

  React.useLayoutEffect(() => {
    const ball = motion.current;
    scene.current = createDuskScene(canvas.current);
    const fit = () => {
      const style = getComputedStyle(frame.current), box = frame.current.parentElement.clientWidth;
      ball.track = scene.current.resize(Math.min(360, box - 2 * parseFloat(style.paddingLeft)));
      paint();
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(frame.current.parentElement);
    return () => {
      watch.disconnect();
      if (!ball.request) return;
      cancelAnimationFrame(ball.request);
      ball.request = 0;
      // Closed while the ball was still rolling: it counts as arrived.
      if (!ball.drag && (ball.to === 1) !== ball.dark) report.current(ball.to === 1);
    };
  }, [paint]);

  // The theme was changed somewhere else: the ball follows.
  React.useEffect(() => {
    const ball = motion.current;
    if (ball.dark === dark || ball.drag) return;
    ball.dark = dark;
    Object.assign(ball, rest(dark));
    paint();
  }, [dark, paint]);

  const where = event => event.clientX - canvas.current.getBoundingClientRect().left;
  const onPointerDown = event => {
    const ball = motion.current, x = where(event), centre = ball.track.start + ball.at * ball.track.run;
    ball.dragged = false;
    if (event.button !== 0 || Math.abs(x - centre) > ball.track.radius * 1.05) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    ball.drag = { grip: x - centre, from: x, trail: [[event.timeStamp, ball.at]] };
    ball.v = 0;
  };
  const onPointerMove = event => {
    const ball = motion.current, drag = ball.drag;
    if (!drag) return;
    const x = where(event);
    // A shaky press is still a press.
    if (!ball.dragged && Math.abs(x - drag.from) < 4) return;
    ball.dragged = true;
    ball.at = Math.max(0, Math.min(1, (x - drag.grip - ball.track.start) / ball.track.run));
    drag.trail.push([event.timeStamp, ball.at]);
    run();
  };
  const letGo = event => {
    const ball = motion.current, drag = ball.drag;
    if (!drag) return;
    ball.drag = null;
    // A gesture the browser took over, such as scrolling, is not a throw.
    if (event.type === "pointercancel") release(ball, 0);
    else if (ball.dragged) release(ball, throwSpeed(drag.trail, event.timeStamp));
    run();
  };
  // Every other way to press a button arrives here: a tap, Enter, Space, a screen reader.
  const onClick = event => {
    const ball = motion.current;
    if (ball.dragged && event.detail) { ball.dragged = false; return; }
    toggle(ball);
    run();
  };
  const onKeyDown = event => {
    const to = { ArrowRight: 1, ArrowUp: 1, End: 1, ArrowLeft: 0, ArrowDown: 0, Home: 0 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    if (motion.current.to !== to) { toggle(motion.current); run(); }
  };

  return <div className="dusk">
    <button ref={frame} type="button" role="switch" className="dusk-switch" aria-label={label} aria-checked={dark}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={letGo} onPointerCancel={letGo} onClick={onClick} onKeyDown={onKeyDown}>
      <canvas ref={canvas} aria-hidden="true" />
    </button>
    <p className="dusk-state" aria-hidden="true"><strong>{states[dark ? 1 : 0]}</strong><span>{periods[period]}</span></p>
  </div>;
}
