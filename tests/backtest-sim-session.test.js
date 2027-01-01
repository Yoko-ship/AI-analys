import test from "node:test";
import assert from "node:assert/strict";
import { createSession, PACES } from "../frontend/src/features/backtest/sim/session.js";
import { playedOf } from "../frontend/src/features/backtest/sim/played.js";
import { SETTINGS } from "./backtest-history.js";

const ACCOUNT = { capital: 1e6, feePct: 0, minFee: null, slippagePct: 0, liquidity: false, participationPct: 10, dividendTaxPct: null };
const day = (n, rest = {}) => ({ time: null, open: 100 + n, high: 102 + n, low: 99 + n, close: 101 + n, volume: 1e6, level: 3, turnover: 1e8, typical: 1e8, events: [], ...rest });
const BUY = { side: "buy", type: "market", unit: "pct", amount: 100 };
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A server of `days`, a clock moved by hand, and a store in memory. */
function table({ days = [day(1), day(2), day(3)], held = false, store = new Map() } = {}) {
  const asked = [], waiting = [], timers = new Map();
  let at = 0, lastTimer = 0, refusal = null, drawn = Number(/memo-(\d)/.exec(store.get("uz_backtest_sim_prefs"))?.[1] || 0);
  const answer = (make) => (held ? new Promise((resolve, reject) => waiting.push(() => { try { resolve(make()); } catch (error) { reject(error); } })) : settle().then(make));
  const checked = (make) => () => { if (refusal) throw Object.assign(new Error("refused"), refusal); return make(); };
  const ask = {
    start: (request) => { asked.push(["start", request]); return answer(checked(() => ({ ok: true, token: "0", hidden: request.hidden, security: request.hidden ? null : { ticker: request.ticker, name: "Share" },
      shown: 60, past: [day(-1), day(0)], days_left: days.length, drawn: `memo-${drawn += 1}` }))); },
    next: (token) => { asked.push(["next", token]); return answer(checked(() => { const n = Number(token), over = n === days.length - 1;
      return { ok: true, token: over ? null : String(n + 1), day: days[n], days_left: days.length - 1 - n, over, ...(over ? { security: { ticker: "AAAA", name: "Revealed" }, start: "2025-01-02", end: "2025-01-07", dates: ["2025-01-01", "2025-01-02", "2025-01-03", "2025-01-06", "2025-01-07"] } : null) }; })); },
  };
  const clock = { now: () => at, set: (run, ms) => { timers.set(lastTimer += 1, { run, due: at + ms }); return lastTimer; }, clear: (id) => timers.delete(id) };
  const storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) };
  const session = createSession({ ask, storage, clock });
  return { session, asked, store, timers, refuse: (error) => { refusal = error; }, answerOne: async () => { waiting.shift()(); await settle(); }, waiting,
    pass: async (ms) => { at += ms; for (const [id, { run, due }] of [...timers]) if (due <= at) { timers.delete(id); run(); } await settle(); await settle(); } };
}
const begun = async (options) => {
  const all = table(options);
  const starting = all.session.begin({ ticker: null, hidden: true, start: "3y", account: ACCOUNT, settings: SETTINGS });
  if (options?.held) await all.answerOne();
  await starting;
  return all;
};
const nexts = (asked) => asked.filter(([kind]) => kind === "next").map(([, token]) => token);

test("nothing after day 0 is asked for before the reader moves on, and then one day at a time", async () => {
  const { session, asked } = await begun();
  assert.deepEqual([session.get().phase, session.get().game.sim.day, nexts(asked)], ["ready", 0, []]);
  await session.next();
  assert.deepEqual([session.get().game.sim.day, nexts(asked)], [1, ["0"]]);
});

test("while a day is on its way another press asks for nothing more", async () => {
  const { session, asked, answerOne } = await begun({ held: true });
  session.next(); session.next(); session.next();
  assert.deepEqual(nexts(asked), ["0"]);
  await answerOne();
  assert.equal(session.get().game.sim.day, 1);
});

