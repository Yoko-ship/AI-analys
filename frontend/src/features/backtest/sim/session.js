// One simulation from its first day to its last: what the reader does and the days the
// server gives. A day is asked for only when it is due, and never a second one before it has
// come, so there is no later day on the page; one that comes after a pause is thrown away.
import { cancel, createSimulation, dividendOf, finish, isUntouched, place, step, withAccount } from "../../../lib/backtest/simulation.js";
import { isDay, readGame, readPrefs, writeGame, writePrefs } from "./keep.js";

/** Milliseconds a day takes at 1×, 2× and 5×. */
export const PACES = [600, 250, 80];
export const SPEEDS = [1, 2, 5];
const SAVE_MS = 1000;
const ENDED = ["restart", "restated"];

const codeOf = ({ status, body }) => {
  const named = body?.detail?.code;
  if (["short", "thin", "nothing", ...ENDED].includes(named)) return named;
  return { 0: "offline", 404: "unknown", 429: "many" }[status] || "failed";
};
/** The game cannot go on: only a new one can be started. */
export const isDead = (trouble) => ENDED.includes(trouble?.code);

const browserClock = { now: () => performance.now(), set: (run, ms) => setTimeout(run, ms), clear: (id) => clearTimeout(id) };
let games = 0;

const dividendPaid = (sim, id) => sim.bars.flatMap(({ events }) => events || []).find((event) => event.kind === "dividend" && event.id === id);
/** The dividends paid on a day to a reader who held the share: [{ event, quantity, net }]. */
export const paidOn = (sim, bar) => (bar.events || []).filter(({ kind }) => kind === "payment").flatMap(({ id }) => {
  const event = dividendPaid(sim, id), got = event && dividendOf(sim, event);
  return got ? [{ event, ...got }] : [];
});
const isNews = ({ kind }) => kind === "report" || kind === "dividend";

/**
 * `ask` = { start(request), next(token) } answers with the server's bodies; `onBegin` runs before
 * a new game takes the place of the old and may give back what puts its own things in place again.
 * `get()` is one unchanging snapshot at a time: { phase: "idle" | "starting" | "ready" | "over" | "refused",
 * game: { id, setup, hidden, security, about, dates, token, daysLeft, won, sim }, playing, busy,
 * starting, trouble: { code, during: "start" | "next", playing }, card: { days, held }, pace, prefs }.
 */
