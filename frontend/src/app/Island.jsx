import { useEffect, useMemo, useRef, useState } from "react";
import { latestTradeStatsDay, prepareMarketRows } from "../lib/marketData.js";
import { islandNews, remember } from "../lib/island.js";
import { marketRowDay } from "../lib/valuation.js";
import { formatChangePercent, formatMarketNumber } from "../shared/format.jsx";
import { still } from "../shared/motion/arrival.js";
import { createCopy } from "./createCopy.js";
import "./island.css";

const SHOWN_MS = 8000;
const EASE = "cubic-bezier(.2,.8,.2,1)";
const NONE = [];

function readTold(key) {
  try { return new Set(JSON.parse(localStorage.getItem(key)) || []); } catch { return new Set(); }
}
function writeTold(key, told) {
  try { localStorage.setItem(key, JSON.stringify(told)); } catch { /* the pill may then speak again after a reload */ }
}

/** One piece of news in the pill. Waits while it is pointed at or focused. */
function Pill({ item, language, onOpen, onDone }) {
  const copy = createCopy(language), box = useRef(null);
  const [held, setHeld] = useState(false);
  const leave = () => {
    const element = box.current;
    if (!element || still()) { onDone(); return; }
    element.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(-40px) scale(.9)", opacity: 0 }], { duration: 250, easing: EASE, fill: "forwards" }).finished.then(onDone, onDone);
  };
  useEffect(() => {
    // The bell in the header rocks as the pill comes down from under it.
    if (still()) return;
    document.querySelector(".topbar .notif-bell svg")?.animate([0, 16, -14, 8, 0].map(turn => ({ transform: `rotate(${turn}deg)` })), { delay: 400, duration: 600, easing: EASE });
  }, []);
  useEffect(() => {
    if (held) return undefined;
    const timer = setTimeout(leave, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [held]); // eslint-disable-line react-hooks/exhaustive-deps
  const { ticker, price, percent, kind, threshold } = item;
  return <div className="island" ref={box} role="status" aria-label={copy.island}
    onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <button type="button" className="island-main" onClick={() => { onOpen(item); onDone(); }}>
      <span className="island-letter" aria-hidden="true">{ticker.slice(0, 1)}</span>
      <span className="island-text">
        <span><b>{ticker}</b>{price != null && <> {formatMarketNumber(price, language)} {copy.currency}</>}</span>
        <span className="island-note">{kind === "price" ? copy.reached(formatMarketNumber(threshold, language)) : copy.moved}</span>
      </span>
      {percent != null && <span className={`island-change ${percent < 0 ? "is-down" : "is-up"}`}>{formatChangePercent(percent, language)}</span>}
    </button>
    <button type="button" className="island-close" aria-label={copy.close} onClick={leave}>✕</button>
  </div>;
}

/** The pill under the header (Б.1): a fired price alert, or a favourite that moved more than 5%. */
export function Island({ language, userId, favorites = NONE, notifications = NONE, marketRows, tradeStats, onOpen }) {
  const storage = `uz_island_told:${userId}`;
  const [told, setTold] = useState(() => readTold(storage));
  const rows = useMemo(() => favorites.length || notifications.length ? prepareMarketRows(marketRows, tradeStats) : NONE, [favorites.length, notifications.length, marketRows, tradeStats]);
  const session = useMemo(() => rows.reduce((latest, row) => {
    const day = marketRowDay(row);
    return day && (!latest || day > latest) ? day : latest;
  }, latestTradeStatsDay(tradeStats || {}) || null), [rows, tradeStats]);
  const next = useMemo(() => islandNews({ notifications, favorites, rows, session, told })[0], [notifications, favorites, rows, session, told]);
  // What is on the screen stays until it is done, whatever the next poll brings.
  const [shown, setShown] = useState(null);
  useEffect(() => { if (!shown && next) setShown(next); }, [shown, next]);
  if (!shown) return null;
  return <Pill key={shown.key} item={shown} language={language} onOpen={onOpen} onDone={() => {
    const list = remember(new Set([...readTold(storage), ...told]), shown.key);
    writeTold(storage, list);
    setTold(new Set(list));
    setShown(null);
  }} />;
}
