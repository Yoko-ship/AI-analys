import React from "react";
import { dayText } from "../model/format.js";
import { Icon } from "../ui/Icon.jsx";
import { useSim } from "./Context.jsx";

/** What is unusual about an open share, as the backtest says it, and why the game begins on another day than asked. */
export function Notes() {
  const { game, securities, copy, words } = useSim(), t = words.notes;
  if (game.hidden) return null;
  // A game kept from before knows nothing of it; the list still says who has stopped trading.
  const about = game.about || { halted: Boolean(securities.find(({ ticker }) => ticker === game.security?.ticker)?.halted) }, { halted, unverified, start } = about;
  if (!halted && !unverified && !start) return null;
  const note = (id, icon, title, more = "") => <p data-testid={id}><Icon name={icon} size={16} /><span><b>{title}.</b>{more && ` ${more}`}</span></p>;
  return (
    <div className="bt-notes">
      {start?.why === "halted" ? note("sim-halted", "circle-minus", t.lastYears(parseInt(game.setup.start, 10))) : halted && note("sim-halted", "circle-minus", t.halted)}
      {start?.why === "history" && note("sim-late", "circle-help", t.history(dayText(start.from)), t.historyMore)}
      {unverified && note("sim-unverified", "triangle-alert", copy.note.unverified, copy.note.unverifiedMore)}
    </div>
  );
}