export function createSession({ ask, storage, clock = browserClock, onBegin = () => {} }) {
  let now = { phase: "idle", game: null, playing: false, busy: false, starting: false, trouble: null, card: null, pace: 1, prefs: readPrefs(storage) };
  now.pace = now.prefs.pace;
  let turn = 0, timer = null, askedAt = 0, savedAt = -Infinity, unsaved = false, request = null, left = null;
  const readers = new Set(), watchers = new Set();

  const set = (change) => { now = { ...now, ...change }; readers.forEach((run) => run()); };
  const save = (soon = false) => {
    if (!now.game) return;
    unsaved = true;
    if (soon && clock.now() - savedAt < SAVE_MS) return;
    writeGame(storage, now.game);
    savedAt = clock.now();
    unsaved = false;
  };
  const setGame = (change, rest) => { set({ game: { ...now.game, ...change }, ...rest }); };
  /** Whatever is on its way is nobody's from here on. */
  const stop = () => { turn += 1; clock.clear(timer); timer = null; };

  function arrived(answer) {
    const { game } = now, before = game.sim;
    let sim = step(before, answer.day), { effects } = sim;
    const payments = paidOn(sim, answer.day);
    if (answer.over) { sim = finish(sim); effects = [...effects, ...sim.effects]; }
    const news = (answer.day.events || []).some(isNews);
    const playing = now.playing && !answer.over && !(news && now.prefs.pauseOnEvents);
    const card = news ? { days: [sim.day], held: now.prefs.pauseOnEvents } : payments.length ? { days: [sim.day], held: false } : now.card?.held ? null : now.card;
    set({ busy: false, playing, card, trouble: null, phase: answer.over ? "over" : "ready",
      game: { ...game, sim, token: answer.token, daysLeft: answer.days_left, ...(answer.over ? { security: answer.security, dates: answer.dates } : null) } });
    save(playing);
    left = null;
    watchers.forEach((run) => run({ before, sim, effects }));
  }

  async function draw() {
    const { game, busy, phase } = now;
    if (busy || !game || phase !== "ready") return;
    const mine = (turn += 1);
    askedAt = clock.now();
    set({ busy: true });
    try {
      const answer = await ask.next(game.token);
      if (mine !== turn) return;
      if (!isDay(answer.day) || (!answer.over && !answer.token)) throw Object.assign(new Error("incomplete day"), { status: 503 });
      arrived(answer);
    } catch (error) {
      if (mine !== turn) return;
      stop();
      set({ busy: false, playing: false, trouble: { code: codeOf(error), during: "next", playing: now.playing } });
      save();
      return;
    }
    if (now.playing) timer = clock.set(draw, Math.max(0, PACES[now.pace] - (clock.now() - askedAt)));
  }

  function pause() {
    stop();
    if (now.playing || now.busy) set({ playing: false, busy: false, starting: false });
    if (unsaved) save();
  }

  function play() {
    if (now.playing || now.starting || now.phase !== "ready") return undefined;
    stop();
    set({ playing: true, busy: false, card: null, trouble: null });
    return draw();
  }

  const choose = (some) => { set({ prefs: { ...now.prefs, ...some } }); writePrefs(storage, now.prefs); };

  /** The share asked for is the reader's choice only once its game has begun. True when it has put away a game with orders or trades in it: `back()` returns to that one. */
  async function begin(asked) {
    pause();
    const old = now.game && now.phase === "ready" && !isUntouched(now.game.sim) && !isDead(now.trouble) ? now.game : null;
    const mine = turn;
    request = asked;
    const { account, settings, ...rest } = asked;
    set({ phase: now.game ? now.phase : "starting", busy: true, starting: true, trouble: null, card: null });
    try {
      const { drawn } = now.prefs, answer = await ask.start(drawn ? { ...rest, drawn } : rest);
      if (mine !== turn) return false;
      if (!answer.past?.length || !answer.past.every(isDay)) throw Object.assign(new Error("incomplete start"), { status: 503 });
      const sim = createSimulation({ account, settings, past: answer.past });
      games += 1;
      const undo = onBegin();
      left = old && { game: old, undo, pick: now.prefs.pick };
      set({ phase: "ready", busy: false, starting: false,
        game: { id: `${Date.now().toString(36)}-${games}`, setup: { ticker: rest.ticker ?? null, hidden: rest.hidden, start: rest.start }, hidden: answer.hidden, security: answer.security, about: answer.about || null, dates: null, token: answer.token, daysLeft: answer.days_left, won: false, sim } });
      choose({ pick: rest.ticker ?? null, drawn: answer.drawn ?? now.prefs.drawn });
      save();
      return Boolean(left);
    } catch (error) {
      if (mine !== turn) return false;
      set({ phase: now.game ? now.phase : "refused", busy: false, starting: false, trouble: { code: codeOf(error), during: "start", playing: false } });
      return false;
    }
  }

  const change = (make) => {
    const sim = make(now.game.sim);
    if (sim === now.game.sim) return false;
    setGame({ sim });
    save();
    return true;
  };

  return {
    get: () => now,
    subscribe: (run) => { readers.add(run); return () => readers.delete(run); },
    /** `run({ before, sim, effects })` after each day that has come. */
    onDay: (run) => { watchers.add(run); return () => watchers.delete(run); },
    /** Goes on with the game kept in this browser; false when there is none. */
    resume() {
      const game = readGame(storage);
      if (game) set({ game, phase: game.sim.over ? "over" : "ready", trouble: null });
      return Boolean(game);
    },
    begin, play, pause,
    back() {
      if (!left || now.starting) return false;
      stop();
      const { game, undo, pick } = left;
      left = null;
      undo?.();
      set({ phase: "ready", game, playing: false, busy: false, trouble: null, card: null });
      choose({ pick });
      save();
      return true;
    },
    toggle: () => (now.playing ? pause() : play()),
    next() {
      if (now.playing) pause();
      if (now.card) set({ card: null });
      return draw();
    },
    retry() {
      const { during, playing } = now.trouble || {};
      if (during === "start") return begin(request);
      return playing ? play() : draw();
    },
    faster() {
      const pace = (now.pace + 1) % PACES.length;
      set({ pace, prefs: { ...now.prefs, pace } });
      writePrefs(storage, now.prefs);
    },
    place: (ticket) => change((sim) => place(sim, ticket)),
    cancel: (id) => change((sim) => cancel(sim, id)),
    refit: (account) => change((sim) => withAccount(sim, account)),
    prefer: choose,
    /** True the first time the goal of this game is reached. */
    win() {
      if (!now.game || now.game.won) return false;
      setGame({ won: true });
      save(now.playing);
      return true;
    },
    /** The cards of these days; time stands still while they are read. */
    showCard(days) { pause(); set({ card: { days, held: true } }); },
    closeCard: () => { if (now.card) set({ card: null }); },
    flush: () => { if (unsaved) save(); },
    close() { pause(); if (unsaved) save(); },
  };
}
