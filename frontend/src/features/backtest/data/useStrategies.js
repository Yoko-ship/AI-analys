import React from "react";
import { readJson } from "./api.js";
import { MOST_SAVED, named, put, readBrowser, readSaved, writeBrowser } from "./savedStrategies.js";

const PATH = "/api/backtest/strategies";
const listOf = (body) => (body.items || body.strategies || []).map(readSaved).filter(Boolean);
const entryOf = (body, sent) => readSaved({ ...sent, ...(body.item || body.strategy_item || body) }) || readSaved({ ...sent, id: body.id });
const newId = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Where a member's strategies are kept. */
const profile = (apiFetch) => {
  const send = (path, method, body) => readJson(PATH + path, { fetcher: apiFetch, method, ...(body ? { body: JSON.stringify(body) } : null) });
  return {
    load: async () => listOf(await send("", "GET")),
    add: async ({ name, strategy, result }) => entryOf(await send("", "POST", { name, strategy, result }), { name, strategy, result }),
    change: (id, patch) => send(`/${encodeURIComponent(id)}`, "PATCH", patch),
    remove: (id) => send(`/${encodeURIComponent(id)}`, "DELETE").catch((error) => { if (error.status !== 404) throw error; }),
  };
};
/** A guest's stay in this browser; the list itself is written by the hook. */
const browser = {
  load: async () => readBrowser(),
  add: async (entry) => ({ ...entry, id: newId() }),
  change: async () => {},
  remove: async () => {},
};

/** What was saved before signing in goes into the profile, one by one, each leaving the browser once it is there. */
async function moveToProfile(store, list) {
  let all = list;
  for (const entry of readBrowser().reverse()) {
    if (named(all, entry.name)) { writeBrowser(readBrowser().filter((one) => one.id !== entry.id)); continue; }
    if (all.length >= MOST_SAVED) break;
    all = put(all, await store.add(entry));
    writeBrowser(readBrowser().filter((one) => one.id !== entry.id));
  }
  return all;
}

/**
 * «Мои стратегии»: { list, status: "loading" | "ready" | "failed", retry } and what can be
 * done with them. Every change shows at once; one that was not stored is taken back and rejects.
 */
export function useStrategies(userId, apiFetch) {
  const store = React.useMemo(() => (userId ? profile(apiFetch) : browser), [userId, apiFetch]);
  const [list, setList] = React.useState(() => (userId ? [] : readBrowser()));
  const [status, setStatus] = React.useState(userId ? "loading" : "ready");
  const [attempt, setAttempt] = React.useState(0);
  const now = React.useRef(list);
  const show = React.useCallback((next) => { now.current = next; setList(next); if (!userId) writeBrowser(next); }, [userId]);

  React.useEffect(() => {
    if (!userId) {
      const onStorage = (event) => { if (event.storageArea === localStorage) { now.current = readBrowser(); setList(now.current); } };
      window.addEventListener("storage", onStorage);
      return () => window.removeEventListener("storage", onStorage);
    }
    let alive = true;
    setStatus("loading");
    store.load().then(async (loaded) => {
      if (!alive) return;
      show(loaded);
      setStatus("ready");
      const all = await moveToProfile(store, loaded).catch(() => null);
      if (alive && all && all !== loaded) show(all);
    }, () => { if (alive) setStatus("failed"); });
    return () => { alive = false; };
  }, [store, userId, attempt, show]);

  return React.useMemo(() => {
    const attemptTo = async (next, run) => {
      const before = now.current;
      show(next);
      try { return await run(); } catch (error) { show(before); throw error; }
    };
    return {
      list, status, guest: !userId, retry: () => setAttempt((n) => n + 1),
      /** Saves a new one, or replaces the one of the same name: the entry, and whether it was replaced. */
      save: async ({ name, strategy, result }) => {
        const same = named(now.current, name);
        if (same) {
          const entry = { ...same, name, strategy, result };
          await attemptTo(put(now.current, entry), () => store.change(same.id, { name, strategy, result }));
          return { entry, replaced: true };
        }
        const entry = await store.add({ name, strategy, result });
        show(put(now.current, entry));
        return { entry, replaced: false };
      },
      rename: (id, name) => attemptTo(now.current.map((one) => (one.id === id ? { ...one, name } : one)), () => store.change(id, { name })),
      remove: (ids) => attemptTo(now.current.filter((one) => !ids.includes(one.id)), () => Promise.all(ids.map((id) => store.remove(id)))),
      /** Puts removed ones back where they stood: [{ entry, index }]. Their ids in the profile are new. */
      putBack: async (removed) => {
        const back = [];
        for (const { entry, index } of removed) {
          const added = userId ? await store.add(entry) : entry;
          back.push(added);
          const next = [...now.current];
          next.splice(index, 0, added);
          show(next);
        }
        return back;
      },
    };
  }, [list, status, userId, store, show]);
}
