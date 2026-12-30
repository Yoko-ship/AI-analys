import React from "react";
import { GOALS, applyParameter, parameters } from "../../../lib/backtest/optimize.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { useBackground } from "../data/useBackground.js";
import { percent, plain } from "../model/format.js";
import { numberText } from "../ui/numberText.js";
import { Busy } from "./Notes.jsx";

const AT_MOST = { profitFactor: 10 };        // no losing trade makes the factor endless
const NEUTRAL = { profitFactor: 1 };
const DEEPEST = 62, FAINTEST = 12;            // percent of the colour in a cell

/** The colour of a cell: greener the further over the neutral value, redder the further under. */
export function cellTint(value, values, goal) {
  const kept = (one) => Math.min(one, AT_MOST[goal] ?? Infinity), neutral = NEUTRAL[goal] || 0;
  const good = kept(value) >= neutral, edge = good ? Math.max(...values.map(kept)) : Math.min(...values.map(kept));
  const part = edge === neutral ? 0 : (kept(value) - neutral) / (edge - neutral);
  return `color-mix(in srgb, var(--${good ? "success" : "danger"}) ${(FAINTEST + (DEEPEST - FAINTEST) * part).toFixed(0)}%, var(--panel))`;
}

/** «Покупка: SMA — период» may be said of both averages of a rule: such are told apart by their values. */
export function named(list, textOf, lang) {
  const texts = list.map(textOf);
  return list.map(({ id, value }, i) => ({ id, text: texts.filter((text) => text === texts[i]).length > 1 ? `${texts[i]} (${numberText(value, lang)})` : texts[i] }));
}

function Choice({ label, value, options, onChange, testId }) {
  return <label className="bt-pick"><span>{label}</span><select value={value} data-testid={testId} onChange={(event) => onChange(event.target.value)}>{options.map(({ id, text }) => <option key={id} value={id}>{text}</option>)}</select></label>;
}

function Grid({ grid, texts, onPick }) {
  const { copy, lang } = useBacktest();
  const { xs, ys, cells, best, goal } = grid, values = cells.map((cell) => cell.value);
  const figure = (value) => (goal === "netPct" ? percent(value, lang, 0) : value === Infinity ? "∞" : plain(value, lang));
  const say = (cell) => `${texts.x}: ${numberText(cell.x, lang)}\n${texts.y}: ${numberText(cell.y, lang)}\n${copy.opt.cell(percent(cell.netPct, lang), percent(cell.maxDrawdownPct, lang), cell.trades)}`;
  return (
    <>
      <div className="bt-scroll"><div className="bt-grid" role="group" aria-label={`${texts.x} × ${texts.y}`} data-testid="bt-grid" style={{ "--columns": xs.length }}>
        <span />{xs.map((x) => <span key={x}>{numberText(x, lang)}</span>)}
        {[...ys].reverse().map((y) => (
          <React.Fragment key={y}><span>{numberText(y, lang)}</span>
            {cells.filter((cell) => cell.y === y).map((cell) => (
              <button key={cell.x} type="button" className={cell.current ? "is-current" : ""} style={{ background: cellTint(cell.value, values, goal) }} title={say(cell)}
                aria-label={`${say(cell)}${cell === best ? `, ${copy.opt.bestCell}` : ""}${cell.current ? `, ${copy.opt.current}` : ""}`} onClick={() => onPick(cell)}>{figure(cell.value)}{cell === best && <sup aria-hidden="true">★</sup>}</button>
            ))}</React.Fragment>
        ))}
      </div></div>
      <p className="bt-hint">↔ {texts.x} · ↕ {texts.y}</p>
      <p className="bt-hint">{copy.opt.best(numberText(best.x, lang), numberText(best.y, lang), figure(best.value), best.trades)}</p>
    </>
  );
}

export function Optimization() {
  const { state: { strategy, interval }, act, set, history, account, settings, copy, lang, toast } = useBacktest();
  const [picked, setPicked] = React.useState({ x: null, y: null, goal: "netPct" });
  const options = React.useMemo(() => named(strategy.hold ? [] : parameters(strategy), ({ id, text }) => (id === "maxHold" && intervalMinutes(interval) ? copy.opt.holdBars : text[lang]), lang), [strategy, interval, copy, lang]);
  const known = (id) => options.some((option) => option.id === id);
  const x = known(picked.x) ? picked.x : options[0]?.id, y = known(picked.y) && picked.y !== x ? picked.y : options.find(({ id }) => id !== x)?.id;
  const { goal } = picked;
  const input = React.useMemo(() => (x && y ? { x, y, goal, set, history, strategy, account, settings } : null), [x, y, goal, set, history, strategy, account, settings]);
  const { result: grid, busy, failed } = useBackground("optimize", input);
  if (!x || !y) return <p className="bt-empty">{copy.opt.few}</p>;
  const textOf = (id) => options.find((option) => option.id === id)?.text || "";
  // The other axis gives way: the same parameter twice is no grid.
  const choose = (axis, other) => (id) => setPicked({ ...picked, x, y, [axis]: id, ...(id === (axis === "x" ? y : x) ? { [other]: axis === "x" ? x : y } : null) });
  const apply = (cell) => {
    act({ type: "strategy", strategy: applyParameter(applyParameter(strategy, grid.x, cell.x), grid.y, cell.y) });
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
        : grid && known(grid.x) && known(grid.y) ? <Grid grid={grid} texts={{ x: textOf(grid.x), y: textOf(grid.y) }} onPick={apply} /> : <Busy />}
      <p className="bt-warn">{copy.opt.warning}</p>
    </div>
  );
}
