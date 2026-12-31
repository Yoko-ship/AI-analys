import React from "react";
import { standing } from "../../../lib/backtest/simulation.js";
import { percent, plain } from "../model/format.js";
import { tone } from "../report/tone.js";
import { Icon } from "../ui/Icon.jsx";
import { Conditions } from "./Conditions.jsx";
import { useSim } from "./Context.jsx";
import { Controls } from "./Controls.jsx";

/** «+8,9% на счёте, 13 февр. 2026, осталось 208 дн.». */
function Now() {
  const { sim, game, calendar, words, lang } = useSim(), { changePct } = standing(sim), t = words.now;
  return (
    <p className="bt-against sim-now" data-testid="sim-now"><b className={tone(changePct)}>{percent(changePct, lang)}</b> <span>{t.account}, <span data-testid="sim-today">{calendar.name(sim.bars.length - 1)}</span>{!sim.over && `, ${t.left(plain(game.daysLeft, lang, 0))}`}</span></p>
  );
}

/** The second row: time, what the game is played with, and how it stands. */
export function SimTop({ drawing, setDrawing }) {
  const { game, choose, copy, words } = useSim();
  return (
    <div className="bt-topbar bt-card sim-top" data-testid="sim-topbar">
      <Controls />
      <Conditions />
      <button type="button" className="bt-tool sim-lot" onClick={() => choose(null)} data-testid="sim-lot"><Icon name="dices" size={17} /><span>{words.setup.lot}</span></button>
      <button type="button" className="bt-tool is-iconic" aria-label={copy.draw.aria} title={copy.draw.aria} aria-pressed={drawing} disabled={!game} onClick={() => setDrawing(!drawing)} data-testid="sim-draw"><Icon name="pencil" size={17} /><span>{copy.draw.open}</span></button>
      {game && <Now />}
    </div>
  );
}
