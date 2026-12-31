import React from "react";
import { useSim } from "./Context.jsx";

/**
 * Another share was asked for in the middle of a game: nothing changes until the reader has said.
 * Under the picker for one chosen there; over the chart, `arrived`, for one that came with the page.
 */
export function Question({ arrived = false }) {
  const { asking, played, startWith, stay, words } = useSim(), t = words.question, box = React.useRef(null);
  const on = Boolean(asking) && asking.arrived === arrived, pick = asking?.pick;
  // Chosen in a list that scrolls on its own: the question comes into view with the focus.
  React.useEffect(() => { if (on && !arrived) { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView({ block: "nearest" }); } }, [on, arrived, pick]);
  if (!on) return null;
  return (
    <div className="sim-question" role="group" aria-labelledby="sim-question-text" tabIndex={-1} ref={box} data-testid="sim-question">
      <p id="sim-question-text" role="status">{arrived ? t.arrived(played, pick) : t.again(pick)}</p>
      <button type="button" className="bt-button is-main" onClick={() => startWith(pick)} data-testid="sim-question-begin">{t.begin(pick)}</button>
      <button type="button" className="bt-button" onClick={stay} data-testid="sim-question-stay">{arrived ? t.goOn : t.stay}</button>
    </div>
  );
}
