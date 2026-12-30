import React from "react";
import { useBacktest } from "../Context.jsx";
import { Icon } from "../ui/Icon.jsx";
import { dayText } from "../model/format.js";

/** What the reader has to know about the data of the security, over its chart. */
export function Notes() {
  const { state, history, savedOn, retryHistory, copy } = useBacktest();
  const unverified = history?.unverified_days?.length > 0;
  const misread = state.misread === state.strategy;
  if (!history || !(misread || history.halted || unverified || savedOn)) return null;
  return (
    <div className="bt-notes">
      {misread && <p data-testid="bt-misread" role="status"><Icon name="triangle-alert" size={16} /><span><b>{copy.note.misread}.</b> {copy.note.misreadMore}</span></p>}
      {history.halted && <p data-testid="bt-halted"><Icon name="circle-minus" size={16} /><b>{copy.note.halted(dayText(history.last_trade))}</b></p>}
      {unverified && <p data-testid="bt-unverified"><Icon name="triangle-alert" size={16} /><span><b>{copy.note.unverified}.</b> {copy.note.unverifiedMore}</span></p>}
      {savedOn && <p data-testid="bt-stale"><Icon name="triangle-alert" size={16} /><span><b>{copy.note.stale(dayText(savedOn))}.</b> {copy.note.staleMore}</span>
        <button type="button" className="bt-button" onClick={retryHistory}>{copy.retry}</button></p>}
    </div>
  );
}

/** Something is being calculated or fetched. */
export function Busy({ children }) {
  const { copy } = useBacktest();
  return <div className="bt-wait" role="status"><i aria-hidden="true" />{children || copy.calculating}</div>;
}

/** Instead of a result: why there is none, and the way on. `obstacle` = { code, title, text, action: { label, run } }. */
export function Obstacle({ obstacle }) {
  const { copy } = useBacktest();
  if (!obstacle || obstacle.code === "loading") return <Busy>{copy.loading}</Busy>;
  return (
    <div className="bt-obstacle" role={obstacle.code === "failed" ? "alert" : "status"} data-testid="bt-obstacle" data-code={obstacle.code}>
      <b>{obstacle.title}</b>{obstacle.text && <p>{obstacle.text}</p>}
      {obstacle.action && <button type="button" className="bt-button" onClick={obstacle.action.run}>{obstacle.action.label}</button>}
    </div>
  );
}
