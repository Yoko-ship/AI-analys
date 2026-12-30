import React from "react";
import { GOALS, applyParameter, parameters } from "../../../lib/backtest/optimize.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { useBackground } from "../data/useBackground.js";
import { percent, plain } from "../model/format.js";
import { numberText } from "../ui/numberText.js";
import { bestCell, cellTint, named } from "./grid.js";
import { Busy } from "./Notes.jsx";

function Choice({ label, value, options, onChange, testId }) {
  return <label className="bt-pick"><span>{label}</span><select value={value} data-testid={testId} onChange={(event) => onChange(event.target.value)}>{options.map(({ id, text }) => <option key={id} value={id}>{text}</option>)}</select></label>;
}

function Grid({ grid, texts, now, onPick }) {
  const { copy, lang } = useBacktest();
  const { xs, ys, cells, goal } = grid, best = bestCell(cells), values = cells.filter((cell) => cell.trades > 0).map((cell) => cell.value);
  const isCurrent = (cell) => cell.x === now.x && cell.y === now.y;
  const figure = (value) => (goal === "netPct" ? percent(value, lang, 0) : value === Infinity ? "∞" : plain(value, lang));
  const say = (cell) => `${texts.x}: ${numberText(cell.x, lang)}\n${texts.y}: ${numberText(cell.y, lang)}\n${copy.opt.cell(percent(cell.netPct, lang), percent(cell.maxDrawdownPct, lang), cell.trades)}`;
  return (
    <>
      <div className="bt-scroll"><div className="bt-grid" role="group" aria-label={`${texts.x} × ${texts.y}`} data-testid="bt-grid" style={{ "--columns": xs.length }}>
        <span />{xs.map((x) => <span key={x}>{numberText(x, lang)}</span>)}
        {[...ys].reverse().map((y) => (
          <React.Fragment key={y}><span>{numberText(y, lang)}</span>
            {cells.filter((cell) => cell.y === y).map((cell) => (
              <button key={cell.x} type="button" className={isCurrent(cell) ? "is-current" : ""} style={{ background: cellTint(cell.value, values, goal, cell.trades) }} title={say(cell)}
                aria-label={`${say(cell)}${cell === best ? `, ${copy.opt.bestCell}` : ""}${isCurrent(cell) ? `, ${copy.opt.current}` : ""}`} onClick={() => onPick(cell)}>{figure(cell.value)}{cell === best && <sup aria-hidden="true">★</sup>}</button>
            ))}</React.Fragment>
        ))}
      </div></div>
      <p className="bt-hint">↔ {texts.x} · ↕ {texts.y}</p>
      <p className="bt-hint" data-testid="bt-opt-best">{best ? copy.opt.best(numberText(best.x, lang), numberText(best.y, lang), figure(best.value), best.trades) : copy.opt.noBest}</p>
    </>
  );
}

export function Optimization() {
  const { state: { strategy, interval }, act, set, history, account, settings, copy, lang, toast } = useBacktest();
  // A cell applied leaves the grid as it is: only the frame moves.
  const [applied, setApplied] = React.useState(null);
  const middle = applied?.strategy === strategy ? applied.middle : strategy;
  const [picked, setPicked] = React.useState({ x: null, y: null, goal: "netPct" });
  const options = React.useMemo(() => named(strategy.hold ? [] : parameters(strategy), ({ id, text }) => (id === "maxHold" && intervalMinutes(interval) ? copy.opt.holdBars : text[lang]), lang), [strategy, interval, copy, lang]);
  const known = (id) => options.some((option) => option.id === id);
  const x = known(picked.x) ? picked.x : options[0]?.id, y = known(picked.y) && picked.y !== x ? picked.y : options.find(({ id }) => id !== x)?.id;
  const { goal } = picked;
  const input = React.useMemo(() => (x && y ? { x, y, goal, set, history, strategy: middle, account, settings } : null), [x, y, goal, set, history, middle, account, settings]);
  const { result: grid, busy, failed } = useBackground("optimize", input);
  if (!x || !y) return <p className="bt-empty">{copy.opt.few}</p>;
  const valueOf = (id) => parameters(strategy).find((one) => one.id === id)?.value;
  const textOf = (id) => options.find((option) => option.id === id)?.text || "";
  // The other axis gives way: the same parameter twice is no grid.
  const choose = (axis, other) => (id) => { setApplied(null); setPicked({ ...picked, x, y, [axis]: id, ...(id === (axis === "x" ? y : x) ? { [other]: axis === "x" ? x : y } : null) }); };
  const apply = (cell) => {
    const next = applyParameter(applyParameter(strategy, grid.x, cell.x), grid.y, cell.y);
    setApplied({ strategy: next, middle });
    act({ type: "strategy", strategy: next });
    toast(copy.opt.applied);
  };
  return (
    <div aria-busy={busy} data-testid="bt-opt">
      <p className="bt-hint">{copy.opt.lead}</p>
      <div className="bt-picks">
        <Choice label={copy.opt.x} value={x} options={options} onChange={choose("x", "y")} testId="bt-opt-x" />
        <Choice label={copy.opt.y} value={y} options={options} onChange={choose("y", "x")} testId="bt-opt-y" />
        <Choice label={copy.opt.goal} value={goal} options={Object.entries(GOALS).map(([id, text]) => ({ id, text: text[lang] }))} onChange={(id) => setPicked({ x, y, goal: id })} testId="bt-opt-goal" />
      </div>
      {failed ? <p className="bt-empty" role="alert">{copy.note.failedCalc}</p>
        // A grid of a parameter that is no longer in the rules has nothing to apply.
        : grid && known(grid.x) && known(grid.y) ? <Grid grid={grid} texts={{ x: textOf(grid.x), y: textOf(grid.y) }} now={{ x: valueOf(grid.x), y: valueOf(grid.y) }} onPick={apply} /> : <Busy />}
      <p className="bt-warn">{copy.opt.warning}</p>
    </div>
  );
}