test("playing keeps its pace, waits for a slow answer and never skips a day", async () => {
  const { session, asked, answerOne, pass } = await begun({ held: true, days: Array.from({ length: 9 }, (_, i) => day(i + 1)) });
  session.play();
  assert.deepEqual(nexts(asked), ["0"], "the first day comes at once");
  await pass(5000);
  assert.deepEqual(nexts(asked), ["0"], "no queue behind a slow answer");
  await answerOne();
  await pass(0);
  assert.deepEqual(nexts(asked), ["0", "1"]);
  await answerOne();
  await pass(PACES[1] - 1);
  assert.deepEqual(nexts(asked), ["0", "1"]);
  await pass(1);
  assert.deepEqual(nexts(asked), ["0", "1", "2"]);
  assert.deepEqual(session.get().game.sim.bars.slice(2).map(({ open }) => open), [101, 102]);
});

test("a pause stops at once: the day on its way is not shown, and comes when asked for again", async () => {
  const { session, asked, answerOne } = await begun({ held: true });
  session.play();
  session.pause();
  await answerOne();
  assert.deepEqual([session.get().game.sim.day, session.get().playing, session.get().busy], [0, false, false]);
  session.next();
  await answerOne();
  assert.deepEqual([session.get().game.sim.day, nexts(asked)], [1, ["0", "0"]]);
});

test("a step by hand while playing pauses and gives one day", async () => {
  const { session, answerOne, waiting, pass } = await begun({ held: true });
  session.play();
  session.next();
  assert.equal(session.get().playing, false);
  while (waiting.length) await answerOne();
  await pass(5000);
  assert.equal(session.get().game.sim.day, 1);
});

test("the speed goes 1× → 2× → 5× and round, starting from 2×", async () => {
  const { session } = await begun();
  const seen = [session.get().pace];
  for (let i = 0; i < 3; i += 1) { session.faster(); seen.push(session.get().pace); }
  assert.deepEqual(seen, [1, 2, 0, 1]);
});

test("a report or a dividend decided pauses the play and opens its card; without the setting it goes on", async () => {
  const report = { kind: "report", period: "Q2", income: 1, net_income: 1, income_yoy: 1, net_income_yoy: 1 };
  const days = [day(1, { events: [report] }), day(2), day(3)];
  const { session, pass } = await begun({ days });
  session.play();
  await pass(0);
  assert.deepEqual([session.get().playing, session.get().card], [false, { days: [1], held: true }]);
  session.play();
  assert.equal(session.get().card, null, "«Продолжить» puts the card away");
  const other = await begun({ days });
  other.session.prefer({ pauseOnEvents: false });
  other.session.play();
  await other.pass(0);
  assert.deepEqual([other.session.get().playing, other.session.get().card], [true, { days: [1], held: false }]);
});

test("with the pause off the card goes by itself, for days played and for days pressed", async () => {
  const { session } = await begun({ days: [day(1, { events: [{ kind: "report", period: "Q2" }] }), day(2), day(3)] });
  session.prefer({ pauseOnEvents: false });
  await session.next();
  assert.deepEqual(session.get().card, { days: [1], held: false });
});

test("the speed is kept for the next visit", async () => {
  const store = new Map(), { session } = await begun({ store });
  session.faster();
  assert.equal(table({ store }).session.get().pace, 2);
  store.set("uz_backtest_sim_prefs", JSON.stringify({ pace: 7 }));
  assert.equal(table({ store }).session.get().pace, 1);
});

test("a game with trades put away by a new start can be taken back, until the new one is played", async () => {
  const again = (session) => session.begin({ ticker: null, hidden: true, start: "3y", account: ACCOUNT, settings: SETTINGS });
  const { session, store } = await begun();
  assert.equal(await again(session), false, "there was nothing in it to lose");
  assert.equal(session.back(), false);
  session.place(BUY);
  await session.next();
  const { game } = session.get();
  assert.equal(await again(session), true);
  assert.equal(session.get().game.sim.day, 0);
  assert.equal(session.back(), true);
  assert.deepEqual([session.get().game, session.get().phase, session.get().playing], [game, "ready", false]);
  assert.equal(JSON.parse(store.get("uz_backtest_sim")).game.id, game.id);
  assert.equal(session.back(), false);
  await again(session);
  await session.next();
  assert.equal(session.back(), false);
});

