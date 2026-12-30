import React from "react";
import { DEFAULT_ACCOUNT } from "../../../lib/backtest/address.js";
import { isUntouched } from "../../../lib/backtest/simulation.js";
import { readDrawings, saveDrawings } from "../../../lib/chartDrawings.js";
import { readJson } from "../data/api.js";
import { accountOf } from "../model/state.js";
import { createSession } from "./session.js";

/** What the reader draws here is kept apart from the share's own drawings: those may show later days. */
export const DRAWINGS = "SIMULATION";
const ACCOUNT = ["capital", "feePct", "minFee", "slippagePct", "liquidity", "participationPct", "dividendTaxPct"];
export const accountChanges = (from, to) => Object.fromEntries(ACCOUNT.filter((key) => (from[key] ?? null) !== (to[key] ?? null)).map((key) => [key, to[key] ?? null]));

const query = (values) => new URLSearchParams(Object.entries(values).filter(([, value]) => value != null)).toString();
const askOf = (lang) => ({
  start: (request) => readJson(`/api/backtest/simulation?${query({ ...request, lang: lang.current })}`),
  next: (token) => readJson(`/api/backtest/simulation/next?${query({ token, lang: lang.current })}`),
});
const browserStorage = () => { try { return window.localStorage; } catch { return null; } };

/**
 * The game of this page: { state, session, restart(), adjust(prefs), later }. A game left
 * before goes on from its day; without one a new one starts as soon as the settings are known.
 * `later`: the reader has set something the game being played does not have.
 */
export function useGame({ address, onAddress, settings, lang }) {
  const speech = React.useRef(lang), page = React.useRef(null);
  speech.current = lang;
  page.current = { address, onAddress, settings };
  const asked = React.useRef(null);
  const [session] = React.useState(() => createSession({ ask: askOf(speech), storage: browserStorage(), onBegin: () => { const items = readDrawings(DRAWINGS); saveDrawings(DRAWINGS, []); return () => saveDrawings(DRAWINGS, items); } }));
  const state = React.useSyncExternalStore(session.subscribe, session.get);
  const { game, prefs } = state;

  const wanted = React.useCallback(() => {
    const { hidden, pick, start } = session.get().prefs;
    return { ticker: (hidden ? pick : page.current.address.ticker) ?? null, hidden, start };
  }, [session]);
  const restart = React.useCallback(() => {
    const { address: now, settings: rules } = page.current;
    if (!rules) return undefined;
    asked.current = JSON.stringify(wanted());
    return session.begin({ ...wanted(), account: accountOf(now, rules), settings: rules });
  }, [session, wanted]);

  React.useEffect(() => {
    if (session.resume()) {
      const { hidden, security, sim } = session.get().game, { address: now, onAddress: tell } = page.current;
      const given = Object.keys(accountChanges({ ...DEFAULT_ACCOUNT, dividendTaxPct: null }, now.account)).length;
      const account = given ? {} : accountChanges(accountOf(now, sim.settings), sim.account), played = hidden ? null : security?.ticker;
      if (Object.keys(account).length || (played && played !== now.ticker)) tell({ account, ticker: played });
    }
    const leave = () => session.flush();
    window.addEventListener("pagehide", leave);
    return () => { window.removeEventListener("pagehide", leave); session.close(); };
  }, [session]);

  const ready = Boolean(settings) && (prefs.hidden || Boolean(address.ticker));
  const ticker = (prefs.hidden ? prefs.pick : address.ticker) ?? null;
  React.useEffect(() => {
    const { phase, starting } = session.get();
    // A share that could not be played is not asked for again until another is chosen.
    if (ready && !starting && (phase === "idle" || phase === "starting" || (phase === "refused" && asked.current !== JSON.stringify(wanted())))) restart();
  }, [session, ready, restart, wanted, ticker, prefs.hidden, prefs.start]);

  // Until the first order what the reader sets is set at once: the account without a new start, the rest with one.
  const fresh = Boolean(game && isUntouched(game.sim)), { setup } = game || {};
  const other = Boolean(setup && (setup.hidden !== prefs.hidden || setup.start !== prefs.start || setup.ticker !== ticker));
  const account = React.useMemo(() => (settings ? accountOf(address, settings) : null), [address, settings]);
  const otherAccount = Boolean(game && account && Object.keys(accountChanges(game.sim.account, account)).length);
  React.useEffect(() => { if (fresh && otherAccount) session.refit(account); }, [session, fresh, otherAccount, account]);
  React.useEffect(() => { if (fresh && other) restart(); }, [fresh, other, restart, setup, prefs.hidden, prefs.start, ticker]);
  return { state, session, restart, later: !fresh && (other || otherAccount) };
}
