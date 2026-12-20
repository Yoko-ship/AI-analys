/**
 * One place where the app's API reads meet the network.
 *
 * Member data is sent with `no-store`, so the browser's own cache never holds
 * it: that cache is keyed by URL, not by account. Without a cache of its own the
 * app paid a full round trip for every read on every page switch, and two parts
 * of a page asking for the same data at once each made their own request. This
 * keeps answers in memory instead, for one account at a time:
 *
 * - reads of the same address that overlap share one request;
 * - an answer is reused for as long as the server declared it fresh
 *   (X-Max-Age, set from each route's own max-age; nothing declared, nothing
 *   kept), so the freshness rule lives with the data, not in the pages;
 * - anything the member changes (a non-GET request) drops every kept answer,
 *   and so does a change of account;
 * - failures are never kept.
 *
 * Nothing is written to storage, so closing the tab forgets it all.
 */
const NULL_BODY = new Set([101, 204, 205, 304]);
const OK_FALSE = /^\s*\{\s*"ok"\s*:\s*false\b/;

export function createSharedReads({
  fetch = (...args) => globalThis.fetch(...args),
  now = Date.now,
  origin = () => globalThis.location?.origin || 'http://localhost',
  maxEntries = 64,
  maxBytes = 2_000_000,
  longestKeep = 10 * 60_000,
} = {}) {
  const entries = new Map();
  let account = null;

  const clear = () => entries.clear();

  const answerFrom = snapshot => new Response(NULL_BODY.has(snapshot.status) ? null : snapshot.body, {
    status: snapshot.status, statusText: snapshot.statusText, headers: snapshot.headers,
  });

  const snapshotOf = async response => ({
    status: response.status, statusText: response.statusText,
    headers: new Headers(response.headers),
    body: NULL_BODY.has(response.status) ? null : await response.arrayBuffer(),
  });

  const keepFor = snapshot => {
    if (snapshot.status < 200 || snapshot.status >= 300) return 0;
    const seconds = Number.parseInt(snapshot.headers.get('X-Max-Age') || '', 10);
    if (!Number.isFinite(seconds) || seconds <= 0) return 0;
    if (snapshot.body && snapshot.body.byteLength > maxBytes) return 0;
    if (snapshot.body && OK_FALSE.test(new TextDecoder().decode(snapshot.body.slice(0, 64)))) return 0;
    return Math.min(seconds * 1000, longestKeep);
  };

  const trim = () => {
    for (const [key, entry] of entries) {
      if (entries.size <= maxEntries) break;
      if (entry.expiresAt !== undefined) entries.delete(key);
    }
  };

  async function sharedFetch(input, init = {}) {
    if (typeof input !== 'string' && !(input instanceof URL)) return fetch(input, init);
    const url = new URL(String(input), origin());
    if (url.origin !== origin() || !url.pathname.startsWith('/api/')) return fetch(input, init);
    const method = String(init.method || 'GET').toUpperCase();
    if (method !== 'GET') {
      // A change the member makes can alter any answer the app has kept.
      if (method !== 'HEAD' && method !== 'OPTIONS') clear();
      return fetch(input, init);
    }
    const authorization = followAccount(init);
    if (url.searchParams.has('refresh')) {
      const path = url.pathname;
      for (const [key, entry] of [...entries]) if (entry.path === path) entries.delete(key);
      return fetch(input, init);
    }

    const key = `${authorization}\n${url.href}`;
    let entry = entries.get(key);
    if (!entry || (entry.expiresAt !== undefined && entry.expiresAt <= now())) {
      const controller = new AbortController();
      entry = keepEntry(key, url.pathname, authorization, fetch(input, { ...init, signal: controller.signal }), controller);
    }
    return answerFrom(await waitFor(entry, key, init.signal));
  }

  // Answers are keyed by the credential they were read with. A different
  // member's credential drops everything kept for the last one; a public read
  // (no credential) changes nothing.
  function followAccount(init) {
    const authorization = new Headers(init.headers || {}).get('Authorization') || '';
    if (authorization && authorization !== account) { clear(); account = authorization; }
    return authorization;
  }

  function keepEntry(key, path, authorization, response, controller) {
    const entry = { path, waiters: 0, settled: false, controller };
    entry.promise = Promise.resolve(response).then(snapshotOf).then(snapshot => {
      entry.settled = true;
      if (entries.get(key) === entry) {
        const keep = !authorization || authorization === account ? keepFor(snapshot) : 0;
        if (keep) { entry.expiresAt = now() + keep; trim(); } else entries.delete(key);
      }
      return snapshot;
    }, error => {
      entry.settled = true;
      if (entries.get(key) === entry) entries.delete(key);
      throw error;
    });
    entries.set(key, entry);
    return entry;
  }

  /** Keep an answer fetched outside the app (the market page's startup reads). */
  async function adopt(input, init, response) {
    const url = new URL(String(input), origin());
    const authorization = followAccount(init);
    const entry = keepEntry(`${authorization}\n${url.href}`, url.pathname, authorization, response, new AbortController());
    return answerFrom(await entry.promise);
  }

  // Each caller may cancel its own wait. The request is shared, so it is
  // cancelled only when nobody is waiting for it any more; a caller that cannot
  // cancel waits to the end.
  function waitFor(entry, key, signal) {
    if (entry.settled) return entry.promise;
    if (!signal) { entry.waiters += 1; return entry.promise; }
    const aborted = () => signal.reason ?? new DOMException('The read was cancelled.', 'AbortError');
    if (signal.aborted) return Promise.reject(aborted());
    entry.waiters += 1;
    return new Promise((resolve, reject) => {
      const leave = () => {
        signal.removeEventListener('abort', leave);
        entry.waiters -= 1;
        if (entry.waiters === 0 && !entry.settled) {
          if (entries.get(key) === entry) entries.delete(key);
          entry.controller.abort();
          entry.promise.catch(() => {});
        }
        reject(aborted());
      };
      signal.addEventListener('abort', leave, { once: true });
      entry.promise.then(value => { signal.removeEventListener('abort', leave); resolve(value); },
        error => { signal.removeEventListener('abort', leave); reject(error); });
    });
  }

  return { fetch: sharedFetch, adopt, clear };
}

export const sharedReads = createSharedReads();
