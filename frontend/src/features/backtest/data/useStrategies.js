import React from "react";
import { readJson } from "./api.js";
import { sameStrategy } from "../model/strategy.js";
import { MOST_SAVED, freeName, named, put, readBrowser, readSaved, writeBrowser } from "./savedStrategies.js";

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

/**
 * What was saved before signing in goes into the profile, one by one, each leaving the browser
 * once it is there. Another strategy of the same name gets a name of its own; what does not
 * fit stays in the browser. `onMoved` hears of each.
 */
async function moveToProfile(store, list, onMoved) {
  let all = list;
  for (const entry of readBrowser().reverse()) {
    const same = named(all, entry.name);
    if (!same || !sameStrategy(same.strategy, entry.strategy)) {
      if (all.length >= MOST_SAVED) continue;
      const added = await store.add({ ...entry, name: freeName(all, entry.name) });
      all = put(all, added);
      onMoved(added);
    }
    writeBrowser(readBrowser().filter((one) => one.id !== entry.id));
  }
}

/**
 * «Мои стратегии»: { list, status: "loading" | "ready" | "failed", retry, left: how many could
 * not be moved into the profile and are still in this browser } and what can be done with them. Every change shows at once; one that was not stored is taken back and rejects.
 */
export function useStrategies(userId, apiFetch) {
  const store = React.useMemo(() => (userId ? profile(apiFetch) : browser), [userId, apiFetch]);
  const [list, setList] = React.useState(() => (userId ? [] : readBrowser()));
  const [status, setStatus] = React.useState(userId ? "loading" : "ready");
  const [left, setLeft] = React.useState(0);
  const [attempt, setAttempt] = React.useState(0);
  const loadedFor = React.useRef(null);        // whose list has been read: nothing is saved over an unread one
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
      loadedFor.current = store;
      setStatus("ready");
      await moveToProfile(store, loaded, (added) => { if (alive) show(put(now.current, added)); }).catch(() => null);
      if (alive) setLeft(readBrowser().length);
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
      list, status, guest: !userId, left: userId ? left : 0, retry: () => setAttempt((n) => n + 1),
      /** Saves a new one, or replaces the one of the same name: the entry, and whether it was replaced. */
      save: async ({ name, strategy, result }) => {
        if (userId && loadedFor.current !== store) {
          show(await store.load());
          loadedFor.current = store;
          setStatus("ready");
          // The reader has not been told that this one will be replaced.
          if (named(now.current, name)) throw Object.assign(new Error("the name is taken"), { status: 0, taken: true });
        }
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
      /** Those the profile did not delete come back, and the promise rejects. */
      remove: async (ids) => {
        const before = now.current;
        show(before.filter((one) => !ids.includes(one.id)));
        const done = await Promise.allSettled(ids.map((id) => store.remove(id)));
        const kept = new Set(ids.filter((_, i) => done[i].status === "rejected"));
        if (!kept.size) return;
        const others = now.current;
        show([...others.filter((one) => !before.some(({ id }) => id === one.id)), ...before.filter((one) => kept.has(one.id) || others.some(({ id }) => id === one.id))]);
        throw done.find((one) => one.status === "rejected").reason;
      },
      /**
       * Puts removed ones back where they stood: [{ entry, index }] in the order of the list; gives the
       * new ids by the old ones. From the last, as the profile lists the newest first.
       */
      putBack: async (removed) => {
        const ids = new Map(), order = removed.map(({ entry }) => entry.id);
        for (const { entry, index } of [...removed].reverse()) {
          if (now.current.some((one) => one.id === entry.id)) continue;      // was not deleted after all
          const added = userId ? await store.add({ ...entry, name: freeName(now.current, entry.name) }) : entry;
          ids.set(entry.id, added.id);
          // Before the ones of the same lot that are back already, else where it stood.
          const after = order.slice(order.indexOf(entry.id) + 1).map((id) => ids.get(id) || id);
          const at = now.current.findIndex((one) => after.includes(one.id)), next = [...now.current];
          next.splice(at < 0 ? index : at, 0, added);
          show(next);
        }
        return ids;
      },
    };
  }, [list, status, left, userId, store, show]);
}
