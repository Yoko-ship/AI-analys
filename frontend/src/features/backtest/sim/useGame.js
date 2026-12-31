import React from "react";
import { DEFAULT_ACCOUNT } from "../../../lib/backtest/address.js";
import { isUntouched } from "../../../lib/backtest/simulation.js";
import { readDrawings, saveDrawings } from "../../../lib/chartDrawings.js";
import { readJson } from "../data/api.js";
import { accountOf } from "../model/state.js";
import { playedOf } from "./played.js";
import { createSession } from "./session.js";

/** What the reader draws here is kept apart from the share's own drawings: those may show later days. */
export const DRAWINGS = "SIMULATION";
export const ACCOUNT = ["capital", "feePct", "minFee", "slippagePct", "liquidity", "participationPct", "dividendTaxPct"];
export const accountChanges = (from, to) => Object.fromEntries(ACCOUNT.filter((key) => (from[key] ?? null) !== (to[key] ?? null)).map((key) => [key, to[key] ?? null]));

const query = (values) => new URLSearchParams(Object.entries(values).filter(([, value]) => value != null)).toString();
const askOf = (lang) => ({
  start: (request) => readJson(`/api/backtest/simulation?${query({ ...request, lang: lang.current })}`),
  next: (token) => readJson(`/api/backtest/simulation/next?${query({ token, lang: lang.current })}`),
});
const browserStorage = () => { try { return window.localStorage; } catch { return null; } };

/**
 * The game of this page: { state, session, restart(), start(pick), renew(conditions), choose(pick), asking, stay() }.
 * `pick` is a ticker, or null for a share by lot. A game left before goes on from its day; without
 * one a new one starts as soon as the settings are known. `asking`: { pick, arrived } while the
 * reader has to say whether another share takes the place of the one played; `arrived` with it
 * from outside. `renew(conditions)` starts the same share anew with another account or beginning.
 */
export function useGame({ address, onAddress, settings, lang }) {
  const speech = React.useRef(lang), page = React.useRef(null);
  speech.current = lang;
  page.current = { address, onAddress, settings };
  const refused = React.useRef(null);
  const [session] = React.useState(() => createSession({ ask: askOf(speech), storage: browserStorage(), onBegin: () => { const items = readDrawings(DRAWINGS); saveDrawings(DRAWINGS, []); return () => saveDrawings(DRAWINGS, items); } }));
  const state = React.useSyncExternalStore(session.subscribe, session.get);
  const [asking, setAsking] = React.useState(null);
  const { game, prefs } = state;

  const start = React.useCallback((pick, terms = null) => {
    const { address: now, settings: rules } = page.current;
    if (!rules) return undefined;
    setAsking(null);
    const { start: from } = terms || session.get().prefs, account = accountOf(now, rules);
    refused.current = JSON.stringify([pick, from]);
    return session.begin({ ticker: pick, hidden: !pick, start: from, account: terms ? { ...account, ...Object.fromEntries(ACCOUNT.map((key) => [key, terms[key]])) } : account, settings: rules });
  }, [session]);
  const restart = React.useCallback(() => {
    const { game: now, prefs: { pick } } = session.get();
    return start(now ? playedOf(now) : pick);
  }, [session, start]);
  /** Resolves to what puts the old game back with its conditions, or to null when nothing was put away. */
  const renew = React.useCallback(async (terms) => {
    const { address: now, onAddress: tell, settings: rules } = page.current, { game: old, prefs: { start: from } } = session.get();
    const account = accountChanges(accountOf(now, rules), terms), before = Object.fromEntries(Object.keys(account).map((key) => [key, now.account[key]]));
    const put = (values, day) => { tell({ account: values }); session.prefer({ start: day }); };
    put(account, terms.start);
    // Nothing ordered in it yet: the game takes the conditions as they are set.
    if (isUntouched(old.sim)) return null;
    const left = await start(playedOf(old), terms);
    if (session.get().game.id === old.id) put(before, from);
    return left ? () => { session.back(); put(before, from); } : null;
  }, [session, start]);
  const choose = React.useCallback((pick, arrived = false) => {
    const { game: now } = session.get();
    if (!now) session.prefer({ pick });
    else if (pick && pick === playedOf(now)) setAsking(null);
    // Nothing is lost with a game nothing has been ordered in, or with one played to its end.
    else if (isUntouched(now.sim) || now.sim.over) start(pick);
    else { session.pause(); setAsking({ pick, arrived }); }
  }, [session, start]);
  const stay = React.useCallback(() => setAsking(null), []);

  React.useEffect(() => {
    if (session.resume()) {
      const { sim } = session.get().game, { address: now, onAddress: tell } = page.current;
      const given = Object.keys(accountChanges({ ...DEFAULT_ACCOUNT, dividendTaxPct: null }, now.account)).length;
      const account = given ? {} : accountChanges(accountOf(now, sim.settings), sim.account);
      if (Object.keys(account).length) tell({ account });
    }
    const leave = () => session.flush();
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); session.close(); };
  }, [session]);

  // A share the page was opened with, or one brought from the backtest.
  const ready = Boolean(settings), { asked, played } = address;
  const [wish, setWish] = React.useState(asked), seen = React.useRef(asked);
  React.useEffect(() => { if (asked && asked !== seen.current) setWish(asked); seen.current = asked; }, [asked]);
  React.useEffect(() => {
    if (!wish || !ready) return;
    const { game: now, prefs: { pick } } = session.get();
    setWish(null);
    // Brought along to a reader who has only played by lot, it changes nothing.
    if (now || wish.link || pick) choose(wish.ticker, true);
  }, [session, wish, ready, choose]);
  // The address says what is played, whichever way it has come to be.
  const id = game?.id;
  React.useEffect(() => { const now = session.get().game; if (id && now && played !== playedOf(now)) page.current.onAddress({ played: playedOf(now) }); }, [session, id, played, asked]);

  React.useEffect(() => {
    const { phase, starting, prefs: now } = session.get();
    // A share that could not be played is not asked for again until another is chosen.
    if (ready && !starting && (phase === "idle" || phase === "starting" || (phase === "refused" && refused.current !== JSON.stringify([now.pick, now.start])))) restart();
  }, [session, ready, restart, prefs.pick, prefs.start]);

  // Until the first order what the reader sets is set at once: the account without a new start, the day it begins on with one.
  const fresh = Boolean(game && isUntouched(game.sim)), setup = game?.setup;
  const other = Boolean(setup && setup.start !== prefs.start);
  const account = React.useMemo(() => (settings ? accountOf(address, settings) : null), [address, settings]);
  const otherAccount = Boolean(game && account && Object.keys(accountChanges(game.sim.account, account)).length);
  React.useEffect(() => { if (fresh && otherAccount) session.refit(account); }, [session, fresh, otherAccount, account]);
  React.useEffect(() => { if (fresh && other) restart(); }, [fresh, other, restart, setup, prefs.start]);
  return { state, session, restart, start, renew, choose, asking, stay };
}
