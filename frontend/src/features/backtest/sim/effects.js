// What a day did to the orders and the money: in words, and as what flies over the page.
import { plain } from "../model/format.js";

/** One sentence for each order that worked by RSI, was filled in part, was cut short or was refused; null when there is nothing to say. */
export function saidOf(effects, { copy, lang, participationPct }) {
  const words = copy.sim.happened, whole = (value) => plain(value, lang, 0);
  const ended = effects.some(({ kind, side }) => kind === "ended" || (kind === "short" && side === "buy"));
  const texts = effects.flatMap((effect) => {
    if (effect.kind === "triggered") return [words.triggered(whole(effect.rsi), effect.side, effect.above, plain(effect.level, lang))];
    if (effect.kind === "partial") return [words.partial(effect.side, whole(effect.quantity), whole(effect.of), plain(participationPct, lang)), ...(ended && effect.side === "buy" ? [] : [words.more])];
    if (effect.kind === "ended") return [words.ended(effect.reason === "take")];
    return effect.kind === "rejected" ? [words.rejected(effect.side)] : effect.kind === "short" ? [words.short] : [];
  });
  return texts.length ? texts.join(" ") : null;
}

const total = (effects, kind, key) => effects.reduce((sum, effect) => (effect.kind === kind ? sum + effect[key] : sum), 0);

/** The plaques of a day: what was bought goes to the position, what was earned to the goal. */
export function flightsOf(effects) {
  const bought = total(effects, "buy", "quantity"), sold = total(effects, "sell", "amount"), dividends = total(effects, "dividend", "amount");
  return [
    ...(bought ? [{ to: "position", quantity: bought }] : []), ...(sold ? [{ to: "goal", amount: sold }] : []),
    ...(dividends ? [{ to: "goal", amount: dividends, dividend: true }] : []),
  ];
}
