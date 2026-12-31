import React from "react";
import LwCanvas from "../../../charts/LwCanvas.jsx";
import { DOWN, UP, customFormat, toneFill } from "../../../charts/lwCore.js";
import { courseOf, standing } from "../../../lib/backtest/simulation.js";
import { amount, money, percent, plain, signedMoney } from "../model/format.js";
import { tone } from "../report/tone.js";
import { useSim } from "./Context.jsx";
import { End } from "./End.jsx";
import { Goal } from "./Goal.jsx";

/** The account today, what buying on the first day would have given, and how far the goal is. */
function Tiles({ fall }) {
  const { sim, copy, words, lang, landed, goalWidget } = useSim(), t = words.plaques;
  const { capital, changePct, cash, spendable, free, ordered, invested, fixed, buyHoldPct } = standing(sim), waiting = cash - spendable, ahead = changePct - buyHoldPct;
  // The unit may go to a second line, the number stays whole.
  const inSums = (text) => text.replace(new RegExp(`\\u00a0${copy.sum}$`), ` ${copy.sum}`);
  const tile = (id, name, value, note, color = "") => <div data-testid={`sim-${id}`}><dt>{name}</dt><dd><b className={color}>{inSums(value)}</b><small>{note}</small></dd></div>;
  return (
    <dl className="bt-tiles is-six" aria-label={t.label} data-tour="sim-account">
      {tile("capital", t.capital, money(capital, lang), <span className={tone(changePct)}>{percent(changePct, lang)}</span>)}
      {tile("cash", t.cash, money(free, lang), <>{t.invested(money(invested, lang))} · {t.ordered(money(ordered, lang))}{waiting >= 1 && ` · ${t.waiting(money(waiting, lang))}`}</>)}
      {tile("fixed", t.fixed, `${signedMoney(fixed, lang)}\u00a0${copy.sum}`, t.fixedNote(money(sim.dividends, lang), money(sim.fees, lang)), fixed >= 1 ? "is-up" : fixed <= -1 ? "is-down" : "")}
      {tile("hold", t.hold, percent(buyHoldPct, lang), Math.abs(ahead) < 0.05 ? t.holdSame : (ahead > 0 ? t.holdBetter : t.holdWorse)(plain(Math.abs(ahead), lang, 1)), tone(buyHoldPct))}
      {tile("drawdown", t.drawdown, percent(fall, lang), t.drawdownNote, tone(fall))}
      <div><dt>{t.goal}</dt><dd><Goal landed={landed} ref={goalWidget} /></dd></div>
    </dl>
  );
}

/** What is held, what it is worth now, and its quick sale. */
function Position() {
  const { sim, words, lang, quickSell, positionRef } = useSim(), t = words.position, { quantity, average } = sim;
  const { invested, profitPct, profit } = standing(sim), figure = (name, value, color = "") => <span>{name} <b className={color}>{value}</b></span>;
  return (
    <section className="sim-position" ref={positionRef} aria-label={t.title} data-testid="sim-position">
      {quantity ? <>
        {figure(t.shares, `${plain(quantity, lang, 0)} ${words.ticket.units.shares}`)}{figure(t.average, plain(average, lang, average < 1 ? 4 : 2))}{figure(t.value, money(invested, lang))}{figure(t.profit, `${money(profit, lang)} · ${percent(profitPct, lang)}`, tone(profit))}
        <span className="sim-quick" role="group" aria-label={t.quick}><span>{t.quick}</span>
          {[25, 50, 100].map((pct) => <button key={pct} type="button" aria-label={t.sellPart(pct)} disabled={sim.over} onClick={() => quickSell(pct)}>{pct === 100 ? t.all : `${pct}%`}</button>)}</span>
      </> : <p className="bt-hint">{t.empty}</p>}
    </section>
  );
}

/** The account at every close since the start, over and under the sum it began with. */
function Course({ values }) {
  const { sim, game, calendar, words, lang, height } = useSim(), { capital } = sim.account, { start } = sim, { times } = calendar;
  const spec = React.useMemo(() => ({
    main: "account", panes: [], series: [{ key: "account", kind: "baseline", data: values.map((value, i) => ({ time: times[start + i], value })), lines: [{ price: capital, lineStyle: 0, color: "rgba(138,148,166,.55)" }],
      options: { baseValue: { type: "price", price: capital }, topLineColor: UP, topFillColor1: toneFill(1, 0.28), topFillColor2: toneFill(1, 0.02), bottomLineColor: DOWN, bottomFillColor1: toneFill(-1, 0.02), bottomFillColor2: toneFill(-1, 0.28), lineWidth: 2,
        priceFormat: customFormat((value) => amount(value, lang, 2), 1), priceLineVisible: false, crosshairMarkerVisible: false } }],
  }), [values, times, start, capital, lang]);
  return (
    <figure className="bt-capital"><figcaption className="bt-legend"><span><i style={{ background: UP }} />{words.tabs.course}</span></figcaption>
      <LwCanvas spec={spec} height={height} lang={lang} axis={calendar.axis || null} viewKey={`${game.id}|${values.length}`} role="img" aria-label={words.tabs.course} data-testid="sim-course" /></figure>
  );
}

/** «Счёт»: the result of a finished game over its figures. */
export function Account() {
  const { sim, state, endRef } = useSim(), { values, maxFallPct } = React.useMemo(() => courseOf(sim), [sim]);
  return <>{state.phase === "over" && <End ref={endRef} />}<Tiles fall={maxFallPct} /><Position />{values.length > 1 && <Course values={values} />}</>;
}