test("the day a dividend is paid says so only to who gets it, and does not stop the play", async () => {
  const days = [day(1), day(2, { events: [{ kind: "dividend", id: 1, amount: 5, yield: 4, recordDay: 1 }] }), day(3, { events: [{ kind: "payment", id: 1 }] }), day(4)];
  for (const held of [true, false]) {
    const { session } = await begun({ days });
    if (held) session.place(BUY);
    await session.next(); await session.next();
    session.closeCard();
    await session.next();
    assert.deepEqual(session.get().card, held ? { days: [3], held: false } : null);
  }
});

test("the last day closes the position and only then the share and the dates are known", async () => {
  const { session } = await begun();
  session.place(BUY);
  await session.next(); await session.next();
  assert.deepEqual([session.get().game.security, session.get().game.dates], [null, null]);
  const effects = [];
  session.onDay(({ effects: all }) => effects.push(...all.map(({ kind }) => kind)));
  await session.next();
  const { phase, game, playing } = session.get();
  assert.deepEqual([phase, playing, game.security.ticker, game.sim.quantity, game.sim.trades.at(-1).reason, game.dates.length], ["over", false, "AAAA", 0, "end", 5]);
  assert.deepEqual(effects, ["sell"]);
  await session.next();
  assert.equal(session.get().game.sim.day, 3);
});

test("a refused or lost day keeps the game where it is and says what can be done", async () => {
  const cases = [[{ status: 0 }, "offline"], [{ status: 503 }, "failed"], [{ status: 429 }, "many"], [{ status: 400, body: { detail: { code: "restart" } } }, "restart"], [{ status: 409, body: { detail: { code: "restated" } } }, "restated"]];
  for (const [error, code] of cases) {
    const { session, refuse } = await begun();
    refuse(error);
    session.play();
    await settle(); await settle();
    assert.deepEqual([session.get().trouble, session.get().playing, session.get().game.sim.day], [{ code, during: "next", playing: true }, false, 0]);
    refuse(null);
    session.retry();
    await settle(); await settle();
    assert.deepEqual([session.get().trouble, session.get().playing, session.get().game.sim.day], [null, true, 1]);
  }
});

test("a simulation that cannot start says why, and the one before it stays", async () => {
  const cases = [[{ status: 404 }, "unknown"], [{ status: 422, body: { detail: { code: "short" } } }, "short"], [{ status: 422, body: { detail: { code: "thin" } } }, "thin"], [{ status: 0 }, "offline"]];
  for (const [error, code] of cases) {
    const { session, refuse } = table();
    refuse(error);
    await session.begin({ ticker: "UZTL", hidden: false, start: "1y", account: ACCOUNT, settings: SETTINGS });
    assert.deepEqual([session.get().phase, session.get().trouble.code, session.get().game], ["refused", code, null]);
    refuse(null);
    await session.retry();
    assert.equal(session.get().phase, "ready");
    const before = session.get().game;
    refuse(error);
    await session.begin({ ticker: "UZTL", hidden: false, start: "1y", account: ACCOUNT, settings: SETTINGS });
    assert.equal(session.get().game, before);
    assert.deepEqual([session.get().phase, session.get().trouble.during], ["ready", "start"]);
  }
});

test("an answer without a usable day is a failure, not a candle", async () => {
  const { session } = await begun({ days: [{ ...day(1), close: null }, day(2)] });
  await session.next();
  assert.deepEqual([session.get().trouble.code, session.get().game.sim.day], ["failed", 0]);
});

