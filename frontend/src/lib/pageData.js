import { TOKEN_KEY } from "../session/session.js";

/**
 * The last answer each page received, kept in memory for the reader's next visit.
 *
 * A page shows what is kept at once and still asks the server on every visit, so
 * this removes the wait, not the refresh. Nothing is written to the browser's
 * storage, and everything is dropped as soon as the signed-in account changes.
 */
export function createPageData({ owner, now = Date.now, maxAge = 30 * 60_000, maxEntries = 48 }) {
  const entries = new Map();
  let account = owner();
  const follow = () => {
    const current = owner();
    if (current !== account) { entries.clear(); account = current; }
    return account;
  };
  return {
    /** What the reader last saw for this request, or undefined. */
    peek(key) {
      follow();
      const entry = entries.get(key);
      return entry && now() - entry.at <= maxAge ? entry.data : undefined;
    },
    /** Call when a request starts; the returned function keeps its answer. An
        answer that arrives after the account changed belongs to nobody here. */
    keeper(key) {
      const asked = follow();
      return data => {
        if (follow() !== asked) return;
        entries.delete(key);
        entries.set(key, { data, at: now() });
        if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
      };
    },
    clear() { entries.clear(); },
  };
}

function signedInToken() {
  try {
    return globalThis.localStorage?.getItem(TOKEN_KEY) || globalThis.sessionStorage?.getItem(TOKEN_KEY) || "";
  } catch { return ""; }
}

export const pageData = createPageData({ owner: signedInToken });
