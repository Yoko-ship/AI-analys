import React from "react";
import { standing } from "../../../lib/backtest/simulation.js";
import { useHistory } from "../data/useMarket.js";
import { money, result } from "../model/format.js";
import { withShortName } from "../model/names.js";
import { tone } from "../report/tone.js";
import { Icon } from "../ui/Icon.jsx";
import { useSim } from "./Context.jsx";
import { strategyEnd } from "./end.js";

const calculated = (history, { dates, sim }) => {
  try { return strategyEnd({ history, dates, sim, settings: sim.settings }); } catch (error) { console.error("simulation", error); return null; }
};

/** The share and its dates come out, and the result stands beside two others over the same days (§6д). */
export const End = React.forwardRef(function End(_, ref) {
  const { game, sim, calendar, words, lang, restart } = useSim(), t = words.end, { security } = game;
  // The share's whole history is asked for only here: nothing in it is ahead of the reader any more.
  const { history, status, retry } = useHistory(security.ticker, lang);
  const strategy = React.useMemo(() => (history ? calculated(history, game) : null), [history, game]);
  const { capital, changePct, buyHoldPct } = standing(sim), ahead = changePct - buyHoldPct;
  const sales = sim.trades.filter(({ side }) => side === "sell"), won = sales.filter(({ pnl }) => pnl > 0).length;
  const row = (name, value, note, testId) => <div data-testid={testId}><dt>{name}</dt><dd><b className={tone(value)}>{Number.isFinite(value) ? result(value, lang) : "—"}</b><small>{note}</small></dd></div>;
  return (
    <section className="bt-card sim-end" ref={ref} tabIndex={-1} aria-labelledby="sim-end-title" data-testid="sim-end">
      <h2 id="sim-end-title">{t.title}</h2>
      <p className="sim-end-share" data-testid="sim-end-share">{t.was} <b>{security.ticker}</b> · {withShortName(security).name} · {calendar.name(sim.start)} — {calendar.name(sim.bars.length - 1)}</p>
      <dl className="bt-tiles">
        {row(t.mine, changePct, money(capital, lang), "sim-end-mine")}
        {row(t.hold, buyHoldPct, "", "sim-end-hold")}
        {row(t.strategy, strategy?.netPct, strategy ? "" : status === "loading" ? t.counting : <>{t.unknown}{status === "failed" && <> · <button type="button" className="bt-link is-accent" onClick={retry}>{t.again}</button></>}</>, "sim-end-strategy")}
      </dl>
      <p className="sim-end-facts"><b>{Math.abs(ahead) < 0.05 ? t.equal : ahead > 0 ? t.better : t.worse}</b> {t.sales(sales.length, won)}. {t.dividends(money(sim.dividends, lang))}. {t.fees(money(sim.fees, lang))}.</p>
      <p className="bt-hint">{t.note}</p>
      <button type="button" className="bt-button is-main" onClick={restart} data-testid="sim-again"><Icon name="rotate-ccw" size={16} />{words.setup.restart}</button>
    </section>
  );
});
