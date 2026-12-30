import React from "react";
import { Icon } from "../ui/Icon.jsx";
import { useLayers } from "../ui/Layers.jsx";
import { useSim } from "./Context.jsx";
import { SPEEDS } from "./session.js";

/** Play and pause, one day on, and how fast (§6д). */
export function Controls() {
  const { state: { playing, busy, phase, pace }, session, words } = useSim(), { phone } = useLayers(), t = words.controls;
  const off = phase !== "ready";
  return (
    <div className="sim-controls" role="group" aria-label={t.label} data-tour="sim-time" data-busy={busy || undefined}>
      <button type="button" className={`bt-button ${playing ? "" : "is-main"} sim-play`} disabled={off} onClick={session.toggle} data-testid="sim-play" data-playing={playing}><Icon name={playing ? "pause" : "play"} size={16} />{playing ? t.pause : t.play}</button>
      <button type="button" className="bt-button" disabled={off} onClick={session.next} data-testid="sim-next"><span>{t.next}</span><Icon name="skip-forward" size={16} /></button>
      <button type="button" className="bt-button sim-speed" disabled={off} aria-label={t.speed(SPEEDS[pace])} title={t.speed(SPEEDS[pace])} onClick={session.faster} data-testid="sim-speed">{SPEEDS[pace]}×</button>
      <span className="sim-waiting" role="status">{busy && <><i aria-hidden="true" /><span className="bt-sr">{t.waiting}</span></>}</span>
      {!phone && phase !== "over" && <p className="bt-hint">{t.hint}</p>}
    </div>
  );
}
