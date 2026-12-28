import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { sessionTape } from "../../lib/sessionTape.js";
import { formatChangePercent } from "../../shared/format.jsx";

// The site's logo (public/favicon.svg) candle by candle: centre, wick from and to, body top and height.
const CANDLES = [
  [16, 51, 86, 58, 17, "#27E99A"], [33, 37, 73, 45, 19, "#27E99A"], [50, 43, 76, 51, 17, "#FF535C"],
  [67, 30, 67, 39, 20, "#27E99A"], [84, 14, 58, 23, 27, "#27E99A"],
];

const CREATED_MS = 1700; // how long the account itself is the news
const SHORTEST_MS = 2700;
const STILL_MS = 1600; // the same for reduced motion, with nothing to play out
const LONGEST_MS = 5000; // the page has its own loading state; do not wait for it here
const FADE_MS = 350;

/**
 * The end of registration: the logo draws itself over the page that is loading
 * underneath, and lifts once quotes are there. It reports only what happened —
 * the account and interests are saved by now, and the moves are the board's.
 */
export function WelcomeSplash({ copy, language, name, interestsSaved, market, onClose }) {
  const dialog = useRef(null);
  const [stage, setStage] = useState("created");
  const { marketRows, marketTradeStats, marketLoading, marketError } = market;
  const tape = useMemo(() => sessionTape({ marketRows, marketTradeStats }), [marketRows, marketTradeStats]);
  const ready = marketRows.length > 0 && !marketLoading;
  const leaving = stage === "leaving";

  useLayoutEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // A reader may already have pressed "skip": the clock does not bring the splash back.
    const moveOn = (next) => setStage((now) => (now === "leaving" ? now : next));
    const timers = [
      setTimeout(() => moveOn("loading"), still ? STILL_MS / 2 : CREATED_MS),
      setTimeout(() => moveOn("enough"), still ? STILL_MS : SHORTEST_MS),
      setTimeout(() => moveOn("leaving"), LONGEST_MS),
    ];
    return () => timers.forEach(clearTimeout);
  }, []);

  useEffect(() => {
    if (stage === "enough" && (ready || marketError)) setStage("leaving");
  }, [stage, ready, marketError]);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(() => {
      dialog.current.close();
      // What had the focus before is gone with the registration card.
      const main = document.querySelector("main");
      main.tabIndex = -1;
      main.focus({ preventScroll: true });
      close.current();
    }, FADE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);

  const created = interestsSaved ? copy.splashSaved : copy.splashCreated;
  const news = stage === "created" || marketError ? created : ready ? copy.splashReady : copy.splashLoading;
  const leave = () => setStage("leaving");

  return (
    <dialog className={`auth-splash${leaving ? " is-leaving" : ""}`} ref={dialog} aria-labelledby="auth-splash-title"
      onCancel={(event) => { event.preventDefault(); leave(); }}>
      <button type="button" className="auth-splash-skip" onClick={leave}>{copy.skip}</button>
      <div className="auth-splash-body">
        <svg className="auth-splash-logo" viewBox="0 0 100 100" aria-hidden="true">
          <rect x="2" y="2" width="96" height="96" rx="22" fill="#0C1B34" />
          {CANDLES.map(([x, from, to, top, height, color], i) => (
            <g key={x} fill={color} stroke={color} style={{ "--i": i }}>
              <line x1={x} x2={x} y1={from} y2={to} strokeWidth="2.8" strokeLinecap="round" />
              <rect x={x - 6.25} y={top} width="12.5" height={height} rx=".75" stroke="none" />
            </g>
          ))}
        </svg>
        <p className="auth-splash-word" aria-hidden="true">
          {[..."UZStock"].map((letter, i) => <span key={i} style={{ "--i": i }}>{letter}</span>)}
        </p>
        <h2 id="auth-splash-title">{name ? `${copy.splashHello}, ${name}` : copy.splashHello}</h2>
        {/* Keeps its height, so late quotes do not move the lines around it. */}
        <div className="auth-splash-quotes" aria-hidden="true">
          {tape.length ? <div className="auth-splash-tape"><div>
            {[0, 1].map((half) => <p key={half}>{tape.map((row) => (
              <span key={row.ticker}><b>{row.ticker}</b> <i className={`is-${row.tone}`}>{formatChangePercent(row.change, language)}</i></span>
            ))}</p>)}
          </div></div> : null}
        </div>
        <div className="auth-splash-bar" aria-hidden="true"><i className={ready && stage !== "created" ? "is-ready" : ""} /></div>
        <p className="auth-splash-news" role="status">{news}</p>
      </div>
    </dialog>
  );
}