test("the page read again goes on from the same day, paused, with its orders; the store holds no later day", async () => {
  const store = new Map();
  const { session, pass } = await begun({ store });
  session.place({ ...BUY, type: "limit", price: 1 });
  session.play();
  await pass(0);
  session.close();
  assert.doesNotMatch([...store.values()].join(), /"open":10[2-9]/);
  const again = table({ store });
  assert.equal(again.session.resume(), true);
  const { phase, playing, game } = again.session.get();
  assert.deepEqual([phase, playing, game.sim.day, game.sim.orders.length, again.asked.length], ["ready", false, 1, 1, 0]);
  await again.session.next();
  assert.deepEqual([again.session.get().game.sim.day, nexts(again.asked)], [2, ["1"]]);
});

test("what the store holds is checked before it is trusted", () => {
  for (const kept of ["", "nonsense", "{}", JSON.stringify({ v: 1, game: { sim: { bars: "x" } } }), JSON.stringify({ v: 0 })]) {
    const { session } = table({ store: new Map([["uz_backtest_sim", kept]]) });
    assert.equal(session.resume(), false);
    assert.equal(session.get().game, null);
  }
  const blocked = createSession({ ask: {}, storage: { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } }, clock: { now: () => 0, set() {}, clear() {} } });
  assert.equal(blocked.resume(), false);
  blocked.prefer({ goalPct: 10 });
  assert.equal(blocked.get().prefs.goalPct, 10);
});

test("the goal is announced once in a simulation and a change of it does not start anew", async () => {
  const { session } = await begun();
  assert.equal(session.get().prefs.goalPct, 25);
  session.prefer({ goalPct: 1 });
  assert.equal(session.get().game.sim.day, 0);
  assert.deepEqual([session.win(), session.win()], [true, false]);
  await session.begin({ ticker: null, hidden: true, start: "3y", account: ACCOUNT, settings: SETTINGS });
  assert.equal(session.win(), true);
});

test("a game remembers what it was started with, and tells before a new one takes its place", async () => {
  const { session } = await begun();
  assert.deepEqual(session.get().game.setup, { ticker: null, hidden: true, start: "3y" });
  assert.equal(session.refit({ ...ACCOUNT, capital: 7e6 }), true);
  assert.equal(session.get().game.sim.cash, 7e6);
  session.place(BUY);
  assert.equal(session.refit(ACCOUNT), false);
  const seen = [], fresh = createSession({ storage: { getItem: () => null, setItem() {} }, ask: { start: async () => ({ token: "0", hidden: true, security: null, past: [day(0)], days_left: 1 }) }, onBegin: () => seen.push(fresh.get().game) });
  await fresh.begin({ hidden: true, start: "1y", account: ACCOUNT, settings: SETTINGS });
  assert.deepEqual(seen, [null]);
});

test("a new simulation started while a day or another start is on its way is the only one left", async () => {
  const { session, waiting, answerOne } = await begun({ held: true });
  const first = session.get().game.id;
  session.next();
  session.begin({ ticker: "OLD", hidden: false, start: "1y", account: ACCOUNT, settings: SETTINGS });
  session.begin({ ticker: "NEW", hidden: false, start: "1y", account: ACCOUNT, settings: SETTINGS });
  session.play(); session.next(); session.toggle();
  while (waiting.length) await answerOne();
  const { game } = session.get();
  assert.deepEqual([game.security.ticker, game.sim.day], ["NEW", 0]);
  assert.notEqual(game.id, first);
});

test("the card of a day gone by stops the time, so that it can be read", async () => {
  const { session } = await begun();
  session.play();
  session.showCard([0, 1]);
  assert.deepEqual([session.get().playing, session.get().busy, session.get().card], [false, false, { days: [0, 1], held: true }]);
  session.closeCard();
  assert.equal(session.get().card, null);
  session.close();
});

const named = (session, ticker) => session.begin({ ticker, hidden: !ticker, start: "3y", account: ACCOUNT, settings: SETTINGS });
const pickKept = (store) => JSON.parse(store.get("uz_backtest_sim_prefs") || "{}").pick;

