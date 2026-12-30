import React from "react";
import { standing } from "../../../lib/backtest/simulation.js";
import { money, percent, plain } from "../model/format.js";
import { useSim } from "./Context.jsx";

/** What is held, what it is worth now, and its quick sale. */
export const Position = React.forwardRef(function Position(_, ref) {
  const { sim, words, lang, quickSell } = useSim(), t = words.position, { quantity, average } = sim;
  const { invested, profitPct, profit } = standing(sim), tone = profit > 0 ? "is-up" : profit < 0 ? "is-down" : "";
  return (
    <section className="sim-position" ref={ref} aria-label={t.title} data-testid="sim-position">
      <h3>{t.title}</h3>
      {quantity ? (
        <>
          <dl>
            <div><dt>{t.shares}</dt><dd>{plain(quantity, lang, 0)} {words.ticket.units.shares}</dd></div>
            <div><dt>{t.average}</dt><dd>{plain(average, lang, average < 1 ? 4 : 2)}</dd></div>
            <div><dt>{t.value}</dt><dd>{money(invested, lang)}</dd></div>
            <div><dt>{t.profit}</dt><dd className={tone}>{percent(profitPct, lang)}</dd></div>
          </dl>
          <div className="sim-quick" role="group" aria-label={t.quick}><span>{t.quick}</span>
            {[25, 50, 100].map((pct) => <button key={pct} type="button" aria-label={t.sellPart(pct)} disabled={sim.over} onClick={() => quickSell(pct)}>{pct === 100 ? t.all : `${pct}%`}</button>)}</div>
        </>
      ) : <p className="bt-hint">{t.empty}</p>}
    </section>
  );
});
