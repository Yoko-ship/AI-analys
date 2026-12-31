import React from "react";
import { standing } from "../../../lib/backtest/simulation.js";
import { percent, plain } from "../model/format.js";
import { useEscape } from "../ui/escape.js";
import { useSim } from "./Context.jsx";

/**
 * Another share was asked for in the middle of a game: over the chart, and nothing changes until
 * the reader has said. `arrived` is one that came with the page or from the backtest.
 */
export function Question() {
  const { asking, played, sim, startWith, stay, words, lang } = useSim(), t = words.question, box = React.useRef(null);
  const pick = asking?.pick, on = Boolean(asking);
  useEscape(on, stay);
  React.useEffect(() => { if (on) { box.current?.focus({ preventScroll: true }); box.current?.scrollIntoView({ block: "nearest" }); } }, [on, pick]);
  if (!on) return null;
  return (
    <div className="sim-question" role="group" aria-labelledby="sim-question-text" tabIndex={-1} ref={box} data-testid="sim-question">
      <p id="sim-question-text" role="status">{asking.arrived ? t.arrived(played, pick) : t.again(pick)}</p>
      <small>{t.now(played, plain(sim.day + 1, lang, 0), percent(standing(sim).changePct, lang))}</small>
      <button type="button" className="bt-button is-main" onClick={() => startWith(pick)} data-testid="sim-question-begin">{t.begin(pick)}</button>
      <button type="button" className="bt-button" onClick={stay} data-testid="sim-question-stay">{asking.arrived ? t.goOn : t.stay}</button>
    </div>
  );
}