test("another share is the choice only once its game has begun, and comes back with the old game", async () => {
  const { session, store, refuse } = await begun();
  session.place(BUY);
  await session.next();
  const { game } = session.get();
  refuse({ status: 422, body: { detail: { code: "short" } } });
  assert.equal(await named(session, "UZTL"), false);
  assert.deepEqual([session.get().game, session.get().prefs.pick, session.get().trouble.code], [game, null, "short"], "a start that failed changes nothing");
  refuse(null);
  assert.equal(await named(session, "UZTL"), true);
  assert.deepEqual([session.get().game.security.ticker, session.get().prefs.pick, pickKept(store)], ["UZTL", "UZTL", "UZTL"]);
  session.back();
  assert.deepEqual([session.get().game, session.get().prefs.pick, pickKept(store)], [game, null, null]);
});

test("no share for a random start is a trouble of its own", async () => {
  const { session, refuse } = table();
  refuse({ status: 503, body: { detail: { code: "nothing" } } });
  await named(session, null);
  assert.deepEqual([session.get().phase, session.get().trouble.code], ["refused", "nothing"]);
});

test("what was kept with the old switch: hidden without a share is a random one, with a share that share", () => {
  const read = (kept) => { const store = new Map([["uz_backtest_sim_prefs", JSON.stringify(kept)]]); return table({ store }).session.get().prefs; };
  assert.equal(read({ hidden: true, pick: null }).pick, null);
  assert.equal(read({ hidden: true, pick: "UZTL", start: "1y" }).pick, "UZTL");
  assert.equal(read({ hidden: false }).pick, null);
  assert.equal("hidden" in read({ hidden: true }), false);
});

test("a game begun hidden with a share the reader had chosen goes on hidden to its end", async () => {
  const { session, store } = table();
  await session.begin({ ticker: "AAAA", hidden: true, start: "3y", account: ACCOUNT, settings: SETTINGS });
  session.place(BUY);
  await session.next();
  const later = table({ store }).session;
  assert.equal(later.resume(), true);
  assert.deepEqual([later.get().game.hidden, later.get().game.security, later.get().game.setup.ticker], [true, null, "AAAA"]);
  assert.equal(playedOf(later.get().game), null, "nothing on the page names it");
  await later.next();
  assert.equal(later.get().game.sim.day, 2);
});

/** What a start was asked with. */
const starts = (asked) => asked.filter(([kind]) => kind === "start").map(([, request]) => request);

test("what was played before goes with every start, and is kept for the next visit", async () => {
  const store = new Map(), { session, asked } = table({ store });
  for (const ticker of [null, "UZTL", null]) await named(session, ticker);
  assert.deepEqual(starts(asked).map(({ drawn }) => drawn), [undefined, "memo-1", "memo-2"]);
  const later = table({ store });
  assert.equal(later.session.resume(), true);
  for (let i = 0; i < 3; i += 1) await later.session.next();
  assert.equal(later.session.get().phase, "over");
  await named(later.session, null);
  assert.deepEqual(starts(later.asked).map(({ drawn }) => drawn), ["memo-3"]);
});

test("a start that failed leaves what was played as it was, and so does the game brought back", async () => {
  const { session, asked, refuse } = await begun();
  session.place(BUY);
  refuse({ status: 503 });
  await named(session, null);
  refuse(null);
  await named(session, null);
  session.back();
  await named(session, null);
  assert.deepEqual(starts(asked).map(({ drawn }) => drawn), [undefined, "memo-1", "memo-1", "memo-2"]);
  assert.equal("drawn" in session.get().game.setup, false);
});

test("something else kept in its place is not sent", () => {
  for (const drawn of [5, {}, "", "x".repeat(5000)]) assert.equal(table({ store: new Map([["uz_backtest_sim_prefs", JSON.stringify({ drawn })]]) }).session.get().prefs.drawn, null);
});
