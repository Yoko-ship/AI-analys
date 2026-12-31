import React from "react";
import { ALLOWED, DEFAULT_PERIOD, LEAST_DAYS, daysWithin, isIsoDay, isoOf, startOf } from "../../../lib/backtest/bars.js";
import { intervalMinutes } from "../../../lib/chartIntervals.js";
import { useBacktest } from "../Context.jsx";
import { dayText, percent } from "../model/format.js";
import { tone } from "../report/tone.js";
import { Pills } from "../ui/Choice.jsx";
import { Icon } from "../ui/Icon.jsx";

const PERIODS = ALLOWED.D;

/** The first and the last day there are candles for, at the interval chosen. */
export const historyOf = ({ all }) => (all.length ? { first: isoOf(startOf(all[0])), last: isoOf(all.at(-1).time) } : null);

/** The dates of the test, always filled: typed, they take the place of the ready period. */
function Dates({ onTyped }) {
  const { state, act, set, history, copy } = useBacktest(), t = copy.screen, id = React.useId();
  const [typed, setTyped] = React.useState(null);            // { from, to } while what is typed cannot be used
  const known = set && historyOf(set), shown = set?.bars.length ? { from: isoOf(startOf(set.bars[0])), to: isoOf(set.bars.at(-1).time) } : state.range || { from: "", to: "" };
  React.useEffect(() => setTyped(null), [set]);
  const why = ({ from, to }) => {
    if (!known || !isIsoDay(from) || !isIsoDay(to) || from < "1990" || to < "1990") return "half";
    if (from < known.first || to > known.last || from > known.last || to < known.first) return intervalMinutes(state.interval) ? t.minutesFrom(copy.time.intervals[state.interval], dayText(known.first)) : t.outside(dayText(known.first), dayText(known.last));
    return daysWithin(history, set, { from, to }) < LEAST_DAYS ? t.few : null;
  };
  const problem = typed && why(typed);
  const change = (key) => (event) => {
    const next = { ...(typed || shown), [key]: event.target.value };
    // The end chosen before is the history's own last day, whatever the next market day.
    if (why(next)) { setTyped(next); return; }
    setTyped(null);
    act({ type: "range", range: next });
    onTyped();
  };
  const field = (key) => (
    <label className="bt-date"><span>{t[key]}</span>
      <input type="date" value={(typed || shown)[key]} min={known?.first} max={known?.last} disabled={!known} aria-label={t.dates[key]} aria-invalid={(problem && problem !== "half") || undefined} aria-describedby={problem && problem !== "half" ? `${id}-why` : undefined}
        onChange={change(key)} onBlur={() => { if (problem === "half") setTyped(null); }} data-testid={`bt-${key}`} /></label>
  );
  return <>
    <span className="bt-dates" role="group" aria-label={t.dates.label}>{field("from")}{field("to")}</span>
    {problem && problem !== "half" && <small className="bt-wrong" id={`${id}-why`} role="alert" data-testid="bt-dates-wrong">{problem}</small>}
  </>;
}

/** «‹ 9 сделок ›»: through the trades, round and round. */
function Stepper() {
  const { trades, trade, stepTrade, copy, lang } = useBacktest(), t = copy.screen;
  if (!trades.length) return null;
  const now = trades[trade];
  return (
    <span className="bt-stepper" role="group" aria-label={t.steps} data-testid="bt-stepper">
      <button type="button" className="bt-mini" aria-label={t.previous} title={t.previous} onClick={() => stepTrade(-1)} data-testid="bt-previous"><Icon name="chevron-left" size={16} /></button>
      <span role="status">{now ? <>{t.trade(trade + 1, trades.length)} <b className={tone(now.pnlPct)}>{percent(now.pnlPct, lang)}</b></> : t.trades(trades.length)}</span>
      <button type="button" className="bt-mini" aria-label={t.next} title={t.next} onClick={() => stepTrade(1)} data-testid="bt-next"><Icon name="chevron-right" size={16} /></button>
    </span>
  );
}

/** Under the chart: over what time the strategy is tested, the way through its trades, and the zoom. */
export function PeriodRow({ onZoom, zoomed }) {
  const { state, act, set, wholeTest, trade, copy, toast } = useBacktest(), t = copy.screen;
  const allowed = ALLOWED[state.interval];
  const why = copy.time.allowed(copy.time.intervals[state.interval], allowed.map((key) => copy.time.periods[key]).join(", "));
  const periods = React.useMemo(() => PERIODS.map((key) => ({ key, label: copy.time.periods[key], disabled: !allowed.includes(key), hint: allowed.includes(key) ? undefined : why })), [copy, allowed, why]);
  return (
    <div className="bt-period" data-testid="bt-period" data-tour="time">
      <Pills value={state.range ? null : state.period} options={periods} label={copy.time.period} testId="bt-periods" onChange={(period) => { act({ type: "period", period }); wholeTest(); }} onRefused={(option) => toast(option.hint)} />
      <Dates onTyped={wholeTest} />
      {set?.bars.length > 0 && <span className="bt-view"><Stepper />
        <button type="button" className="bt-mini" aria-label={t.out} title={t.out} onClick={() => onZoom(1.25)} data-testid="bt-zoom-out"><Icon name="minus" size={16} /></button>
        <button type="button" className="bt-mini" aria-label={t.in} title={t.in} onClick={() => onZoom(0.8)} data-testid="bt-zoom-in"><Icon name="plus" size={16} /></button>
        <button type="button" className="bt-link is-accent" disabled={!zoomed && trade == null} onClick={wholeTest} data-testid="bt-whole">{t.whole}</button></span>}
    </div>
  );
}

/** Dates that leave the security too few days are given up, and that is said; a part that is there is taken, and said too. */
export function useFittedRange({ state, act, set, history, copy, toast }) {
  const said = React.useRef(null);
  const { range, interval, ticker } = state;
  React.useEffect(() => {
    if (!range || !set?.all.length || set.range !== range) return;
    const key = JSON.stringify([ticker, interval, range]);
    if (said.current === key) return;
    said.current = key;
    const { first } = historyOf(set), name = intervalMinutes(interval) ? copy.time.intervals[interval] : ticker;
    const ask = intervalMinutes(interval) ? copy.screen.minutesFrom(name, dayText(first)) : null;
    if (daysWithin(history, set, range) < LEAST_DAYS) {
      const period = DEFAULT_PERIOD[interval];
      act({ type: "period", period });
      toast(`${ask || copy.screen.fewFor(ticker)}. ${copy.screen.instead(copy.time.periods[period])}`, { ms: 6000 });
    } else if (range.from < first) toast(ask || copy.screen.partOf(ticker, dayText(first)), { ms: 6000 });
  }, [range, interval, ticker, set, history, act, copy, toast]);
}
