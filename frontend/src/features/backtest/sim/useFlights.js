import React from "react";
import { goal, standing } from "../../../lib/backtest/simulation.js";
import { plain } from "../model/format.js";
import { fly, isSeen, still } from "../ui/motion.js";
import { flightsOf } from "./effects.js";

const BETWEEN = 140, FLIGHT_MS = 900;
const settled = (run) => { let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(run); }); return () => cancelAnimationFrame(frame); };

/**
 * What the goal shows, { value, moves }: the money counts there once its plaque has come
 * (§6д). `spotOf(price)` is the last candle's place on the screen, `targets` the elements
 * of the goal and the position. With nothing to see the number changes at once.
 */
export function useFlights({ session, spotOf, targets, words, unit, lang, onGoal }) {
  const { game } = React.useSyncExternalStore(session.subscribe, session.get);
  const [landed, setLanded] = React.useState({ id: null, value: 0, moves: false });
  const air = React.useRef({ count: 0, stops: new Set() });
  const say = React.useRef(null);
  say.current = { spotOf, targets, words, unit, lang, onGoal };

  const settledOf = (one) => (one ? standing(one.sim).fixed : 0);
  const id = game?.id ?? null;
  React.useEffect(() => {
    const flying = air.current;
    const ground = () => { flying.stops.forEach((stop) => stop()); flying.stops.clear(); flying.count = 0; };
    setLanded({ id, value: settledOf(session.get().game), moves: false });
    const stopWatching = session.onDay(({ sim, effects }) => {
      const flights = flightsOf(effects);
      const land = (amount, moves) => {
        flying.count -= 1;
        const now = session.get(), { fixed } = standing(now.game.sim);
        setLanded((last) => ({ id, value: flying.count ? last.value + amount : fixed, moves }));
        const earned = flying.count ? 0 : fixed;
        if (earned >= goal(now.game.sim, now.prefs.goalPct).target && session.win()) say.current.onGoal(earned);
      };
      const earning = flights.filter(({ to }) => to === "goal");
      flying.count += earning.length;
      if (!flights.length) return;
      const hold = (stop) => { flying.stops.add(stop); return () => flying.stops.delete(stop); };
      const launch = () => {
        const { spotOf: spot, targets: ends, unit: units, lang: language } = say.current;
        flights.forEach(({ to, quantity, amount, dividend }, i) => {
          const start = () => {
            const from = still() || document.hidden ? null : spot(sim.bars.at(-1).close), target = ends[to]();
            const seen = Boolean(from && target && isSeen(target.getBoundingClientRect()));
            const text = to === "goal" ? `${amount > 0 ? "+" : ""}${plain(amount, language, 0)} ${units.sum}` : `+${plain(quantity, language, 0)} ${units.shares}`;
            let release = () => {};
            const stop = fly({ text, badge: dividend ? units.dividend : "", from: seen ? from : null, target, tone: to === "goal" ? (amount > 0 ? "up" : "down") : "", ms: FLIGHT_MS,
              onArrive: () => { release(); if (to === "goal") land(amount, seen); } });
            if (seen) release = hold(stop);
          };
          if (!i) start();
          else { const timer = setTimeout(() => { done(); start(); }, BETWEEN * i), done = hold(() => clearTimeout(timer)); }
        });
      };
      if (document.hidden) { launch(); return; }
      // The new candle is drawn first.
      const free = hold(settled(() => { free(); launch(); }));
    });
    return () => { stopWatching(); ground(); };
  }, [session, id]);
  return landed.id === id ? landed : { id, value: settledOf(game), moves: false };
}
