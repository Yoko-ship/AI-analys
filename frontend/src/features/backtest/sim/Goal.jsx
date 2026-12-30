import React from "react";
import { goal } from "../../../lib/backtest/simulation.js";
import { amount, money } from "../model/format.js";
import { still } from "../ui/motion.js";
import { useSim } from "./Context.jsx";
import { goalText } from "./goal.js";

const COUNT_MS = 850;
const easeOut = (t) => 1 - (1 - t) ** 4;

/** A number on its way to `value` from what is shown now: a new sum in the middle goes on from there. */
function useCounted(value, moves) {
  const [shown, setShown] = React.useState(value);
  const at = React.useRef(value);
  React.useEffect(() => {
    const put = (next) => { at.current = next; setShown(next); };
    const from = at.current;
    if (from === value) return undefined;
    if (!moves || still() || document.hidden) { put(value); return undefined; }
    const began = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      const part = Math.min(1, Math.max(0, now - began) / COUNT_MS);
      put(part < 1 ? from + (value - from) * easeOut(part) : value);
      if (part < 1) frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, moves]);
  return shown;
}

/** How much is earned towards the goal: sales and dividends. A press opens the goal's field. */
export const Goal = React.forwardRef(function Goal({ landed }, ref) {
  const { sim, prefs, words, lang, openGoal } = useSim();
  const shown = useCounted(landed.value, landed.moves), { target } = goal(sim, prefs.goalPct);
  const pct = (shown / target) * 100, text = goalText(pct, lang), tone = shown >= 1 ? "is-up" : shown <= -1 ? "is-down" : "";
  const whole = Math.abs(shown) < 1 ? 0 : shown;
  return (
    <button type="button" ref={ref} className={`sim-goal ${pct >= 100 ? "is-reached" : ""}`} data-testid="sim-goal" data-value={landed.value} title={words.goal.change} onClick={openGoal}
      aria-label={words.goal.label(money(landed.value, lang), goalText((landed.value / target) * 100, lang))}>
      <span className="sim-ring"><svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="20" /><circle className="is-done" cx="24" cy="24" r="20" pathLength="100" style={{ strokeDashoffset: 100 - Math.max(0, Math.min(100, pct)) }} /></svg><b>{text}</b></span>
      <span className="sim-goal-text"><small>{words.goal.earned}</small><b className={tone}>{money(whole, lang)}</b><small>{words.goal.target(`${amount(target, lang, 2)} ${words.ticket.units.sum}`)}</small></span>
    </button>
  );
});
