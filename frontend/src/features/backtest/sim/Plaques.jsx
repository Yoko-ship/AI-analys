import React from "react";
import { standing } from "../../../lib/backtest/simulation.js";
import { money, percent, plain, signedMoney } from "../model/format.js";
import { tone } from "../report/tone.js";
import { useSim } from "./Context.jsx";

/** The account today and what buying on the first day would have given. */
export function Plaques() {
  const { sim, game, copy, words, lang } = useSim(), t = words.plaques;
  const { capital, changePct, cash, spendable, invested, fixed, buyHoldPct } = standing(sim), waiting = cash - spendable;
  // The unit may go to a second line, the number stays whole.
  const inSums = (text) => text.replace(new RegExp(`\\u00a0${copy.sum}$`), ` ${copy.sum}`);
  const tile = (id, name, value, note, color = "") => <div data-testid={`sim-${id}`}><dt>{name}</dt><dd><b className={color}>{inSums(value)}</b><small>{note}</small></dd></div>;
  return (
    <dl className="bt-tiles sim-tiles bt-card" aria-label={t.label} data-tour="sim-account">
      {tile("capital", t.capital, money(capital, lang), <span className={tone(changePct)}>{percent(changePct, lang)}</span>)}
      {tile("cash", t.cash, money(spendable, lang), <>{t.invested(money(invested, lang))}{waiting >= 1 && ` · ${t.waiting(money(waiting, lang))}`}</>)}
      {tile("fixed", t.fixed, `${signedMoney(fixed, lang)}\u00a0${copy.sum}`, t.fixedNote(money(sim.dividends, lang), money(sim.fees, lang)), fixed >= 1 ? "is-up" : fixed <= -1 ? "is-down" : "")}
      {tile("hold", t.hold, percent(buyHoldPct, lang), t.holdNote, tone(buyHoldPct))}
      {tile("left", t.left, t.days(plain(game.daysLeft, lang, 0)), t.passed(plain(sim.day, lang, 0)))}
    </dl>
  );
}
