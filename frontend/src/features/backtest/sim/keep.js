// The simulation kept in the browser: a page read again goes on from the same day.
// Only days already shown are in it; the token that leads to the next one is sealed.
const GAME = "uz_backtest_sim", PREFS = "uz_backtest_sim_prefs";
const VERSION = 1;

/** `pick`: the share chosen, or null for one by lot, which alone is kept secret. `drawn`: the shares played
 * before, sealed by the server, which draws none of them again. */
export const DEFAULTS = { start: "3y", pick: null, pauseOnEvents: true, goalPct: 25, pace: 1, drawn: null };
const LONGEST_MEMO = 600;
export const STARTS = ["3y", "2y", "1y", "random"];
export const GOAL = { min: 1, max: 1000 };

const numbers = (item, keys) => keys.every((key) => Number.isFinite(item?.[key]));
export const isDay = (day) => numbers(day, ["open", "high", "low", "close", "volume"]) && day.close > 0;

function isGame(game) {
  const sim = game?.sim;
  return typeof game?.id === "string" && Boolean(game.setup && sim?.account && sim.settings?.liquidity && sim.hold)
    && numbers(sim, ["start", "day", "cash", "quantity", "average", "realized", "dividends", "fees"])
    && ["bars", "orders", "trades", "held", "due", "pending"].every((key) => Array.isArray(sim[key]))
    && sim.bars.length === sim.start + sim.day + 1 && sim.bars.every(isDay) && (sim.over || typeof game.token === "string");
}

function read(storage, key) {
  try { return JSON.parse(storage.getItem(key)); } catch { return null; }
}
function write(storage, key, value) {
  try { storage.setItem(key, JSON.stringify(value)); } catch { /* storage blocked or full: for this visit only */ }
}

export function readGame(storage) {
  const kept = read(storage, GAME);
  return kept?.v === VERSION && isGame(kept.game) ? kept.game : null;
}
export const writeGame = (storage, game) => write(storage, GAME, { v: VERSION, game });

export function readPrefs(storage) {
  const kept = read(storage, PREFS) || {};
  return {
    pauseOnEvents: kept.pauseOnEvents !== false,
    start: STARTS.includes(kept.start) ? kept.start : DEFAULTS.start, pick: typeof kept.pick === "string" ? kept.pick : null,
    goalPct: kept.goalPct >= GOAL.min && kept.goalPct <= GOAL.max ? kept.goalPct : DEFAULTS.goalPct,
    pace: [0, 1, 2].includes(kept.pace) ? kept.pace : DEFAULTS.pace,
    drawn: typeof kept.drawn === "string" && kept.drawn && kept.drawn.length <= LONGEST_MEMO ? kept.drawn : null,
  };
}
export const writePrefs = (storage, prefs) => write(storage, PREFS, prefs);
